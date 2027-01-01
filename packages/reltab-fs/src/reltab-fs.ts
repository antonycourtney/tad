import * as fs from "fs";
import * as log from "loglevel";
import * as path from "path";
import * as fsPromises from "fs/promises";

import {
  ColumnStatsMap,
  DataSourceConnection,
  DataSourceId,
  DataSourceNode,
  DataSourcePath,
  DataSourceProvider,
  DbDataSource,
  DbDriver,
  DuckDBDialect,
  getConnection,
  registerProvider,
  Row,
  Schema,
  SQLDialect,
} from "reltab";
import * as reltabDuckDB from "reltab-duckdb";
import { DuckDBDriver } from "reltab-duckdb";
import { profileCredentials, sdkCredentials } from "./s3client";
import { isS3BrowsePath, listS3, s3BrowseDisplayName, s3FilePath } from "./s3browse";
import { parseS3ConnectionId, s3ConnectionDetail, s3ConnectionName } from "./s3connection";

export { isS3BrowsePath } from "./s3browse";
export { s3PlacesOf } from "./s3places";
export type { S3Place } from "./s3places";
export { awsProfiles, describeAwsProfile } from "./s3client";
export type { AwsProfile } from "./s3client";
export { parseS3ConnectionId, s3ConnectionId, s3ConnectionPath } from "./s3connection";
export type { S3ConnectionSpec } from "./s3connection";

export const dataFileExtensions = reltabDuckDB.dataFileExtensions;
export const { isGlobPath, isDatabaseFile, isPathList, makePathList, pathList } = reltabDuckDB;

interface ImportedFileInfo {
  baseName: string;
  tableName: string | null;
  path: string;
}

let _duckDBDriver: DuckDBDriver | null;
async function getDuckDBDriver(): Promise<DuckDBDriver> {
  if (!_duckDBDriver) {
    let connKey: DataSourceId;

    connKey = {
      providerName: "duckdb",
      resourceId: ":memory:",
    };
    const dsConn = await getConnection(connKey, {
      hidden: true,
    });
    const dbds = dsConn as DbDataSource;
    const driver = dbds.db as reltabDuckDB.DuckDBDriver;
    _duckDBDriver = driver;
  }
  return _duckDBDriver;
}

/** Whether a path is remote (s3://, https://...), not a local file. */
export const isIPFSPath = (pathname: string): boolean => reltabDuckDB.isRemotePath(pathname);

/** The extension of a file name, from its first dot after the start (".csv.gz"). */
const longExt = (name: string): string => {
  const dotIndex = name.indexOf(".", 1);
  return dotIndex === -1 ? "" : name.slice(dotIndex + 1).toLowerCase();
};

interface ImportInfo {
  tableName: string; // table name used to import this table
  importModTime?: Date; // mod time of the file at time of import, as returned from fs.stat() (iff not an IPFS path)
}

// mapping from pathnames to imported table names:
type ImportMap = { [path: string]: ImportInfo };

export class FSDriver implements DbDriver {
  /** The database files are imported to (opened when first needed). */
  private getDb: () => Promise<DuckDBDriver>;
  private rootPath: string;
  private isDir: boolean;
  // A remote path or a glob: one table, at rootPath itself:
  private isIPFS: boolean;
  // S3 buckets, or a bucket or folder in S3, to browse (see s3browse.ts):
  private isS3Browse: boolean;
  // An S3 connection's (see s3connection.ts): undefined for the default credentials:
  private s3Profile: string | undefined;
  private isS3Connection: boolean;
  private importMap: ImportMap = {};
  private readonly displayName: string;
  readonly sourceId: DataSourceId;
  readonly dialect: SQLDialect = DuckDBDialect;

  /** (s3Connection: an S3 connection's resourceId, for a source of the "s3" provider) */
  constructor(
    getDb: () => Promise<DuckDBDriver>,
    rootPath: string,
    isDir: boolean,
    isIPFS: boolean,
    s3Connection?: string
  ) {
    this.getDb = getDb;
    this.rootPath = rootPath;
    this.isDir = isDir;
    this.isIPFS = isIPFS;
    this.isS3Browse = isDir && isS3BrowsePath(rootPath);
    this.isS3Connection = s3Connection !== undefined;
    this.s3Profile = s3Connection !== undefined ? parseS3ConnectionId(s3Connection).profile : undefined;
    this.displayName = rootPath;
    this.sourceId =
      s3Connection !== undefined
        ? { providerName: "s3", resourceId: s3Connection }
        : { providerName: "localfs", resourceId: rootPath };
  }

  async runSqlQuery(query: string): Promise<Row[]> {
    const dbc = await this.getDb();
    try {
      return await dbc.runSqlQuery(query);
    } catch (err) {
      if (!this.readsS3 || !reltabDuckDB.isS3AccessError(err)) {
        throw err;
      }
      // A Parquet file is read from S3 by each query, and its credentials may
      // have run out since it was opened: get them again, or say what to do.
      const conn = await dbc.db.connect();
      let reason: string | undefined;
      try {
        reason = await reltabDuckDB.initS3Credentials(dbc.db, conn, this.s3Credentials());
      } finally {
        conn.closeSync();
      }
      if (reason !== undefined) {
        throw reltabDuckDB.s3AccessError(err, reason);
      }
      return dbc.runSqlQuery(query);
    }
  }

  async getTableSchema(tableName: string): Promise<Schema> {
    return (await this.getDb()).getTableSchema(tableName);
  }
  async checkSqlExpr(sql: string): Promise<string | null> {
    return (await this.getDb()).checkSqlExpr(sql);
  }

  async getSqlQuerySchema(sqlQuery: string): Promise<Schema> {
    return (await this.getDb()).getSqlQuerySchema(sqlQuery);
  }

  async getSqlQueryColumnStatsMap(sqlQuery: string): Promise<ColumnStatsMap> {
    return (await this.getDb()).getSqlQueryColumnStatsMap(sqlQuery);
  }

  async getRootNode(): Promise<DataSourceNode> {
    if (this.isS3Connection) {
      const spec = { profile: this.s3Profile, path: this.rootPath };
      return {
        id: ".",
        kind: "DataSource",
        displayName: s3ConnectionName(spec),
        // (which AWS profile and account it is: Data sources shows it under the name)
        description: await s3ConnectionDetail(spec),
        isContainer: true,
      };
    }
    const paths = pathList(this.rootPath);
    const displayName = this.isS3Browse
      ? s3BrowseDisplayName(this.rootPath)
      : paths.length > 1
      ? `${path.basename(paths[0])} and ${paths.length - 1} more`
      : path.basename(this.rootPath);
    const rootNode: DataSourceNode = {
      id: ".",
      // (Amazon S3, all the buckets, is a source of its own: Data sources opens it only when it's all there is.)
      kind: this.isS3Browse && displayName === s3BrowseDisplayName("s3://") ? "DataSource" : this.isDir ? "Directory" : "File",
      displayName,
      isContainer: this.isDir,
    };
    return rootNode;
  }
  getTargetPath(dsPath: DataSourcePath): string {
    if (this.isS3Browse) {
      return s3FilePath(this.rootPath, dsPath.path);
    }
    return this.isIPFS
      ? this.rootPath
      : path.join(this.rootPath, ...dsPath.path);
  }
  /**
   * A directory's data files and subdirectories. A dataset directory (Spark's
   * `x.parquet/`, or one partitioned Hive style) is one table.
   */
  async getChildren(dsPath: DataSourcePath): Promise<DataSourceNode[]> {
    if (this.isS3Browse) {
      const { entries, truncated } = await listS3(this.rootPath, dsPath.path, this.s3Profile);
      const isBucket = this.getTargetPath(dsPath) === "s3://";
      const nodes = entries
        .filter((e) => e.isFolder || isDataFileName(e.name))
        .map((e): DataSourceNode => {
          // (Spark's x.parquet/ is one table, as a local one is: see getTableName.)
          const isDataset = e.isFolder && !isBucket && reltabDuckDB.formatFromName(e.name) === "parquet";
          return {
            id: isDataset ? e.name + "/" : e.name,
            kind: e.isFolder && !isDataset ? "Directory" : "File",
            displayName: e.name,
            isContainer: e.isFolder && !isDataset,
          };
        });
      if (truncated && nodes.length > 0) {
        nodes[nodes.length - 1].moreNotListed = true;
      }
      return nodes;
    }
    const targetPath = this.getTargetPath(dsPath);
    const dirEnts = await fs.promises.readdir(targetPath, {
      withFileTypes: true,
    });
    const childNodes: DataSourceNode[] = [];
    for (const ent of dirEnts) {
      if (ent.name.startsWith(".")) {
        continue;
      }
      const entPath = path.join(targetPath, ent.name);
      if (ent.isDirectory()) {
        const isDataset = (await reltabDuckDB.datasetDirFormat(entPath)) !== null;
        childNodes.push({
          id: ent.name,
          kind: isDataset ? "File" : "Directory",
          displayName: ent.name,
          isContainer: !isDataset,
        });
      } else if (dataFileExtensions.includes(longExt(ent.name)) || reltabDuckDB.isDatabaseFile(entPath)) {
        childNodes.push({ id: ent.name, kind: "File", displayName: ent.name, isContainer: false });
      }
    }
    return childNodes;
  }

  // Get a table name that can be used in queries:
  async getTableName(dsPath: DataSourcePath): Promise<string> {
    const targetPath = this.getTargetPath(dsPath);
    let importInfo = this.importMap[targetPath];
    if (!importInfo) {
      log.debug(
        "getTableName: no entry found for ",
        targetPath,
        ", importing..."
      );
      const dbc = await this.getDb();
      const source = this.isS3Browse && targetPath.endsWith("/") ? targetPath + "**/*.parquet" : targetPath;
      const tableName = await reltabDuckDB.importFile(dbc.db, source, undefined, { s3Credentials: this.s3Credentials() });
      if (isIPFSPath(targetPath) || isGlobPath(targetPath) || isPathList(targetPath)) {
        importInfo = {
          tableName,
        };
      } else {
        const fileStats = await fsPromises.stat(targetPath);
        importInfo = {
          tableName,
          importModTime: fileStats.mtime,
        };
      }
      this.importMap[targetPath] = importInfo;
    } else {
      log.debug(" getTableName: ", targetPath, " ---> ", importInfo.tableName);
      if (importInfo.importModTime !== undefined) {
        const fileStats = await fsPromises.stat(targetPath);
        if (fileStats.mtime > importInfo.importModTime) {
          log.debug(
            "**** detected updated file, re-importing: ",
            targetPath,
            fileStats.mtime
          );
          const dbc = await this.getDb();
          await reltabDuckDB.importFile(dbc.db, targetPath, importInfo.tableName);
          importInfo.importModTime = fileStats.mtime;
        }
      }
    }
    return importInfo.tableName;
  }

  /** An S3 connection's files are read with its profile's credentials, other s3:// paths with the default ones. */
  private s3Credentials(): reltabDuckDB.S3CredentialSource {
    return this.s3Profile !== undefined ? profileCredentials(this.s3Profile) : sdkCredentials;
  }

  private get readsS3(): boolean {
    return pathList(this.rootPath).some(reltabDuckDB.isS3Path);
  }

  // display name for this connection
  async getDisplayName(): Promise<string> {
    return this.displayName;
  }
}

/** A file Tad can open, by its name (for remote files, which can't be sniffed). */
const isDataFileName = (name: string): boolean =>
  reltabDuckDB.formatFromName(name) !== null || reltabDuckDB.isDatabaseFile(name);

async function connectFileSource(
  pathname: string
): Promise<DataSourceConnection> {
  // An S3 bucket or folder: browsed, listing its contents as they're opened:
  if (isS3BrowsePath(pathname)) {
    const driver = new FSDriver(getDuckDBDriver, pathname, true, false);
    return new DbDataSource(driver);
  }
  if (isIPFSPath(pathname) || isGlobPath(pathname) || isPathList(pathname)) {
    const driver = new FSDriver(getDuckDBDriver, pathname, false, true);
    const dsConn = new DbDataSource(driver);
    return dsConn;
  }
  // local file:
  // check if pathname exists
  if (!fs.existsSync(pathname)) {
    let msg = '"' + pathname + '": file not found.';
    throw new Error(msg);
  }
  const fstats = await fs.promises.stat(pathname);
  // A dataset directory is one table, not a folder to browse:
  const isDir = fstats.isDirectory() && (await reltabDuckDB.datasetDirFormat(pathname)) === null;

  const driver = new FSDriver(getDuckDBDriver, pathname, isDir, false);
  const dsConn = new DbDataSource(driver);
  return dsConn;
}

const localfsDataSourceProvider: DataSourceProvider = {
  providerName: "localfs",
  connect: async (resourceId: any): Promise<DataSourceConnection> => {
    return connectFileSource(resourceId);
  },
};

registerProvider(localfsDataSourceProvider);

/** S3 connections: an AWS profile's buckets, or a bucket or folder, with its credentials (see s3connection.ts). */
const s3DataSourceProvider: DataSourceProvider = {
  providerName: "s3",
  connect: async (resourceId: any): Promise<DataSourceConnection> => {
    const { path } = parseS3ConnectionId(resourceId);
    // Each connection has a database of its own, as DuckDB's credentials are
    // by path: two profiles can open the same bucket. (Opened with its first file.)
    let db: Promise<DuckDBDriver> | undefined;
    const getDb = () => {
      db ??= reltabDuckDB.openDuckDB(":memory:").catch((err) => {
        db = undefined;
        throw err;
      });
      return db;
    };
    return new DbDataSource(new FSDriver(getDb, path, true, false, resourceId));
  },
};

registerProvider(s3DataSourceProvider);
