import {
  DuckDBConnection,
  DuckDBInstance,
  DuckDBTypeId,
  DuckDBValueConverter,
  JS,
  JSDuckDBValueConverter,
} from "@duckdb/node-api";
import * as log from "loglevel";
import * as os from "os";
import * as fs from "fs";
import * as path from "path";
import {
  colIsNumeric,
  ColumnMetadata,
  ColumnMetaMap,
  ColumnStatsMap,
  ColumnType,
  DataSourceConnection,
  DataSourceId,
  DataSourceNode,
  DataSourcePath,
  DataSourceProvider,
  DbDataSource,
  DbDriver,
  checkParsedExpr,
  refusedFunction,
  DUCKDB_ALLOWED_FUNCTIONS,
  DuckDBDialect,
  exprCheckSql,
  NumericSummaryStats,
  registerProvider,
  Row,
  Schema,
  SQLDialect,
  TextSummaryStats,
} from "reltab"; // eslint-disable-line
import { databaseFileError } from "./csvimport";
import { trackWork } from "./pendingWork";
import { quoteIdent } from "./sqlUtil";

export * from "./csvimport";
export { quoteIdent, sqlString } from "./sqlUtil";
export { finishPendingWork, pendingWorkCount } from "./pendingWork";
export { initS3Credentials, isS3AccessError, isS3Path, s3AccessError } from "./s3utils";
export type { S3Credentials, S3CredentialSource } from "./s3utils";

const columnTypes = DuckDBDialect.columnTypes;

let viewCounter = 0;

const genViewName = (): string => `tad_tmpView_${viewCounter++}`;

const typeLookup = (tnm: string): ColumnType => {
  const ret = columnTypes[tnm] as ColumnType | undefined;
  if (ret == null) {
    throw new Error("typeLookup: unknown type name: '" + tnm + "'");
  }
  return ret;
};

/*
 * Convert DuckDb result values to JS values.
 *
 * We use @duckdb/node-api's standard JS conversion (BIGINT -> bigint,
 * DATE/TIMESTAMP -> Date, BLOB -> Buffer, etc.), which matches what the
 * older duckdb / duckdb-async client returned, except for a few types
 * where the standard conversion yields something our renderers can't
 * display (e.g. TIME as a bigint of micros). For those we fall back to
 * DuckDb's own string rendering of the value.
 */
/**
 * A timestamp with digits past the millisecond, as an ISO string that keeps
 * them (2024-05-01T12:00:00.123456Z), since a JS Date stops at the
 * millisecond (#221). Null when there are none, or it's out of a Date's
 * range: then it's a Date, as before. `units` are the value's micro- or
 * nanoseconds since the epoch, `perMs` of them to a millisecond.
 */
export const preciseTimestamp = (units: bigint | undefined, perMs: bigint, digits: number): string | null => {
  if (typeof units !== "bigint") {
    return null;
  }
  let ms = units / perMs;
  let rest = units % perMs;
  if (rest === BigInt(0)) {
    return null;
  }
  if (rest < BigInt(0)) {
    rest += perMs;
    ms -= BigInt(1);
  }
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) {
    return null;
  }
  return d.toISOString().replace(/Z$/, rest.toString().padStart(digits, "0") + "Z");
};

const tadValueConverter: DuckDBValueConverter<JS> = (
  value,
  type,
  converter
) => {
  if (value == null) {
    return null;
  }
  switch (type.typeId) {
    case DuckDBTypeId.TIMESTAMP:
    case DuckDBTypeId.TIMESTAMP_TZ:
      return (
        preciseTimestamp((value as any).micros, BigInt(1000), 3) ??
        JSDuckDBValueConverter(value, type, converter)
      );
    case DuckDBTypeId.TIMESTAMP_NS:
    case DuckDBTypeId.TIMESTAMP_TZ_NS:
      return (
        preciseTimestamp((value as any).nanos, BigInt(1000000), 6) ??
        JSDuckDBValueConverter(value, type, converter)
      );
    case DuckDBTypeId.TIME:
    case DuckDBTypeId.TIME_TZ:
    case DuckDBTypeId.TIME_NS:
    case DuckDBTypeId.INTERVAL:
    case DuckDBTypeId.MAP:
      return String(value);
    default:
      return JSDuckDBValueConverter(value, type, converter);
  }
};

/* A little ConnectionPool class because a DuckDb connection
 * only runs one query at a time.
 */
class ConnectionPool {
  db: DuckDBInstance;
  private pool: DuckDBConnection[];

  constructor(db: DuckDBInstance) {
    this.db = db;
    this.pool = [];
  }

  async take(): Promise<DuckDBConnection> {
    if (this.pool.length > 0) {
      return this.pool.pop()!;
    } else {
      return trackWork(() => this.db.connect());
    }
  }

  giveBack(conn: DuckDBConnection) {
    this.pool.push(conn);
  }

  /**
   * Close a connection instead of giving it back: one that was interrupted
   * (DuckDB may keep the interrupt for its next query, if the query had
   * already finished).
   */
  retire(conn: DuckDBConnection) {
    try {
      conn.closeSync();
    } catch (err) {
      log.warn("ConnectionPool: closing a connection failed: ", err);
    }
  }
}

/*
 * Parse SUMMARIZE's null_percentage.
 * Older DuckDb versions returned this as a VARCHAR like "12.5%";
 * newer versions return a DECIMAL (e.g. 12.5).
 */
const parsePercentage = (v: unknown): number | null => {
  if (typeof v === "number") {
    return v / 100.0;
  }
  if (typeof v === "string") {
    const ret = Number.parseFloat(v.replace(/%$/, ""));
    return Number.isNaN(ret) ? null : ret / 100.0;
  }
  return null;
};

/**
 * checkCols: check that all of the specified column names are present in the row and non-null
 */
function checkCols(row: Row, colNames: string[]): boolean {
  for (const colName of colNames) {
    if (row[colName] == null) {
      return false;
    }
  }
  return true;
}

/**
 * Take the rows from a table_info() or DESCRIBE and turn it into
 * a reltab Schema
 * @param metaRows
 */
export function schemaFromTableInfo(
  metaRows: Row[],
  columNameKey: string,
  columnTypeKey: string
): Schema {
  const extendCMap = (
    columnMetaMap: ColumnMetaMap,
    row: any,
    idx: number
  ): ColumnMetaMap => {
    const displayName = row[columNameKey];
    const columnType: string = row[columnTypeKey].toLocaleUpperCase();
    const ct = DuckDBDialect.columnTypes[columnType];
    const columnMetadata: ColumnMetadata = {
      displayName,
      columnType,
    };
    columnMetaMap[displayName] = columnMetadata;
    return columnMetaMap;
  };

  const cmMap = metaRows.reduce(extendCMap, {});
  const columnIds = metaRows.map((r) => r[columNameKey]);
  const schema = new Schema(DuckDBDialect, columnIds as string[], cmMap);
  return schema;
}

/**
 * Take the rows from a table_info() or DESCRIBE and turn it into
 * a reltab Schema
 * @param metaRows
 */
export function columnStatsFromSummarize(
  metaRows: Row[],
  columNameKey: string,
  columnTypeKey: string
): ColumnStatsMap {
  const columnStatsMap: ColumnStatsMap = {};

  for (const row of metaRows) {
    const colId = row[columNameKey] as string;
    const columnType: string = (
      row[columnTypeKey] as string
    ).toLocaleUpperCase();
    const ct = DuckDBDialect.columnTypes[columnType];
    if (
      ct &&
      colIsNumeric(ct) &&
      checkCols(row, [
        "min",
        "max",
        "approx_unique",
        "count",
        "null_percentage",
      ])
    ) {
      // numeric type!
      // annoyingly, DuckDb summarize stats returned as a (nullable!) varchar:
      const minVal = Number.parseFloat(row.min as string);
      const maxVal = Number.parseFloat(row.max as string);
      const approxUnique = Number.parseInt(row.approx_unique as string);
      const count = Number.parseInt(row.count as string);
      const pctNull = parsePercentage(row.null_percentage as string);
      const columnStats: NumericSummaryStats = {
        statsType: "numeric",
        min: minVal,
        max: maxVal,
        approxUnique,
        count,
        pctNull,
      };
      columnStatsMap[colId] = columnStats;
    }
  }
  return columnStatsMap;
}

export class DuckDBDriver implements DbDriver {
  readonly displayName: string;
  readonly sourceId: DataSourceId;
  readonly dialect: SQLDialect = DuckDBDialect;
  dbfile: string;
  db: DuckDBInstance;
  connPool: ConnectionPool;

  constructor(dbfile: string, db: DuckDBInstance, dbConn: DuckDBConnection) {
    this.dbfile = dbfile;
    this.displayName = dbfile;
    this.sourceId = { providerName: "duckdb", resourceId: dbfile };
    this.db = db;
    this.connPool = new ConnectionPool(db);
  }

  /** The connections running queries for each tag (see interrupt). */
  private running = new Map<string, Set<DuckDBConnection>>();
  /** Connections interrupted while running: they're closed when their query ends. */
  private interrupted = new Set<DuckDBConnection>();

  async runSqlQuery(query: string, tag?: string): Promise<Row[]> {
    const conn = await this.connPool.take();
    if (tag !== undefined) {
      const conns = this.running.get(tag) ?? new Set();
      conns.add(conn);
      this.running.set(tag, conns);
    }
    let ret: Row[];
    try {
      log.info("runSqlQuery:\n", query);
      const reader = await trackWork(() => conn.runAndReadAll(query), conn);
      ret = reader.convertRowObjects(tadValueConverter) as Row[];
    } finally {
      if (tag !== undefined) {
        const conns = this.running.get(tag);
        conns?.delete(conn);
        if (conns?.size === 0) {
          this.running.delete(tag);
        }
      }
      if (this.interrupted.delete(conn)) {
        this.connPool.retire(conn);
      } else {
        this.connPool.giveBack(conn);
      }
    }
    return ret;
  }

  /** Interrupt the queries running for `tag`: they fail with DuckDB's "Interrupted" error. */
  interrupt(tag: string): void {
    for (const conn of this.running.get(tag) ?? []) {
      this.interrupted.add(conn);
      try {
        conn.interrupt();
      } catch (err) {
        log.warn("interrupt failed: ", err);
      }
    }
  }

  async getDisplayName(): Promise<string> {
    return this.displayName;
  }

  /**
   * Whether a calculated column's SQL is one expression over the table's
   * columns that uses only allowed functions (reltab's sqlExprCheck.ts),
   * from DuckDB's parse of it. Nothing is run.
   */
  async checkSqlExpr(sql: string): Promise<string | null> {
    if (sql.includes("\0")) {
      return "The expression has a NUL character";
    }
    const literal = "'" + exprCheckSql(sql).replace(/'/g, "''") + "'";
    const rows = await this.runSqlQuery(`SELECT json_serialize_sql(${literal}) AS "parsed"`);
    const why = checkParsedExpr(String(rows[0]?.["parsed"] ?? ""), DUCKDB_ALLOWED_FUNCTIONS);
    const fn = why !== null ? refusedFunction(why) : null;
    if (fn === null) {
      return why;
    }
    // Say why, as the mock-up does: there's no such function, or it's one
    // that works across rows.
    const name = "'" + fn.toLowerCase().replace(/'/g, "''") + "'";
    const kinds = await this.runSqlQuery(
      `SELECT DISTINCT function_type AS "kind" FROM duckdb_functions() WHERE function_name = ${name}`
    );
    const kind = kinds.map((r) => String(r["kind"]));
    if (kind.length === 0) {
      return `There’s no function called “${fn}”.`;
    }
    if (kind.includes("aggregate")) {
      const what = fn.toLowerCase() === "count" ? "counts" : "totals";
      return `${fn}() combines many rows into one, but a calculated column has a value for each row. To see ${what} by group, pivot the rows; for each row's group, add OVER (PARTITION BY …).`;
    }
    if (kind.includes("window")) {
      return `${fn}() looks across rows: add OVER (…), such as ${fn}() OVER (ORDER BY …).`;
    }
    return why;
  }

  async getTableSchema(tableName: string): Promise<Schema> {
    return this.getSqlQuerySchema(tableName);
  }

  async getSqlQuerySchema(sqlQuery: string): Promise<Schema> {
    let descRows: Row[];
    const describeQuery = `describe ${sqlQuery}`;
    descRows = await this.runSqlQuery(describeQuery);

    const schema = schemaFromTableInfo(descRows, "column_name", "column_type");
    return schema;
  }

  async getSqlQueryColumnStatsMap(sqlQuery: string): Promise<ColumnStatsMap> {
    try {
      const summarizeQuery = `summarize ${sqlQuery}`;
      const descRows = await this.runSqlQuery(summarizeQuery);
      const columnStatsMap = columnStatsFromSummarize(
        descRows,
        "column_name",
        "column_type"
      );
      return columnStatsMap;
    } catch (err) {
      console.warn("*** summarize query failed: ", err);
      return {};
    }
  }

  async getRootNode(): Promise<DataSourceNode> {
    const rootNode: DataSourceNode = {
      id: this.dbfile,
      kind: "Database",
      displayName: this.dbfile,
      isContainer: true,
    };
    return rootNode;
  }
  /**
   * The database's tables and views, from every schema: those in `main` by
   * name, the others as schema.table.
   */
  async getChildren(dsPath: DataSourcePath): Promise<DataSourceNode[]> {
    const tiQuery = `SELECT schema_name, table_name FROM duckdb_tables() WHERE database_name = current_database()
      UNION ALL SELECT schema_name, view_name FROM duckdb_views() WHERE database_name = current_database() AND NOT internal
      ORDER BY schema_name <> 'main', schema_name, table_name`;
    const dbRows = await this.runSqlQuery(tiQuery);
    const childNodes: DataSourceNode[] = dbRows.map((row: Row) => {
      const schema = String(row.schema_name);
      const table = String(row.table_name);
      const inMain = schema === "main";
      return {
        id: inMain ? table : quoteIdent(schema) + "." + quoteIdent(table),
        kind: "Table",
        displayName: inMain ? table : schema + "." + table,
        isContainer: false,
      };
    });
    return childNodes;
  }

  async getTableName(dsPath: DataSourcePath): Promise<string> {
    const { path } = dsPath;
    if (path.length < 1) {
      throw new Error("getTableName: empty path");
    }
    const id = path[path.length - 1];
    // A table in main is listed by name; others are already quoted (getChildren):
    return id.startsWith('"') ? id : quoteIdent(id);
  }
}

/**
 * Where an in-memory database spills what doesn't fit in memory: the
 * system's temp folder. DuckDB's default, .tmp in the working directory,
 * is / for an app opened from the Finder (so a file bigger than memory
 * didn't open, #156, #187), and the home folder from a Linux desktop.
 */
let memoryDbCount = 0; // (each has a folder of its own)
const instanceOptions = (dbfile: string): Record<string, string> | undefined =>
  dbfile === ":memory:" || dbfile === ""
    ? { temp_directory: path.join(os.tmpdir(), `tad-duckdb-${process.pid}-${++memoryDbCount}`) }
    : undefined;

/** Opens a database (":memory:" for a new one in memory). */
export const openDuckDB = async (dbfile: string): Promise<DuckDBDriver> => {
  const db = await trackWork(() => DuckDBInstance.create(dbfile, instanceOptions(dbfile)));
  // Extensions (httpfs for s3:// and https://, sqlite, excel) are installed
  // and loaded by DuckDB when a query first needs one, not at startup.
  // turn on fast parallel CSV loading:
  // await db.exec("SET experimental_parallel_csv=true;");
  const dbConn = await trackWork(() => db.connect());
  return new DuckDBDriver(dbfile, db, dbConn);
};

const duckdbDataSourceProvider: DataSourceProvider = {
  providerName: "duckdb",
  connect: async (resourceId: any): Promise<DataSourceConnection> => {
    const dbfile = resourceId as string;
    // (DuckDB would make a new, empty database there.)
    if (dbfile !== "" && dbfile !== ":memory:" && !/^\w{2,}:/.test(dbfile) && !fs.existsSync(dbfile)) {
      throw new Error(`There's no file at ${dbfile}.`);
    }
    try {
      const driver = await openDuckDB(dbfile);
      if (/\.(sqlite|sqlite3|db3|db)$/i.test(dbfile)) {
        // (A SQLite file isn't read until it's asked for its tables.)
        await driver.runSqlQuery("SELECT count(*) AS n FROM duckdb_tables()");
      }
      return new DbDataSource(driver);
    } catch (err) {
      throw databaseFileError(dbfile, err);
    }
  },
};

registerProvider(duckdbDataSourceProvider);
