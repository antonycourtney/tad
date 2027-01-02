/**
 * Hierarchical organization of data sources.
 */

import { SQLDialect } from "./dialect";
import { QueryExp } from "./QueryExp";
import { defaultEvalQueryOptions } from "./remote/Connection";
import { Schema } from "./Schema";

import { Row, LeafSchemaMap, TableRep } from "./TableRep";
import * as log from "loglevel";
import { QueryLeafDep, TableQueryRep } from "./QueryRep";
import { ColumnStatsMap } from "./ColumnStats";

export type DataSourceKind =
  | "DataSource"
  | "Database"
  | "Dataset"
  | "Table"
  | "Directory"
  | "File";

// Static registry of globally unique DataSourceProvider names:
export type DataSourceProviderName =
  | "aws-athena"
  | "bigquery"
  | "duckdb"
  | "sqlite"
  | "snowflake"
  | "localfs"
  | "s3"
  | "motherduck";

export interface DataSourceId {
  providerName: DataSourceProviderName;
  resourceId: string; // A provider-specific string to identify the data source (':memory', path to a directory or file, etc)
}

export interface DataSourcePath {
  sourceId: DataSourceId;
  path: string[];
}

export interface DataSourceNode {
  id: string; // component of DataSourcePath.path, or fully qualified name for leaf nodes
  kind: DataSourceKind;
  displayName: string;
  description?: string;
  isContainer: boolean; // true iff this node can have children
  /** On the last of a container's children: it has more, which weren't listed. */
  moreNotListed?: boolean;
}

export interface EvalQueryOptions {
  showQueries?: boolean;
  /**
   * The work the query is for (such as a view's settings), so that it can
   * be interrupted when its result is no longer wanted (see `interrupt`).
   */
  tag?: string;
}

/**
 * A driver for a particular database, capable of
 * executing SQL queries, obtaining schema info
 * for tables and queries, and enumerating
 * data catalog information
 */
export interface DbDriver {
  readonly sourceId: DataSourceId;
  readonly dialect: SQLDialect;

  /** Run a query; `tag` is the work it's for (see EvalQueryOptions). */
  runSqlQuery(sqlQuery: string, tag?: string): Promise<Row[]>;
  /** Interrupt the running queries for work `tag`, where the database can. */
  interrupt?(tag: string): void;
  getTableSchema(tableName: string): Promise<Schema>;
  getSqlQuerySchema(sqlQuery: string): Promise<Schema>;

  getSqlQueryColumnStatsMap(sqlQuery: string): Promise<ColumnStatsMap>;

  /**
   * Whether a calculated column's SQL is safe to run here (see
   * sqlExprCheck.ts): null if so, otherwise why not. Without it, a data
   * source has no calculated columns.
   */
  checkSqlExpr?(sql: string): Promise<string | null>;

  getRootNode(): Promise<DataSourceNode>;
  getChildren(path: DataSourcePath): Promise<DataSourceNode[]>;

  // Get a table name that can be used in queries:
  getTableName(path: DataSourcePath): Promise<string>;

  // display name for this connection
  getDisplayName(): Promise<string>;
}

/** A calculated column's SQL type, or why it can't be used (see describeExpr). */
export type ExprDescription = { sqlType: string; error?: undefined } | { error: string; sqlType?: undefined };

/**
 * A local or remote connection to a data source.
 */
export interface DataSourceConnection {
  readonly sourceId: DataSourceId;

  evalQuery(
    query: QueryExp,
    offset?: number,
    limit?: number,
    options?: EvalQueryOptions
  ): Promise<TableRep>;
  rowCount(query: QueryExp, options?: EvalQueryOptions): Promise<number>;

  getTableSchema(tableName: string): Promise<Schema>;

  getColumnStatsMap(query: QueryExp): Promise<ColumnStatsMap>;

  /**
   * What a calculated column's SQL gives over a query's rows: its SQL type,
   * or why it can't be used (the safety check's reason, or the data
   * source's error).
   */
  describeExpr(query: QueryExp, sql: string): Promise<ExprDescription>;

  /**
   * Interrupt the running queries tagged `tag` (EvalQueryOptions), whose
   * results are no longer wanted: they fail. Not every data source can.
   */
  interrupt?(tag: string): Promise<void>;

  getRootNode(): Promise<DataSourceNode>;
  getChildren(path: DataSourcePath): Promise<DataSourceNode[]>;

  // Get a table name that can be used in queries:
  getTableName(path: DataSourcePath): Promise<string>;

  // display name for this connection
  getDisplayName(): Promise<string>;
}

/**
 * The standard implementation of DataSourceConnection interface,
 * backed by an underlying DbDriver.
 */
export class DbDataSource implements DataSourceConnection {
  readonly sourceId: DataSourceId;

  readonly db: DbDriver;
  private tableMap: LeafSchemaMap;
  /** The safety check's result for each calculated column's SQL. */
  private sqlChecks: Map<string, Promise<string | null>> = new Map();

  constructor(db: DbDriver) {
    this.db = db;
    this.sourceId = db.sourceId;
    this.tableMap = {};
  }

  async getSqlForQuery(
    query: QueryExp,
    offset?: number,
    limit?: number
  ): Promise<string> {
    await this.ensureLeafDeps(query);
    const schema = query.getSchema(this.db.dialect, this.tableMap);
    const sqlQuery = query.toSql(this.db.dialect, this.tableMap, offset, limit);
    return sqlQuery;
  }

  async evalQuery(
    query: QueryExp,
    offset?: number,
    limit?: number,
    options?: EvalQueryOptions
  ): Promise<TableRep> {
    const sqlQuery = await this.getSqlForQuery(query, offset, limit);
    const schema = query.getSchema(this.db.dialect, this.tableMap);
    const trueOptions = options ? options : defaultEvalQueryOptions;

    if (trueOptions.showQueries) {
      // log.info("time to generate sql: %ds %dms", t1s, t1ns / 1e6);
      log.info("evalQuery: evaluating:\n" + sqlQuery);
    }

    const rows = await this.db.runSqlQuery(sqlQuery, trueOptions.tag);
    const ret = new TableRep(schema, rows);

    /*
    if (this.showQueries) {
      log.info("time to run query: %ds %dms", t3s, t3ns / 1e6);
      log.info("time to mk table rep: %ds %dms", t4s, t4ns / 1e6);
    }
    */

    return ret;
  }

  async rowCount(query: QueryExp, options?: EvalQueryOptions): Promise<number> {
    await this.ensureLeafDeps(query);
    const countSql = query.toCountSql(this.db.dialect, this.tableMap);

    const trueOptions = options ? options : defaultEvalQueryOptions;

    if (trueOptions.showQueries) {
      // log.info("time to generate sql: %ds %dms", t1s, t1ns / 1e6);
      log.debug("rowCount: evaluating: \n" + countSql);
    }

    const rows = await this.db.runSqlQuery(countSql, trueOptions.tag);
    let rowCount = rows[0].rowCount as number;
    if (typeof rowCount === "bigint") {
      const rcVal = rowCount as bigint;
      rowCount = Number.parseInt(rcVal.toString());
    }
    return rowCount;
  }

  async interrupt(tag: string): Promise<void> {
    this.db.interrupt?.(tag);
  }

  /** Why a calculated column's SQL can't run here, or null if it can (cached). */
  checkSql(sql: string): Promise<string | null> {
    let check = this.sqlChecks.get(sql);
    if (check === undefined) {
      check =
        this.db.checkSqlExpr != null
          ? this.db.checkSqlExpr(sql)
          : Promise.resolve("This data source doesn’t have calculated columns");
      this.sqlChecks.set(sql, check);
    }
    return check;
  }

  async describeExpr(query: QueryExp, sql: string): Promise<ExprDescription> {
    try {
      const why = await this.checkSql(sql);
      if (why !== null) {
        return { error: why };
      }
      const baseSql = await this.getSqlForQuery(query);
      const schema = await this.db.getSqlQuerySchema(
        `SELECT (${sql}) AS "_expr" FROM (${baseSql}) AS "_base"`
      );
      return { sqlType: schema.columnMetadata["_expr"].columnType };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  // ensure every table (or base query) mentioned in query is registered,
  // and that its calculated columns' SQL is safe to run:
  async ensureLeafDeps(query: QueryExp): Promise<void> {
    for (const sql of query.sqlExps()) {
      const why = await this.checkSql(sql);
      if (why !== null) {
        throw new Error(`Tad didn’t run a calculated column’s SQL: ${why}`);
      }
    }
    const leafDepsMap = query.getLeafDeps();
    for (const [leafKey, leafQuery] of leafDepsMap.entries()) {
      if (this.tableMap[leafKey] === undefined) {
        await this.getLeafDepSchema(leafKey, leafQuery);
      }
    }
  }

  async getLeafDepSchema(
    leafKey: string,
    leafQuery: QueryLeafDep
  ): Promise<Schema> {
    let schema: Schema | undefined = this.tableMap[leafKey];
    if (!schema) {
      switch (leafQuery.operator) {
        case "table":
          schema = await this.db.getTableSchema(leafQuery.tableName);
          break;
        case "sql":
          schema = await this.db.getSqlQuerySchema(leafQuery.sqlQuery);
          break;
        default:
          const invalidQuery: never = leafQuery;
          throw new Error(
            "getLeafDepInfo: Unknown operator for leaf query: " + leafQuery
          );
      }
      if (schema) {
        this.tableMap[leafKey] = schema;
      }
    }
    return schema;
  }

  async getSchema(query: QueryExp): Promise<Schema> {
    await this.ensureLeafDeps(query);
    const schema = query.getSchema(this.db.dialect, this.tableMap);
    return schema;
  }

  getTableSchema(tableName: string): Promise<Schema> {
    const leafDep: TableQueryRep = { operator: "table", tableName };
    const leafKey = JSON.stringify(leafDep);
    return this.getLeafDepSchema(leafKey, leafDep);
  }

  async getColumnStatsMap(query: QueryExp): Promise<ColumnStatsMap> {
    const sqlQuery = await this.getSqlForQuery(query);
    const columnStatsMap = await this.db.getSqlQueryColumnStatsMap(sqlQuery);
    return columnStatsMap;
  }

  getRootNode(): Promise<DataSourceNode> {
    return this.db.getRootNode();
  }

  getChildren(path: DataSourcePath): Promise<DataSourceNode[]> {
    return this.db.getChildren(path);
  }

  // Get a table name that can be used in queries:
  getTableName(path: DataSourcePath): Promise<string> {
    return this.db.getTableName(path);
  }

  // display name for this connection
  getDisplayName(): Promise<string> {
    return this.db.getDisplayName();
  }
}

export interface DataSourceProvider {
  readonly providerName: DataSourceProviderName;
  connect(resourceId: string): Promise<DataSourceConnection>;
}
