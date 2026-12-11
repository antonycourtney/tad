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
import { sdkCredentials } from "./s3client";
import { isS3BrowsePath, listS3, s3BrowseDisplayName, s3FilePath } from "./s3browse";

export { isS3BrowsePath } from "./s3browse";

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
      forExport: true,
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
  private dbc: DuckDBDriver;
  private rootPath: string;
  private isDir: boolean;
  // A remote path or a glob: one table, at rootPath itself:
  private isIPFS: boolean;
  // S3 buckets, or a bucket or folder in S3, to browse (see s3browse.ts):
  private isS3Browse: boolean;
  private importMap: ImportMap = {};
  private readonly displayName: string;
  readonly sourceId: DataSourceId;
  readonly dialect: SQLDialect = DuckDBDialect;

  constructor(
    dbc: DuckDBDriver,
    rootPath: string,
    isDir: boolean,
    isIPFS: boolean
  ) {
    this.dbc = dbc;
    this.rootPath = rootPath;
    this.isDir = isDir;
    this.isIPFS = isIPFS;
    this.isS3Browse = isDir && isS3BrowsePath(rootPath);
    this.displayName = rootPath;
    this.sourceId = { providerName: "localfs", resourceId: rootPath };
  }

  async runSqlQuery(query: string): Promise<Row[]> {
    return this.dbc.runSqlQuery(query);
  }

  getTableSchema(tableName: string): Promise<Schema> {
    return this.dbc.getTableSchema(tableName);
  }
  checkSqlExpr(sql: string): Promise<string | null> {
    return this.dbc.checkSqlExpr(sql);
  }

  getSqlQuerySchema(sqlQuery: string): Promise<Schema> {
    return this.dbc.getSqlQuerySchema(sqlQuery);
  }

  async getSqlQueryColumnStatsMap(sqlQuery: string): Promise<ColumnStatsMap> {
    return this.dbc.getSqlQueryColumnStatsMap(sqlQuery);
  }

  async getRootNode(): Promise<DataSourceNode> {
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
      const entries = await listS3(this.rootPath, dsPath.path);
      return entries
        .filter((e) => e.isFolder || isDataFileName(e.name))
        .map((e): DataSourceNode => ({
          id: e.name,
          kind: e.isFolder ? "Directory" : "File",
          displayName: e.name,
          isContainer: e.isFolder,
        }));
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
      const tableName = await reltabDuckDB.importFile(this.dbc.db, targetPath);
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
          await reltabDuckDB.importFile(this.dbc.db, targetPath, importInfo.tableName);
          importInfo.importModTime = fileStats.mtime;
        }
      }
    }
    return importInfo.tableName;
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
    const dbc = await getDuckDBDriver();
    const driver = new FSDriver(dbc, pathname, true, false);
    return new DbDataSource(driver);
  }
  if (isIPFSPath(pathname) || isGlobPath(pathname) || isPathList(pathname)) {
    const dbc = await getDuckDBDriver();
    const driver = new FSDriver(dbc, pathname, false, true);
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

  const dbc = await getDuckDBDriver();
  const driver = new FSDriver(dbc, pathname, isDir, false);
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

// DuckDB's S3 credentials come from the AWS SDK, which finds them sooner (see s3client.ts):
reltabDuckDB.setS3CredentialSource(sdkCredentials);
