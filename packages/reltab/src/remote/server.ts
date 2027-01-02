/**
 * Top-level, transport-agnostic async entry points for reltab as a
 * remote service.
 */

import * as log from "loglevel";
import * as prettyHRTime from "pretty-hrtime";
import {
  EngineReq,
  DbConnEvalQueryRequest,
  DbConnRowCountRequest,
  DbConnGetTableSchemaRequest,
  DbConnGetColumnStatsMapRequest,
  DbConnDescribeExprRequest,
  DbConnInterruptRequest,
  DbConnGetChildrenRequest,
  DbConnGetTableNameRequest,
  ReltabConnection,
} from "./Connection";
import {
  DataSourceConnection,
  ExprDescription,
  DataSourceId,
  DataSourceNode,
  DataSourcePath,
  DataSourceProvider,
} from "../DataSource";
import { deserializeQueryReq, QueryExp } from "../QueryExp";
import {
  EncodedRequestHandler,
  TransportClient,
  TransportServer,
} from "./Transport";
import { TableRep } from "../TableRep";
import { Result } from "./result";
import { serializeError } from "./errorUtils";
import { Schema } from "../Schema";
import { ColumnStatsMap } from "../ColumnStats";

const dbConnEvalQuery = async (
  conn: DataSourceConnection,
  req: DbConnEvalQueryRequest
): Promise<TableRep> => {
  const query = deserializeQueryReq(req.queryStr) as any;
  const hrstart = process.hrtime();
  const offset = req.offset ? req.offset : undefined;
  const limit = req.limit ? req.limit : undefined;
  const options = req.options ? req.options : undefined;
  const qres = await conn.evalQuery(query, offset, limit, options);
  const elapsed = process.hrtime(hrstart);
  log.info("runQuery: evaluated query in  ", prettyHRTime(elapsed));
  const qresStr = JSON.stringify(
    qres,
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
    2
  );
  return qres;
};

const dbConnRowCount = async (
  conn: DataSourceConnection,
  req: DbConnRowCountRequest
): Promise<number> => {
  const query = deserializeQueryReq(req.queryStr) as any;
  const hrstart = process.hrtime();
  const count = await conn.rowCount(query, req.options);
  const elapsed = process.hrtime(hrstart);
  log.info("rowCount: evaluated query in", prettyHRTime(elapsed));
  return count;
};

const dbConnGetRootNode = async (
  conn: DataSourceConnection
): Promise<DataSourceNode> => {
  const hrstart = process.hrtime();
  const rootNode = await conn.getRootNode();
  const elapsed = process.hrtime(hrstart);
  log.info("dbGetRootNode: evaluated in", prettyHRTime(elapsed));
  return rootNode;
};

const dbConnGetChildren = async (
  conn: DataSourceConnection,
  req: DbConnGetChildrenRequest
): Promise<DataSourceNode[]> => {
  const hrstart = process.hrtime();
  const { path } = req;
  const children = await conn.getChildren(path);
  const elapsed = process.hrtime(hrstart);
  log.info("dbGetChildren: evaluated query in", prettyHRTime(elapsed));
  return children;
};

const dbConnGetTableName = async (
  conn: DataSourceConnection,
  req: DbConnGetTableNameRequest
): Promise<string> => {
  const hrstart = process.hrtime();
  const { path } = req;
  const tableName = await conn.getTableName(path);
  const elapsed = process.hrtime(hrstart);
  log.info("dbGetTableName: evaluated query in", prettyHRTime(elapsed));
  return tableName;
};

const dbConnGetTableSchema = async (
  conn: DataSourceConnection,
  req: DbConnGetTableSchemaRequest
): Promise<Schema> => {
  const hrstart = process.hrtime();
  const { tableName } = req;
  const schema = await conn.getTableSchema(tableName);
  const elapsed = process.hrtime(hrstart);
  log.info("dbGetTableSchema: evaluated query in", prettyHRTime(elapsed));
  return schema;
};

const dbConnGetColumnStatsMap = async (
  conn: DataSourceConnection,
  req: DbConnGetColumnStatsMapRequest
): Promise<ColumnStatsMap> => {
  const hrstart = process.hrtime();
  const { queryStr } = req;
  const query = deserializeQueryReq(queryStr) as any;
  const columnStatsMap = await conn.getColumnStatsMap(query);
  const elapsed = process.hrtime(hrstart);
  log.info("dbGetColumnStatsMap: evaluated query in", prettyHRTime(elapsed));
  return columnStatsMap;
};

const dbConnDescribeExpr = async (
  conn: DataSourceConnection,
  req: DbConnDescribeExprRequest
): Promise<ExprDescription> => {
  const query = deserializeQueryReq(req.queryStr) as any;
  return conn.describeExpr(query, req.sql);
};

const dbConnInterrupt = async (conn: DataSourceConnection, req: DbConnInterruptRequest): Promise<null> => {
  await conn.interrupt?.(req.tag);
  return null;
};

// an EngineReqHandler wraps a req in an EngineReq that carries an
// db engine identifier (DataSourceId) that is used to identify
// a particular Db instance for dispatching the Db request.

type EngineReqHandler<Req, Resp> = (req: EngineReq<Req>) => Promise<Resp>;

function mkEngineReqHandler<Req, Resp>(
  srvFn: (dbConn: DataSourceConnection, req: Req) => Promise<Resp>
): EngineReqHandler<Req, Resp> {
  const handler = async (ereq: EngineReq<Req>): Promise<Resp> => {
    const { engine, req } = ereq;
    const dbConn = await getConnection(engine);
    const res = srvFn(dbConn, req);
    return res;
  };
  return handler;
}

const handleDbConnEvalQuery = mkEngineReqHandler(dbConnEvalQuery);
const handleDbConnRowCount = mkEngineReqHandler(dbConnRowCount);
// (Asked for as a source is opened, so it's listed again if it had been removed.)
const handleDbConnGetRootNode = async ({ engine }: EngineReq<unknown>): Promise<DataSourceNode> =>
  dbConnGetRootNode(await listConnection(engine));
const handleDbConnGetChildren = mkEngineReqHandler(dbConnGetChildren);
const handleDbConnGetTableName = mkEngineReqHandler(dbConnGetTableName);
const handleDbConnGetTableSchema = mkEngineReqHandler(dbConnGetTableSchema);
const handleDbConnGetColumnStatsMap = mkEngineReqHandler(
  dbConnGetColumnStatsMap
);

let providerRegistry: { [providerName: string]: DataSourceProvider } = {};

// Called during static initialization from linked provider library
export function registerProvider(provider: DataSourceProvider): void {
  providerRegistry[provider.providerName] = provider;
}

let instanceCache: { [key: string]: Promise<DataSourceConnection> } = {};

let resolvedConnections: DataSourceConnection[] = [];

/*
 * internal utility to record a DataSourceConnection in our connection cache
 * when the initial connection promise resolves.
 */
const saveOnResolve = async (
  pconn: Promise<DataSourceConnection>,
  hidden: boolean
): Promise<DataSourceConnection> => {
  const c = await pconn;
  if (!hidden) {
    resolvedConnections.push(c);
  }
  return c;
};

interface GetConnectionOptions {
  hidden: boolean; // hidden connections won't appear in getDataSources list
}

const defaultGetConnectionOptions: GetConnectionOptions = {
  hidden: false,
};

/**
 * Used to both populate and read from the instance cache
 *
 */
export async function getConnection(
  sourceId: DataSourceId,
  options?: GetConnectionOptions
): Promise<DataSourceConnection> {
  const opts = options ?? defaultGetConnectionOptions;
  const key = JSON.stringify(sourceId);
  let connPromise: Promise<DataSourceConnection> | undefined;
  connPromise = instanceCache[key];
  if (!connPromise) {
    const { providerName, resourceId } = sourceId;
    let provider: DataSourceProvider | undefined =
      providerRegistry[providerName];

    if (!provider) {
      throw new Error(
        `getConnection: no registered DataSourceProvider for provider name '${providerName}'`
      );
    }
    connPromise = saveOnResolve(
      provider.connect(resourceId),
      opts.hidden
    );
    instanceCache[key] = connPromise;
  }
  return connPromise;
}

const isSource = (id: DataSourceId) => (c: DataSourceConnection) =>
  c.sourceId.providerName === id.providerName && c.sourceId.resourceId === id.resourceId;

/**
 * Connect to a data source, and list it (getDataSources), as when it's opened:
 * it may have been taken off the list. `at`: where in the list (default: the end).
 */
export async function listConnection(sourceId: DataSourceId, at?: number): Promise<DataSourceConnection> {
  const conn = await getConnection(sourceId);
  const listed = resolvedConnections.some(isSource(conn.sourceId));
  if (!listed) {
    resolvedConnections.splice(at ?? resolvedConnections.length, 0, conn);
  }
  return conn;
}

/**
 * Take a data source off the list of data sources (getDataSources), as when
 * it's removed from Data sources. It stays connected, as another window may
 * be showing a table from it. Returns where in the list it was (-1: it wasn't).
 */
export function unlistConnection(sourceId: DataSourceId): number {
  const at = resolvedConnections.findIndex(isSource(sourceId));
  resolvedConnections = resolvedConnections.filter((c) => !isSource(sourceId)(c));
  return at;
}

const connectionNodeId = async (
  conn: DataSourceConnection
): Promise<DataSourceId> => {
  return conn.sourceId;
};

interface GetDataSourcesResult {
  dataSourceIds: DataSourceId[];
}

async function getDataSources(): Promise<DataSourceId[]> {
  const nodeIds: Promise<DataSourceId>[] =
    resolvedConnections.map(connectionNodeId);
  return Promise.all(nodeIds);
}

const handleGetDataSources = async (): Promise<GetDataSourcesResult> => {
  const hrstart = process.hrtime();
  const dataSourceIds = await getDataSources();
  const elapsed = process.hrtime(hrstart);
  // log.info("getDataSources: evaluated in  ", prettyHRTime(elapsed));
  const resObj = {
    dataSourceIds,
  };
  return resObj;
};

/**
 * server side of getSourceInfo standalone function, which operates on absolute paths.
 */
interface GetSourceInfoRequest {
  path: DataSourcePath;
}

interface GetSourceInfoResult {
  sourceInfo: DataSourceNode;
}

type AnyReqHandler = (req: any) => Promise<any>;

type ResultReqHandler<T> = (req: any) => Promise<Result<T>>;

const exceptionHandler =
  (hf: AnyReqHandler): ResultReqHandler<any> =>
  async (req: any) => {
    try {
      const value = await hf(req);
      return { status: "Ok", value };
    } catch (errVal) {
      console.error(
        "reltab server: exceptionHandler caught error: ",
        errVal,
        (errVal as any).stack
      );
      return { status: "Err", errVal: serializeError(errVal as Error) };
    }
  };

const simpleJSONHandler =
  (hf: AnyReqHandler): EncodedRequestHandler =>
  async (encodedReq: string): Promise<string> => {
    const req = JSON.parse(encodedReq);
    const resp = await hf(req);
    return JSON.stringify(
      resp,
      (_, v) => (typeof v === "bigint" ? v.toString() : v),
      2
    );
  };

export const serverInit = (ts: TransportServer) => {
  ts.registerInvokeHandler(
    "getDataSources",
    simpleJSONHandler(exceptionHandler(handleGetDataSources))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.evalQuery",
    simpleJSONHandler(exceptionHandler(handleDbConnEvalQuery))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.rowCount",
    simpleJSONHandler(exceptionHandler(handleDbConnRowCount))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.getRootNode",
    simpleJSONHandler(exceptionHandler(handleDbConnGetRootNode))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.getChildren",
    simpleJSONHandler(exceptionHandler(handleDbConnGetChildren))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.getTableName",
    simpleJSONHandler(exceptionHandler(handleDbConnGetTableName))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.getTableSchema",
    simpleJSONHandler(exceptionHandler(handleDbConnGetTableSchema))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.getColumnStatsMap",
    simpleJSONHandler(exceptionHandler(handleDbConnGetColumnStatsMap))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.describeExpr",
    simpleJSONHandler(exceptionHandler(mkEngineReqHandler(dbConnDescribeExpr)))
  );
  ts.registerInvokeHandler(
    "DataSourceConnection.interrupt",
    simpleJSONHandler(exceptionHandler(mkEngineReqHandler(dbConnInterrupt)))
  );
};

/**
 * Useful when we want to make utility routines that can work either
 * locally or remotely
 */
export class LocalReltabConnection implements ReltabConnection {
  private static instance: LocalReltabConnection | null;
  private constructor() {}
  static getInstance(): LocalReltabConnection {
    if (!LocalReltabConnection.instance) {
      LocalReltabConnection.instance = new LocalReltabConnection();
    }
    return LocalReltabConnection.instance;
  }

  async connect(sourceId: DataSourceId): Promise<DataSourceConnection> {
    return getConnection(sourceId);
  }

  async getDataSources(): Promise<DataSourceId[]> {
    return getDataSources();
  }
}
