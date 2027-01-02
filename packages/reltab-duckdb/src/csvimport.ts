/**
 * Import data files (CSV, Parquet, JSON, Avro, Excel) into DuckDb.
 */

import * as log from "loglevel";
import * as path from "path";
import * as fs from "fs";
import * as fsPromises from "fs/promises";
import { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import * as prettyHRTime from "pretty-hrtime";
import { clearAmbientCredentials, envCredentials, initS3Credentials, isS3Path, s3AccessError, S3CredentialSource } from "./s3utils";
import { trackWork } from "./pendingWork";
import { nonUnreservedKeywords, quoteIdent, sqlString } from "./sqlUtil";

export type FileFormat = "csv" | "parquet" | "json" | "avro" | "excel";

/** Options for reading a CSV file: each is one of DuckDB's read_csv parameters. */
export interface CsvImportOptions {
  /** Whether the first row is the header (default: detected). */
  header?: boolean;
  /** The delimiter (default: detected). */
  delim?: string;
  quote?: string;
  escape?: string;
  /** Lines to skip at the start of the file. */
  skip?: number;
  /** utf-8 (the default), utf-16 or latin-1. */
  encoding?: string;
  /** Strings that mean NULL, such as "NA". */
  nullstr?: string[];
  /** Skip the lines that can't be read. */
  ignoreErrors?: boolean;
  /** Read rows with extra fields into extra columns, and pad short rows with NULLs. */
  nullPadding?: boolean;
  /** Read every column as text. */
  allVarchar?: boolean;
  /** Column types by name, such as { zip: "VARCHAR" }. */
  types?: { [column: string]: string };
}

export interface ImportOptions {
  /** The file's format (default: from its name, or its contents). */
  format?: FileFormat;
  csv?: CsvImportOptions;
  /** For files in S3: their credentials (default: the access key in the environment). One source for each database. */
  s3Credentials?: S3CredentialSource;
}

/** File name extensions Tad reads, without the leading dot. */
const EXT_FORMATS: [string, FileFormat][] = [
  ["parquet", "parquet"],
  ["pq", "parquet"],
  ["parq", "parquet"],
  ["json", "json"],
  ["jsonl", "json"],
  ["ndjson", "json"],
  ["json.gz", "json"],
  ["jsonl.gz", "json"],
  ["ndjson.gz", "json"],
  ["avro", "avro"],
  ["xlsx", "excel"],
  ["csv", "csv"],
  ["tsv", "csv"],
  ["tab", "csv"],
  ["psv", "csv"],
  ["txt", "csv"],
  ["csv.gz", "csv"],
  ["tsv.gz", "csv"],
];

export const dataFileExtensions: string[] = EXT_FORMATS.map(([ext]) => ext);

/** The format a file's name says it is, or null. */
export function formatFromName(pathname: string): FileFormat | null {
  const lower = pathname.toLowerCase().replace(/[\/\\]+$/, "");
  for (const [ext, fmt] of EXT_FORMATS) {
    if (lower.endsWith("." + ext)) {
      return fmt;
    }
  }
  return null;
}

const remotePrefixes = ["s3://", "https://", "http://", "gs://", "gcs://", "r2://", "az://", "azure://", "abfss://"];
export const isRemotePath = (pathname: string): boolean =>
  remotePrefixes.some((p) => pathname.toLowerCase().startsWith(p));

/** Whether a path is a glob pattern, such as `data/*.parquet`. */
export const isGlobPath = (pathname: string): boolean => /[*?]/.test(pathname) && !isPathList(pathname);

/**
 * Several files, to read as one table, are one "path": a JSON list of the
 * paths, `["a.parquet","b.parquet"]` (see pathList).
 */
export const isPathList = (pathname: string): boolean => {
  if (!pathname.startsWith("[")) {
    return false;
  }
  try {
    const v = JSON.parse(pathname);
    return Array.isArray(v) && v.length > 0 && v.every((p) => typeof p === "string");
  } catch (err) {
    return false;
  }
};

/** The paths in a path list, or the one path. */
export const pathList = (pathname: string): string[] =>
  isPathList(pathname) ? (JSON.parse(pathname) as string[]) : [pathname];

/** A path list for several files (one file is just its path). */
export const makePathList = (paths: string[]): string =>
  paths.length === 1 ? paths[0] : JSON.stringify(paths);

/**
 * Whether a directory is one dataset, to read as a table: named like a data
 * file (Spark's `x.parquet/`), or partitioned Hive style (its subdirectories
 * are all `key=value`). Returns its files' format, or null.
 */
export async function datasetDirFormat(dir: string): Promise<FileFormat | null> {
  const byName = formatFromName(dir);
  if (byName !== null) {
    return byName;
  }
  try {
    const ents = (await fsPromises.readdir(dir, { withFileTypes: true })).filter(
      (e) => !e.name.startsWith(".") && !e.name.startsWith("_")
    );
    const subdirs = ents.filter((e) => e.isDirectory());
    if (subdirs.length > 0 && subdirs.every((e) => /^[^=]+=/.test(e.name))) {
      return dirFormat(dir);
    }
  } catch (err) {
    // unreadable: not a dataset
  }
  return null;
}

async function readHead(pathname: string, n: number): Promise<Buffer> {
  const fh = await fsPromises.open(pathname, "r");
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** A local file's format from its first bytes: Parquet, Avro, Excel (a zip), JSON, or else CSV. */
export async function sniffFormat(pathname: string): Promise<FileFormat> {
  const head = await readHead(pathname, 512);
  if (head.subarray(0, 4).toString("latin1") === "PAR1") {
    return "parquet";
  }
  if (head.subarray(0, 4).toString("latin1") === "Obj\u0001") {
    return "avro"; // an Avro object container file
  }
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
    return "excel";
  }
  const text = head.toString("utf8").replace(/^﻿/, "").trimStart();
  if (text.startsWith("{") || text.startsWith("[")) {
    return "json";
  }
  return "csv";
}

/** Whether a file has zero bytes near its start, as text doesn't. */
const looksBinary = (fd: number): boolean => {
  const head = Buffer.alloc(4096);
  return head.subarray(0, fs.readSync(fd, head, 0, head.length, 0)).includes(0);
};

/**
 * Why a database file doesn't open, for DuckDB's errors about a file that
 * isn't a database: it takes any such file for one of its own.
 */
export function databaseFileError(pathname: string, err: unknown): unknown {
  const message = String((err as any)?.message ?? err);
  if (!/not a valid DuckDB database file|file is not a database/i.test(message)) {
    return err;
  }
  const name = path.basename(pathname);
  if (fs.statSync(pathname).size === 0) {
    return new Error(`${name} is empty.`);
  }
  const kind = /\.(duckdb|ddb)$/i.test(pathname) ? "DuckDB" : /\.(sqlite|sqlite3|db3)$/i.test(pathname) ? "SQLite" : "SQLite or DuckDB";
  return new Error(
    `${name} isn't a ${kind} database that Tad can read. It may be encrypted, which Tad doesn't support, or damaged. ` +
      "If it's encrypted, save a copy of it without the encryption, and open that."
  );
}

/**
 * Whether a local file is a database that DuckDB opens itself: a DuckDB or
 * SQLite file, by its name or its first bytes.
 */
export function isDatabaseFile(pathname: string): boolean {
  if (/\.(duckdb|ddb|sqlite|sqlite3|db3)$/i.test(pathname)) {
    return true;
  }
  if (isRemotePath(pathname) || isGlobPath(pathname) || isPathList(pathname) || formatFromName(pathname) !== null) {
    return false;
  }
  let fd: number | null = null;
  try {
    fd = fs.openSync(pathname, "r");
    const head = Buffer.alloc(16);
    const n = fs.readSync(fd, head, 0, 16, 0);
    return (
      (n === 16 && head.toString("latin1") === "SQLite format 3\u0000") ||
      (n >= 12 && head.subarray(8, 12).toString("latin1") === "DUCK") ||
      // (x.db that isn't text: an encrypted database, which can't be opened, but isn't a CSV file either)
      (/\.db$/i.test(pathname) && looksBinary(fd))
    );
  } catch (err) {
    return false; // a directory, or unreadable: not a database
  } finally {
    if (fd !== null) {
      fs.closeSync(fd);
    }
  }
}

/** The first data file's format under a directory, looking a few levels down. */
async function dirFormat(dir: string, depth = 3): Promise<FileFormat | null> {
  const ents = await fsPromises.readdir(dir, { withFileTypes: true });
  for (const ent of ents) {
    if (ent.isFile() && !ent.name.startsWith(".") && !ent.name.startsWith("_")) {
      const fmt = formatFromName(ent.name);
      if (fmt === "parquet" || fmt === "csv" || fmt === "json" || fmt === "avro") {
        return fmt;
      }
    }
  }
  if (depth > 0) {
    for (const ent of ents) {
      if (ent.isDirectory() && !ent.name.startsWith(".")) {
        const fmt = await dirFormat(path.join(dir, ent.name), depth - 1);
        if (fmt !== null) {
          return fmt;
        }
      }
    }
  }
  return null;
}

const GLOB_EXT: { [f in FileFormat]: string } = {
  parquet: "parquet",
  csv: "csv",
  json: "json",
  avro: "avro",
  excel: "xlsx",
};

/**
 * What to read for a path: its format, and the path or glob to read. A
 * directory (such as Spark's `x.parquet/`) is read as one table, from all of
 * its files of the first data file's format.
 */
export async function importSource(
  filePath: string,
  format?: FileFormat
): Promise<{ format: FileFormat; source: string | string[]; isGlob: boolean }> {
  if (isPathList(filePath)) {
    const paths = pathList(filePath);
    const fmt = format ?? formatFromName(paths[0]) ?? (isRemotePath(paths[0]) ? "csv" : await sniffFormat(paths[0]));
    return { format: fmt, source: paths, isGlob: true };
  }
  if (isRemotePath(filePath) || isGlobPath(filePath)) {
    return { format: format ?? formatFromName(filePath) ?? "csv", source: filePath, isGlob: isGlobPath(filePath) };
  }
  const st = await fsPromises.stat(filePath);
  if (st.isDirectory()) {
    const fmt = format ?? formatFromName(filePath) ?? (await dirFormat(filePath));
    if (fmt === null) {
      throw new Error(`"${filePath}" has no CSV, Parquet, JSON or Avro files.`);
    }
    return { format: fmt, source: path.join(filePath, "**", "*." + GLOB_EXT[fmt]), isGlob: true };
  }
  return { format: format ?? formatFromName(filePath) ?? (await sniffFormat(filePath)), source: filePath, isGlob: false };
}

let uniqMap: { [cid: string]: number } = {};

/* add a numeric _N suffix to an identifer to make it unique */
const uniquify = (src: string): string => {
  let entry = uniqMap[src];
  if (entry === undefined) {
    uniqMap[src] = 1;
    return src; // no suffix needed
  }
  const ret = src + "_" + entry.toString();
  uniqMap[src] = ++entry;
  return ret;
};

/* map to alphanumeric */
const mapIdent = (src: string): string => {
  const ret = src.replace(/[^a-z0-9_]/gi, "_");
  return ret;
};

const isAlpha = (ch: string): boolean => /^[A-Z]$/i.test(ch);

const MAXLEN = 16;

/**
 * A table name for a file: its base name as an identifier that needs no
 * quotes (letters, digits and _, not a keyword such as `all`), made unique.
 */
export const genTableName = async (conn: DuckDBConnection, pathname: string): Promise<string> => {
  let p = pathList(pathname)[0].replace(/[\/\\]+$/, "");
  while (isGlobPath(path.basename(p)) && path.dirname(p) !== p) {
    p = path.dirname(p); // dir/**/*.parquet: name it after dir
  }
  const base = path.basename(p);
  const dot = base.indexOf(".");
  const baseName = dot > 0 ? base.slice(0, dot) : base;
  let baseIdent = mapIdent(baseName);
  if (baseIdent.length >= MAXLEN) {
    baseIdent = baseIdent.slice(0, MAXLEN);
  }
  const keywords = await nonUnreservedKeywords(conn);
  if (baseIdent === "" || !isAlpha(baseIdent[0]) || keywords.has(baseIdent.toLowerCase())) {
    baseIdent = "t_" + baseIdent;
  }
  return uniquify(baseIdent);
};

const csvParams = (opts: CsvImportOptions): string[] => {
  const ps: string[] = [];
  if (opts.header !== undefined) ps.push(`header=${opts.header}`);
  if (opts.delim) ps.push(`delim=${sqlString(opts.delim)}`);
  if (opts.quote) ps.push(`quote=${sqlString(opts.quote)}`);
  if (opts.escape) ps.push(`escape=${sqlString(opts.escape)}`);
  if (opts.skip !== undefined && opts.skip > 0) ps.push(`skip=${Math.floor(opts.skip)}`);
  if (opts.encoding) ps.push(`encoding=${sqlString(opts.encoding)}`);
  if (opts.nullstr && opts.nullstr.length > 0) ps.push(`nullstr=[${opts.nullstr.map(sqlString).join(", ")}]`);
  if (opts.ignoreErrors) ps.push(`ignore_errors=true`);
  if (opts.nullPadding) ps.push(`null_padding=true`);
  if (opts.allVarchar) ps.push(`all_varchar=true`);
  const types = Object.entries(opts.types ?? {});
  if (types.length > 0) {
    ps.push(`types={${types.map(([c, t]) => `${sqlString(c)}: ${sqlString(t)}`).join(", ")}}`);
  }
  return ps;
};

const readerSql = (format: FileFormat, source: string | string[], isGlob: boolean, params: string[]): string => {
  const fn = {
    csv: "read_csv_auto",
    parquet: "read_parquet",
    json: "read_json_auto",
    avro: "read_avro",
    excel: "read_xlsx",
  }[format];
  // Several files are one table, with any Hive partitions' columns. A
  // single file is just itself: a folder named date=2024-01-01 above it
  // doesn't add or retype a column (#286).
  const ps =
    format === "excel"
      ? params
      : isGlob
      ? [...params, "union_by_name=true"]
      : [...params, "hive_partitioning=false"];
  const src = Array.isArray(source) ? `[${source.map(sqlString).join(", ")}]` : sqlString(source);
  return `${fn}(${[src, ...ps].join(", ")})`;
};

async function columnNames(conn: DuckDBConnection, tableName: string): Promise<string[]> {
  const reader = await conn.runAndReadAll(`DESCRIBE ${quoteIdent(tableName)}`);
  return reader.getRowObjectsJS().map((r) => String(r["column_name"]));
}

/** DuckDB's error for a file that isn't UTF-8 (#265). */
const isEncodingError = (err: unknown): boolean =>
  /not utf-8 encoded|invalid unicode/i.test(String((err as any)?.message ?? err));

/**
 * Read a CSV file into a table. If it isn't UTF-8 (and no encoding was
 * given), read it as Latin-1, which any bytes are (#265). If the sample's
 * types don't hold for the whole file, read it again with a full scan. If
 * DuckDB reads it as a single column whose name has delimiters in it (rows
 * with more fields than the header do this), read it again with
 * null_padding.
 */
const LATIN1 = "encoding='latin-1'";
const FULL_SCAN = "sample_size=-1";

async function importCsv(
  conn: DuckDBConnection,
  tableName: string,
  source: string | string[],
  isGlob: boolean,
  opts: CsvImportOptions
): Promise<void> {
  const target = quoteIdent(tableName);
  const create = (params: string[]) =>
    `CREATE OR REPLACE TABLE ${target} AS SELECT * FROM ${readerSql("csv", source, isGlob, params)}`;
  let params = csvParams(opts);
  for (;;) {
    try {
      await trackWork(() => conn.run(create(params)), conn);
      break;
    } catch (err) {
      if (opts.encoding === undefined && isEncodingError(err) && !params.includes(LATIN1)) {
        log.warn("CSV import: the file isn't UTF-8; reading it as Latin-1");
        params = [...params, LATIN1];
      } else if (!params.includes(FULL_SCAN)) {
        log.warn("CSV import failed, retrying with a full scan (sample_size=-1): ", err);
        params = [...params, FULL_SCAN];
      } else {
        throw err;
      }
    }
  }
  if (opts.nullPadding === undefined && opts.delim === undefined) {
    const cols = await columnNames(conn, tableName);
    if (cols.length === 1 && /[,;\t|]/.test(cols[0])) {
      try {
        const padded = [...params, "null_padding=true"];
        await trackWork(() => conn.run(create(padded)), conn);
        log.info("CSV import: read again with null_padding, for rows with extra fields");
      } catch (err) {
        log.warn("CSV import with null_padding failed; keeping the single column: ", err);
        await trackWork(() => conn.run(create(params)), conn);
      }
    }
  }
}

/**
 * Import a file, a directory or a glob into DuckDB, as a table (or, for
 * Parquet, a view that reads the file). Returns the table's name, which
 * needs no quoting.
 */
export const importFile = async (
  db: DuckDBInstance,
  filePath: string,
  tableName?: string,
  opts: ImportOptions = {}
): Promise<string> => {
  const importStart = process.hrtime();
  const dbConn = await trackWork(() => db.connect());
  let fmt: FileFormat;
  let noS3Credentials: string | undefined;
  try {
    const paths = pathList(filePath);
    if (paths.some(isS3Path)) {
      const credentials = opts.s3Credentials ?? envCredentials;
      noS3Credentials = await trackWork(() => initS3Credentials(db, dbConn, credentials), dbConn);
    } else if (paths.some(isRemotePath)) {
      await trackWork(() => clearAmbientCredentials(db, dbConn), dbConn);
    }
    const name = tableName ?? (await genTableName(dbConn, filePath));
    const { format, source, isGlob } = await importSource(filePath, opts.format);
    fmt = format;
    const target = quoteIdent(name);
    if (format === "csv") {
      await importCsv(dbConn, name, source, isGlob, opts.csv ?? {});
    } else if (format === "parquet") {
      // A view, so the file is read as it's queried, not copied:
      const query = `CREATE OR REPLACE VIEW ${target} AS SELECT * FROM ${readerSql(format, source, isGlob, [])}`;
      await trackWork(() => dbConn.run(query), dbConn);
    } else {
      const query = `CREATE OR REPLACE TABLE ${target} AS SELECT * FROM ${readerSql(format, source, isGlob, [])}`;
      await trackWork(() => dbConn.run(query), dbConn);
    }
    tableName = name;
  } catch (err) {
    throw s3AccessError(err, noS3Credentials);
  } finally {
    dbConn.closeSync();
  }
  log.info(`DuckDB importFile (${fmt}): import completed in `, prettyHRTime(process.hrtime(importStart)));
  return tableName;
};

/** Import a CSV file (see importFile). */
export const nativeCSVImport = (
  db: DuckDBInstance,
  filePath: string,
  tableName?: string,
  csv?: CsvImportOptions
): Promise<string> => importFile(db, filePath, tableName, { format: "csv", csv });

/** Import a Parquet file, as a view (see importFile). */
export const nativeParquetImport = (
  db: DuckDBInstance,
  filePath: string,
  tableName?: string
): Promise<string> => importFile(db, filePath, tableName, { format: "parquet" });
