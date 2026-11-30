import * as reltab from "reltab";
import * as _ from "lodash";
import { Path, PathTree } from "./PathTree";
import {
  DataSourceConnection,
  QueryExp,
  Schema,
  AggColSpec,
  asString,
  cast,
  ValExp,
  ColumnMapInfo,
} from "reltab"; // eslint-disable-line

export * from "./PathTree";
export * from "./colPivot";

/**
 * How a column is aggregated in the tree: an aggregation function, or a
 * formula over other columns' aggregates (phase 6: a calculated column's
 * "Of the totals", or a column pivot's change from the previous key).
 */
export type AggSpec = reltab.AggFn | reltab.AggFormula;

export type AggSpecMap = { [cid: string]: AggSpec };

/** Column `cid`'s AggColSpec under `spec` (its type's default if there's none). */
export const aggColSpec = (spec: AggSpec | null | undefined, cid: string): AggColSpec =>
  spec == null ? cid : typeof spec === "string" ? [spec, cid] : { id: cid, formula: spec };

/**
 * The columns aggtree and the viewer add to a table's (pivot paths, depth,
 * row ids, column pivots' columns) are named with this prefix, so that they
 * don't collide with the table's own, such as a MongoDB export's `_id` (#292).
 */
export const internalColumnPrefix = "_tad_";

/** Whether `cid` is one of the internal columns, not one of the table's. */
export const isInternalColumn = (cid: string): boolean => cid.startsWith(internalColumnPrefix);

/**
 * The range of a column's values at one level of a pivot tree (for colours
 * by value): the lowest, the highest and the mean of the non-null values,
 * and how many there are. lo, hi and mean are null if there are none.
 */
export interface LevelStats {
  lo: number | null;
  hi: number | null;
  mean: number | null;
  count: number;
}

const toNumber = (v: any): number | null =>
  v == null ? null : typeof v === "number" ? v : Number(v);

const { col, constVal } = reltab;
const PATHSEP = "#";
const ENCPATHSEP = "%23";
/*
 *  We used to use encodeURIComponent, but this isn't readily available on
 *  SQLite and we need to use the same encoding in both places so that
 *  path sort order works out correctly.
 *
 *  We'll do this much simpler string encoding that escapes % chars and PATHSEP.
 *  Can still be decoded with decodeURIComponent.
 */

const simpleStringEncode = (str?: string | null): string | undefined | null => {
  if (str == null) {
    return null;
  }

  return str.replace("%", "%25").replace(PATHSEP, ENCPATHSEP);
};

export const encodePath = (path: Path): string => {
  // const eps = path.map(encodeURIComponent)
  const eps = path.map(simpleStringEncode);
  const ret = PATHSEP + eps.join(PATHSEP);
  return ret;
};
export const decodePath = (pathStr: string): Path => {
  pathStr = pathStr.slice(1); // drop leading PATHSEP

  const eps = pathStr.length > 0 ? pathStr.split(PATHSEP) : [];
  const path = eps.map(decodeURIComponent);
  return path;
};

const addPathCols = (
  baseQuery: QueryExp,
  baseDepth: number,
  maxDepth: number
): QueryExp => {
  let retQuery = baseQuery;

  for (let i = baseDepth; i < maxDepth - 1; i++) {
    retQuery = retQuery.extend("_tad_path" + i, asString(constVal(null)));
  }

  return retQuery;
};

export class VPivotTree {
  rt: DataSourceConnection;
  baseQuery: QueryExp;
  pivotColumns: Array<string>;
  pivotLeafColumn: string | undefined | null;
  baseSchema: reltab.Schema;
  outCols: Array<string>;
  rootQuery: QueryExp | undefined | null;
  sortKey: Array<[string, boolean]>;
  aggMap: AggSpecMap | undefined | null;

  constructor(
    rt: DataSourceConnection,
    baseQuery: QueryExp,
    baseSchema: reltab.Schema,
    pivotColumns: Array<string>,
    pivotLeafColumn: string | undefined | null,
    outCols: Array<string>,
    rootQuery: QueryExp | undefined | null,
    sortKey: Array<[string, boolean]>,
    inAggMap?: AggSpecMap | null
  ) {
    this.rt = rt;
    this.pivotColumns = pivotColumns;
    this.pivotLeafColumn = pivotLeafColumn;
    this.baseQuery = baseQuery;
    this.baseSchema = baseSchema;
    this.outCols = outCols;
    this.rootQuery = rootQuery;
    this.sortKey = sortKey;
    this.aggMap = inAggMap;
  }
  /*
   * returns a query for the children of the specified path:
   */

  applyPath(path: Path): QueryExp {
    // TODO: Think about how to use rollupBy or a smaller number of groupBys that get chopped up
    // and cache result for efficiency
    // queries are immutable so no need to clone:
    var pathQuery = this.baseQuery; // recCountQuery
    // We will filter by all path components, and then group by the next pivot Column:

    if (path.length > this.pivotColumns.length) {
      throw new Error("applyPath: path length > pivot columns");
    }

    if (path.length > 0) {
      var pred = reltab.and();

      for (var i = 0; i < path.length; i++) {
        let pathElem = path[i];
        let pivotColExp = col(this.pivotColumns[i]);

        if (pathElem == null) {
          pred = pred.isNull(pivotColExp);
        } else {
          pred = pred.eq(pivotColExp, constVal(pathElem));
        }
      }

      pathQuery = pathQuery.filter(pred);
    }

    const pivotColumnInfo: ColumnMapInfo = {
      id: "_tad_pivot",
      displayName: "_tad_pivot",
    };
    const aggCols = this.baseSchema.columns;
    const aggMap = this.aggMap;
    const gbAggs: AggColSpec[] =
      aggMap != null ? aggCols.map((cid) => aggColSpec(aggMap[cid], cid)) : aggCols;

    if (path.length < this.pivotColumns.length) {
      /* was: 
      pathQuery = pathQuery
        .groupBy([this.pivotColumns[path.length]], gbAggs)
        .mapColumnsByIndex({
          "0": pivotColumnInfo,
        });
        ...but this leads to ambiguity in the use of the pivot column name, that some SQL engines (BigQuery) don't like,
        so we'll push the definition of _tad_pivot column inside the GroupBy:
      */
      pathQuery = pathQuery
        .extend("_tad_pivot", asString(col(this.pivotColumns[path.length])), {
          displayName: "_tad_pivot",
        })
        .groupBy(["_tad_pivot"], gbAggs);
    } else {
      // leaf level
      const leafExp =
        this.pivotLeafColumn == null
          ? constVal("")
          : asString(col(this.pivotLeafColumn!));
      pathQuery = pathQuery.extend("_tad_pivot", leafExp);
    }

    const depth = path.length + 1;
    pathQuery = pathQuery
      .extend("_tad_depth", constVal(depth))
      .extend("_tad_isRoot", constVal(false))
      .project(this.outCols);
    /*
     * The point of the '_tad_sortVal_<i>' column is that it will be 1 for all rows of
     * depth >= i, 0 for rows where depth < i (which are higher in the pivot tree).
     * We do an ascending sort on this before
     * adding the '_tad_sortVal_<i>_<j>' cols to ensure that parents always come
     * before their children; without this we'd end up putting parent row
     * immediately after children when sorted descending by some column
     */

    const maxDepth = this.pivotColumns.length + 1;

    for (let i = 0; i < maxDepth; i++) {
      const depthVal = depth > i ? 1 : 0;
      pathQuery = pathQuery.extend("_tad_sortVal_" + i, constVal(depthVal));
    }

    for (let i = 0; i < this.pivotColumns.length; i++) {
      let pathElemExp: ValExp = constVal(null);

      if (i < path.length) {
        let colType = this.baseSchema.columnType(this.pivotColumns[i]);
        pathElemExp = constVal(path[i]);
      } else if (i === path.length) {
        pathElemExp = col("_tad_pivot"); // SQL expression referring to _tad_pivot column
      }

      pathQuery = pathQuery.extend("_tad_path" + i, asString(pathElemExp));
    }

    // TODO: Should we optionally also insert _childCount and _leafCount ?
    // _childCount would count next level of groupBy,
    // _leafCount would do count() at point of calculating
    // filter for current path (before doing groupBy).
    // These can certainly have non-trivial costs to calculate

    return pathQuery;
  }
  /**
   * A query for the range of each of `columns`' values at one depth of the
   * tree, as the tree shows them (doc/direct-plan.md, query layer §4):
   * at depth d, from 1 to the number of pivot columns, the groups of the
   * first d pivot columns, aggregated as the tree aggregates them; at one
   * more than that, the leaf rows. (Depth 0 is the totals row.)
   *
   * One row: for the column at index i, _lo_i, _hi_i, _mean_i and _n_i.
   * A column that the level is grouped by has no range there (its values
   * are the groups' keys), so it's left out: see levelStatsColumns.
   */
  getLevelStatsQuery(depth: number, columns: string[]): QueryExp {
    const cols = this.levelStatsColumns(depth, columns);
    let query = this.baseQuery;
    if (depth <= this.pivotColumns.length) {
      const aggMap = this.aggMap;
      const aggs: AggColSpec[] = cols.map((cid) => aggColSpec(aggMap?.[cid], cid));
      query = query.groupBy(this.pivotColumns.slice(0, depth), aggs);
    }
    const stats: AggColSpec[] = [];
    cols.forEach((cid, i) => {
      query = query
        .extend(`_tad_lo_${i}`, col(cid))
        .extend(`_tad_hi_${i}`, col(cid))
        .extend(`_tad_mean_${i}`, col(cid))
        .extend(`_tad_n_${i}`, col(cid));
      stats.push(["min", `_tad_lo_${i}`], ["max", `_tad_hi_${i}`], ["avg", `_tad_mean_${i}`], ["count", `_tad_n_${i}`]);
    });
    return query.groupBy([], stats);
  }

  /** The columns of `columns` that have a range at `depth` (see getLevelStatsQuery). */
  levelStatsColumns(depth: number, columns: string[]): string[] {
    // (Leaf rows aren't grouped: each has its own value.)
    const keys = depth <= this.pivotColumns.length ? this.pivotColumns.slice(0, depth) : [];
    return columns.filter((cid) => !keys.includes(cid));
  }

  /** The range of each of `columns`' values at `depth` (see getLevelStatsQuery). */
  async getLevelStats(depth: number, columns: string[]): Promise<{ [cid: string]: LevelStats }> {
    const cols = this.levelStatsColumns(depth, columns);
    const ret: { [cid: string]: LevelStats } = {};
    if (cols.length === 0) {
      return ret;
    }
    const res = await this.rt.evalQuery(this.getLevelStatsQuery(depth, columns));
    const row: any = res.rowData[0] ?? {};
    cols.forEach((cid, i) => {
      ret[cid] = {
        lo: toNumber(row[`_tad_lo_${i}`]),
        hi: toNumber(row[`_tad_hi_${i}`]),
        mean: toNumber(row[`_tad_mean_${i}`]),
        count: toNumber(row[`_tad_n_${i}`]) ?? 0,
      };
    });
    return ret;
  }

  /*
   * get query for joining with pathQuery to sort to specified depth
   */

  getSortQuery(depth: number): QueryExp {
    let sortQuery = this.baseQuery; // recCountQuery

    const sortCols = this.sortKey.map((p) => p[0]);
    const aggMap = this.aggMap;
    const sortColAggs: AggColSpec[] =
      aggMap != null ? sortCols.map((cid) => aggColSpec(aggMap[cid], cid)) : sortCols;
    const gbCols = this.pivotColumns.slice(0, depth);
    sortQuery = sortQuery.groupBy(gbCols, sortColAggs);
    let colMap: { [cid: string]: { id: string } } = {};

    for (let i = 0; i < gbCols.length; i++) {
      const pathColName = "_tad_path" + i;
      colMap[gbCols[i]] = {
        id: pathColName,
      };
    }

    sortQuery = sortQuery.mapColumns(colMap);
    const pathLevel = depth - 1;
    let sortColMap: { [cid: string]: { id: string } } = {};

    for (let i = 0; i < sortCols.length; i++) {
      let colIndex = gbCols.length + i;
      let colName = "_tad_sortVal_" + pathLevel.toString() + "_" + i.toString();
      sortColMap[colIndex.toString()] = {
        id: colName,
      };
    }

    sortQuery = sortQuery.mapColumnsByIndex(sortColMap);
    return sortQuery;
  }
  /*
   * get query for full tree state from a set of openPaths
   */

  getTreeQuery(openPaths: PathTree): QueryExp {
    const maxDepth = this.pivotColumns.length + 1;
    let resQuery = null;

    if (this.rootQuery) {
      resQuery = this.rootQuery;

      for (let i = 0; i < maxDepth; i++) {
        resQuery = resQuery.extend("_tad_sortVal_" + i, constVal(0));
      }

      resQuery = addPathCols(resQuery, 0, maxDepth);
    }

    const openRoot = this.applyPath([]); // immediate children of root

    if (resQuery) {
      resQuery = resQuery.concat(openRoot);
    } else {
      resQuery = openRoot;
    }

    for (let path of openPaths.iter()) {
      let subQuery = this.applyPath(path);
      resQuery = resQuery.concat(subQuery);
    }

    const sortArg: [string, boolean][] = [];

    for (let i = 0; i < maxDepth - 1; i++) {
      sortArg.push(["_tad_path" + i, true]);
    }

    resQuery = resQuery.sort(sortArg);
    return resQuery;
  }
  /*
   * get query for full tree state from a set of openPaths, joined with
   * relevant sort queries based on pivot depth, and with appropriate
   * order by clause
   */

  getSortedTreeQuery(openPaths: PathTree): QueryExp {
    const tq = this.getTreeQuery(openPaths);
    let jtq = tq; // add sort queries for each pivot depth and join to tree query

    for (let i = 0; i < this.pivotColumns.length; i++) {
      let depth = i + 1;
      let sq = this.getSortQuery(depth);

      let joinKey = _.range(0, depth).map((j) => "_tad_path" + j);

      // (Null-safe: a NULL pivot key is a group, and needs its sort values.)
      jtq = jtq.join(sq, joinKey, "LeftOuterNullSafe");
    }

    // Each level is in its pivot column's order: the _tad_path columns are text,
    // so a number pivot's are cast back, to sort 2 before 10.
    const pathOrder: string[] = [];
    for (let i = 0; i < this.pivotColumns.length; i++) {
      const ct = this.baseSchema.columnType(this.pivotColumns[i]);
      if (ct.kind === "integer" || ct.kind === "real") {
        jtq = jtq.extend("_tad_pathOrd" + i, cast(col("_tad_path" + i), ct));
        pathOrder.push("_tad_pathOrd" + i);
      } else {
        pathOrder.push("_tad_path" + i);
      }
    }

    // Now let's work out the sort key:
    // potential opt: Eliminate if root not shown

    let tsortKey: [string, boolean][] = [];

    if (this.rootQuery !== null) {
      tsortKey.push(["_tad_isRoot", false]);
    }
    let stq: reltab.QueryExp = jtq;

    if (this.pivotColumns.length > 0 || this.sortKey.length > 0) {
      for (let i = 0; i < this.pivotColumns.length; i++) {
        tsortKey.push(["_tad_sortVal_" + i.toString(), true]);

        // sort keys for this depth:
        let dsortKey: [string, boolean][] = _.range(0, this.sortKey.length).map(
          (j) => ["_tad_sortVal_" + i + "_" + j, this.sortKey[j][1]]
        );

        tsortKey = tsortKey.concat(dsortKey); // splice in path at this depth:

        tsortKey.push([pathOrder[i], true]);
      }

      // Add the final _sortVal_i:
      const maxDepth = this.pivotColumns.length;
      tsortKey.push(["_tad_sortVal_" + maxDepth.toString(), true]); // Finally, add the sort key columns itself for leaf level:

      tsortKey = tsortKey.concat(this.sortKey);
    }

    if (tsortKey.length > 0) {
      stq = stq.sort(tsortKey);
    }

    return stq;
  }
}
/**
 * The record count column added to a table: 1 on every row, so its sum counts
 * rows. Its id is one no table has (not internalColumnPrefix, as it's listed
 * like the table's columns), and it's shown as recordCountName, so a table's
 * own "Row count" or "Rows" column is just another column.
 */
export const recordCountColumn = "__tad_row_count";

/** The record count column's name, as the column list, grid and exports show it. */
export const recordCountName = "Row count";

/**
 * The record count column's id before 1.0, in saved views. A view that names
 * it, on a table without a column of its own by that name, means
 * recordCountColumn.
 */
export const legacyRecordCountColumn = "Rec";

const withRecordCount = (q: QueryExp): QueryExp =>
  q.extend(recordCountColumn, constVal(1), { displayName: recordCountName });

/**
 * A table's schema, with the record count column (`recordCount`) when
 * `showRecordCount` is set, unless the table has a column with its id.
 */
export const getTableSchema = async (
  rt: DataSourceConnection,
  baseQuery: QueryExp,
  showRecordCount = true
): Promise<{ schema: Schema; recordCount: boolean }> => {
  // the usual SQL where 1=0 trick:
  const schemaQuery = baseQuery.filter(reltab.and().eq(constVal(1), constVal(0)));
  const own = (await rt.evalQuery(schemaQuery)).schema;
  if (!showRecordCount || own.columns.includes(recordCountColumn)) {
    return { schema: own, recordCount: false };
  }
  const schema = (await rt.evalQuery(withRecordCount(schemaQuery))).schema;
  return { schema, recordCount: true };
};

export const getBaseSchema = async (
  rt: DataSourceConnection,
  baseQuery: QueryExp,
  showRecordCount = true
): Promise<Schema> => (await getTableSchema(rt, baseQuery, showRecordCount)).schema;
export function vpivot(
  rt: DataSourceConnection,
  baseQuery: QueryExp,
  baseSchema: Schema,
  pivotColumns: Array<string>,
  pivotLeafColumn: string | undefined | null,
  showRoot: boolean,
  sortKey: Array<[string, boolean]>,
  inAggMap: AggSpecMap | undefined | null = null,
  showRecordCount = true
): VPivotTree {
  const aggMap = inAggMap; // just for Flow

  if (showRecordCount) {
    baseQuery = withRecordCount(baseQuery);
  }
  const hiddenCols = ["_tad_depth", "_tad_pivot", "_tad_isRoot"];
  const outCols = baseSchema.columns.concat(hiddenCols);
  const gbCols = baseSchema.columns.slice();
  const gbAggs: AggColSpec[] =
    aggMap != null ? gbCols.map((cid) => aggColSpec(aggMap[cid], cid)) : gbCols;
  let rootQuery = null;

  if (showRoot) {
    rootQuery = baseQuery
      .groupBy([], gbAggs)
      .extend("_tad_pivot", asString(constVal(null)))
      .extend("_tad_depth", constVal(0))
      .extend("_tad_isRoot", constVal(true))
      .project(outCols);
  }

  return new VPivotTree(
    rt,
    baseQuery,
    baseSchema,
    pivotColumns,
    pivotLeafColumn,
    outCols,
    rootQuery,
    sortKey,
    aggMap
  );
}
