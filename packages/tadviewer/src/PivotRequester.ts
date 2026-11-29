import * as reltab from "reltab";
import * as aggtree from "aggtree";
import { PagedDataView, DataRow } from "./PagedDataView";
import { ViewParams } from "./ViewParams";
import { AppState } from "./AppState";
import { LevelStatsMap, QueryView } from "./QueryView";
import { columnColors, subtotalRangeId, totalRangeId } from "./colorScales";
import {
  DataSourceConnection,
  getColumnHistogramMap,
  ColumnHistogramMap,
} from "reltab"; // eslint-disable-line

import * as oneref from "oneref"; // eslint-disable-line
import { mutableGet, addStateChangeListener } from "oneref";

import * as paging from "./paging";
import * as util from "./util";
import { shownParams, shownQuery, shownSchema, ViewState } from "./ViewState";
import { Timer, TimerUpdater } from "./Timer";
import _ from "lodash";
import {
  combineStats,
  CP_CAP,
  CP_MAX,
  crosstabOf,
  makeSpread,
  Spread,
  spreadOptions,
  spreadSchema,
  spreadSortKey,
} from "./colPivots";

// const remoteErrorDialog = require("electron").remote.getGlobal("errorDialog");
/**
 * Use ViewParams to construct a PagedDataView for use with
 * SlickGrid from reltab.TableRep
 */

const mkDataView = (
  viewParams: ViewParams,
  rowCount: number,
  offset: number,
  tableData: reltab.TableRep
): PagedDataView => {
  const getPath = (dataRow: DataRow, depth: number) => {
    let path: Array<string | null> = [];

    for (let i = 0; i < depth; i++) {
      let pathElem = rowMap["_tad_path" + i] as string | null;
      path.push(pathElem);
    }

    return path;
  };

  var nPivots = viewParams.vpivots.length;
  var rowData = [];
  var parentIdStack = [];

  for (var i = 0; i < tableData.rowData.length; i++) {
    // ?? shouldn't we just be constructing the rowMap once and re-use it for every row??
    var rowMap: DataRow = tableData.rowData[i] as DataRow;
    var depth: number = rowMap._tad_depth;
    var path = getPath(rowMap, depth);
    rowMap._tad_isOpen = viewParams.openPaths.isOpen(path);
    // console.log('mkDataView: row: ', i, ', depth: ', depth, ' path: ', path, ', isOpen: ', rowMap._tad_isOpen)
    rowMap._tad_isLeaf = depth > nPivots;
    rowMap._tad_id = i;
    parentIdStack[depth] = i;
    var parentId = depth > 0 ? parentIdStack[depth - 1] : null;
    rowMap._tad_parentId = parentId;
    rowData.push(rowMap);
  }

  // TODO, 18May20: Do we really need this?  Seems surprising that we'd get back
  // a schema that didn't have these columns already.
  const outSchema = tableData.schema;
  /*
    .extend("_tad_id", {
      type: "integer",
      displayName: "_tad_id",
    })
    .extend("_tad_parentId", {
      type: "integer",
      displayName: "_tad_parentId",
    })
    .extend("_tad_isOpen", {
      type: "integer",
      displayName: "_tad_isOpen",
    })
    .extend("_tad_isLeaf", {
      type: "integer",
      displayName: "_tad_isLeaf",
    });
  */
  const dataView = new PagedDataView(outSchema, rowCount, offset, rowData);
  return dataView;
};
/*
 * hacky opt for filter count: If empty filter, just retun baseRowCount
 */

const fastFilterRowCount = async (
  rt: DataSourceConnection,
  baseRowCount: number,
  filterExp: reltab.FilterExp,
  filterQuery: reltab.QueryExp,
  onViewRowCount?: (
    query: reltab.QueryExp,
    type: "filtered" | "unfiltered" | "view"
  ) => void,
  onViewRowCountResolved?: (
    query: reltab.QueryExp,
    rowCount: number,
    type: "filtered" | "unfiltered" | "view"
  ) => void
): Promise<number> => {
  if (filterExp.opArgs.length === 0) {
    // short circuit!
    return baseRowCount;
  }

  onViewRowCount?.(filterQuery, "filtered");
  const resolvedNumber = await rt.rowCount(filterQuery);
  onViewRowCountResolved?.(filterQuery, resolvedNumber, "filtered");
  return resolvedNumber;
};
/*
 * hacky opt for using filterRowCount as viewRowCount if not pivoted
 */

const fastViewRowCount = async (
  rt: DataSourceConnection,
  filterRowCount: number,
  vpivots: Array<string>,
  viewQuery: reltab.QueryExp,
  onViewRowCount?: (
    query: reltab.QueryExp,
    type: "filtered" | "unfiltered" | "view"
  ) => void,
  onViewRowCountResolved?: (
    query: reltab.QueryExp,
    rowCount: number,
    type: "filtered" | "unfiltered" | "view"
  ) => void
): Promise<number> => {
  if (vpivots.length === 0) {
    // short circuit!
    return filterRowCount;
  }

  onViewRowCount?.(viewQuery, "view");
  const resolvedNumber = await rt.rowCount(viewQuery);
  onViewRowCountResolved?.(viewQuery, resolvedNumber, "view");
  return resolvedNumber;
};
/**
 * Use the current ViewParams to construct a QueryExp to send to
 * reltab using aggtree.
 * Map the resulting TableRep from the query into a PagedDataView for
 * use with SlickGrid
 */

const requestQueryView = async (
  rt: DataSourceConnection,
  baseQuery: reltab.QueryExp,
  baseSchema: reltab.Schema,
  viewParams: ViewParams,
  showRecordCount: boolean,
  prevQueryView: QueryView | null | undefined,
  onViewRowCount?: (
    query: reltab.QueryExp,
    type: "filtered" | "unfiltered" | "view"
  ) => void,
  onViewRowCountResolved?: (
    query: reltab.QueryExp,
    rowCount: number,
    type: "filtered" | "unfiltered" | "view"
  ) => void
): Promise<QueryView> => {
  const schemaCols = baseSchema.columns;
  // (Of the totals, as its formula: phase 6.)
  const aggMap: aggtree.AggSpecMap = {};

  for (let cid of schemaCols) {
    aggMap[cid] = viewParams.getAggSpec(baseSchema, cid);
  }

  const filterQuery = baseQuery.filter(viewParams.filterExp);

  // A column pivot: a column for each key and value, before the tree
  // (doc/direct-plan.md, query layer §2).
  let pivotQuery = filterQuery;
  let pivotSchema = baseSchema;
  let pivotAggMap = aggMap;
  let sortKey = viewParams.sortKey;
  let spread: Spread | null = null;
  const ct = crosstabOf(viewParams, baseSchema);
  if (ct !== null) {
    const opts = viewParams.colPivotOptions;
    const pk = await aggtree.getPivotKeys(
      rt,
      filterQuery,
      baseSchema,
      ct.colPivot,
      opts.newestFirst,
      opts.allKeys ? CP_MAX : CP_CAP
    );
    // (A value coloured by another column needs that column for each key too.)
    const colorBy: { [v: string]: string } = {};
    for (const v of ct.values) {
      const by = columnColors(viewParams, baseSchema, v)?.by;
      if (by != null) {
        colorBy[v] = by;
      }
    }
    spread = makeSpread(ct.colPivot, ct.values, colorBy, pk.keys, pk.total, spreadOptions(viewParams));
    const columns = [...spread.columns, ...spread.sources];
    // (How the values show: the changes are worked out in the query, so they sort and colour.)
    const showAs: { [v: string]: aggtree.ShowAs } = {};
    for (const v of ct.values) {
      showAs[v] = viewParams.showAs(v);
    }
    const spreadOpts = { showAs, newestFirst: opts.newestFirst };
    pivotQuery = aggtree.spreadQuery(filterQuery, baseSchema, ct.colPivot, columns, { ...spreadOpts, aggMap });
    pivotSchema = spreadSchema(baseSchema, columns);
    pivotAggMap = aggtree.spreadAggMap(aggMap, columns, { ...spreadOpts, schema: baseSchema });
    sortKey = spreadSortKey(sortKey, spread.columns);
  } else {
    // (A sort by a column pivot's column waits, unused, for the columns to come back.)
    sortKey = sortKey.filter(([id]) => aggtree.sortIdValue(id) === null || baseSchema.columns.includes(id));
  }
  // Without row pivots, a column pivot has one row: the totals.
  const totalsOnly = spread !== null && viewParams.vpivots.length === 0;

  const ptree = await aggtree.vpivot(
    rt,
    pivotQuery,
    pivotSchema,
    viewParams.vpivots,
    viewParams.pivotLeafColumn,
    viewParams.showRoot || totalsOnly,
    sortKey,
    pivotAggMap,
    showRecordCount
  );
  const treeQuery = totalsOnly ? ptree.rootQuery! : await ptree.getSortedTreeQuery(viewParams.openPaths); // const t0 = performance.now()  // eslint-disable-line

  onViewRowCount?.(baseQuery, "unfiltered");
  const baseRowCount = await rt.rowCount(baseQuery);
  onViewRowCountResolved?.(baseQuery, baseRowCount, "unfiltered");
  const filterRowCount = await fastFilterRowCount(
    rt,
    baseRowCount,
    viewParams.filterExp,
    filterQuery,
    onViewRowCount,
    onViewRowCountResolved
  );
  const rowCount = totalsOnly
    ? 1
    : await fastViewRowCount(
        rt,
        filterRowCount,
        viewParams.vpivots,
        treeQuery,
        onViewRowCount,
        onViewRowCountResolved
      ); // const t1 = performance.now() // eslint-disable-line
  // console.log('gathering row counts took ', (t1 - t0) / 1000, ' sec')

  let histoMap: ColumnHistogramMap | null = null;
  if (
    viewParams.showColumnHistograms &&
    (prevQueryView == null ||
      prevQueryView.baseQuery !== baseQuery ||
      prevQueryView.histoMap == null)
  ) {
    const statsMap = await rt.getColumnStatsMap(baseQuery);
    histoMap = await getColumnHistogramMap(rt, baseQuery, baseSchema, statsMap);
  } else {
    if (prevQueryView != null) {
      histoMap = prevQueryView.histoMap;
    } else {
      histoMap = null;
    }
  }

  const { levelStats, levelStatsKey } = await requestLevelStats(
    ptree,
    filterQuery,
    baseQuery,
    baseSchema,
    viewParams,
    pivotAggMap, // (with the spread's columns', for the cache key)
    prevQueryView,
    spread
  );

  const ret = new QueryView({
    baseQuery,
    query: treeQuery,
    histoMap,
    baseRowCount,
    filterRowCount,
    rowCount,
    levelStats,
    levelStatsKey,
    spread,
  });
  return ret;
};

/**
 * The ranges of the shown coloured columns' values at the depths of the tree
 * on screen (colours by value: doc/direct-plan.md, query layer §4). The
 * depths already known for the same filter, pivot and aggregations (when
 * only the sort or the open rows changed) aren't queried again.
 */
const requestLevelStats = async (
  ptree: aggtree.VPivotTree,
  filterQuery: reltab.QueryExp,
  baseQuery: reltab.QueryExp,
  baseSchema: reltab.Schema,
  viewParams: ViewParams,
  aggMap: aggtree.AggSpecMap,
  prevQueryView: QueryView | null | undefined,
  spread: Spread | null
): Promise<{ levelStats: LevelStatsMap | null; levelStatsKey: string | null }> => {
  const specOf = (cid: string) => columnColors(viewParams, baseSchema, cid);
  // Each coloured column's ranges are of the values that colour it: its own,
  // or another column's. A target is a range's id and the columns it spans
  // (one, or several for a column pivot's value, combined):
  const spreadValues = spread !== null ? spread.values.filter((v) => specOf(v) !== null) : [];
  const targets: [string, string[]][] = viewParams.displayColumns
    .filter((cid) => specOf(cid) !== null && !spreadValues.includes(cid))
    .map((cid): [string, string[]] => [cid, [specOf(cid)!.by ?? cid]]);
  const combined = new Set<string>();
  // Under a column pivot, as each row level has a range of its own, so does
  // each kind of a value's columns: its keys (one range for them all), each
  // level of its subtotals, and its totals (the value itself):
  for (const v of spreadValues) {
    const by = specOf(v)!.by;
    const of = spread!.columns.filter((sc) => sc.value === v);
    const srcs = (ids: string[]) => (by === null ? ids : ids.flatMap((id) => (spread!.sourceOf[id] ? [spread!.sourceOf[id]] : [])));
    targets.push([v, srcs(of.filter((sc) => sc.kind === "key").map((sc) => sc.id))]);
    combined.add(v);
    for (const len of _.uniq(of.filter((sc) => sc.kind === "sub").map((sc) => sc.key.length))) {
      const id = subtotalRangeId(v, len);
      targets.push([id, srcs(of.filter((sc) => sc.kind === "sub" && sc.key.length === len).map((sc) => sc.id))]);
      combined.add(id);
    }
    if (of.some((sc) => sc.kind === "tot")) {
      targets.push([totalRangeId(v), [by ?? v]]);
    }
  }
  // The pivot column's labels take the colours of the pivoted columns they
  // show (and the leaf rows', of the leaf label column), on the same ranges
  // as those columns' cells. By their own values (a number pivot), every
  // level's labels take the leaf rows' range, which is of the keys:
  const nPivots = viewParams.vpivots.length;
  const labelCols = [...viewParams.vpivots, ...(viewParams.pivotLeafColumn ? [viewParams.pivotLeafColumn] : [])];
  let ownLabels = false;
  for (const cid of labelCols) {
    const spec = specOf(cid);
    if (spec !== null && !targets.some(([t]) => t === cid)) {
      targets.push([cid, [spec.by ?? cid]]);
      ownLabels = ownLabels || (spec.by === null && viewParams.vpivots.includes(cid));
    }
  }
  const colored = _.uniq(targets.flatMap(([, srcs]) => srcs));
  if (colored.length === 0) {
    return { levelStats: null, levelStatsKey: null };
  }
  // The top groups (or, unpivoted, the rows), and the children of open rows:
  let maxOpen = 0;
  for (const path of viewParams.openPaths.iter()) {
    maxOpen = Math.max(maxOpen, path.length);
  }
  const depths = _.range(1, Math.min(nPivots + 1, maxOpen + 1) + 1);
  // The histograms' bars are coloured as the leaf rows are, and so are labels by their own keys:
  if ((viewParams.showColumnHistograms || ownLabels) && !depths.includes(nPivots + 1)) {
    depths.push(nPivots + 1);
  }
  // Under a column pivot, the totals row's keys and subtotals are coloured, across the row:
  if (spread !== null) {
    depths.unshift(0);
  }
  const key = JSON.stringify([
    filterQuery.toJS(),
    viewParams.vpivots,
    targets,
    colored.map((cid) => [cid, aggMap[cid]]),
    spread?.columns.map((sc) => sc.sortId) ?? null,
  ]);
  const prev =
    prevQueryView != null &&
    prevQueryView.baseQuery === baseQuery &&
    prevQueryView.levelStatsKey === key
      ? prevQueryView.levelStats
      : null;
  const stats = await Promise.all(
    depths.map((depth) => prev?.[depth] ?? ptree.getLevelStats(depth, colored))
  );
  const levelStats: LevelStatsMap = {};
  depths.forEach((depth, i) => {
    if (prev?.[depth]) {
      levelStats[depth] = prev[depth];
      return;
    }
    const raw = stats[i];
    const at: typeof raw = {};
    for (const [t, srcs] of targets) {
      const ss = srcs.flatMap((s) => (raw[s] ? [raw[s]] : []));
      if (combined.has(t)) {
        at[t] = combineStats(ss);
      } else if (ss.length > 0) {
        at[t] = ss[0];
      }
    }
    levelStats[depth] = at;
  });
  return { levelStats, levelStatsKey: key };
};

const requestDataView = async (
  rt: DataSourceConnection,
  viewParams: ViewParams,
  queryView: QueryView,
  offset: number,
  limit: number,
  onViewQuery?: (
    query: reltab.QueryExp,
    offset?: number,
    limit?: number
  ) => void
): Promise<PagedDataView> => {
  onViewQuery?.(queryView.query, offset, limit);
  const tableData = await rt.evalQuery(queryView.query, offset, limit);
  const dataView = mkDataView(
    viewParams,
    queryView.rowCount,
    offset,
    tableData
  );
  return dataView;
};

const vsUpdate =
  (f: (vs: ViewState) => ViewState) =>
  (s: AppState): AppState =>
    s.update("viewState", (vs: ViewState | null) =>
      vs == null ? null : f(vs)
    ) as AppState;

/* for debugging: */
function getObjectDiff(obj1: any, obj2: any) {
  const diff = Object.keys(obj1).reduce((result, key) => {
    if (!obj2.hasOwnProperty(key)) {
      result.push(key);
    } else if (_.isEqual(obj1[key], obj2[key])) {
      const resultKeyIndex = result.indexOf(key);
      result.splice(resultKeyIndex, 1);
    }
    return result;
  }, Object.keys(obj2));

  return diff;
}

const noopSetLoadingCallback = (loading: boolean) => {};

/**
 * A PivotRequester listens for changes on the appState and viewport and
 * manages issuing of query requests
 */

/**
 * How long changes to the view must pause before a query is sent for them.
 * A change after a pause is queried at once; changes that follow it within
 * this time (bulk edits, quick clicks through the Pivot box's states) wait
 * until they settle, and are queried together.
 */
export const SETTLE_MS = 150;

/**
 * `dbc`, with its queries tagged `tag`: the work for one view's settings,
 * which can be interrupted together once a change makes it stale.
 */
const tagged = (dbc: DataSourceConnection, tag: string): DataSourceConnection => {
  const t = Object.create(dbc) as DataSourceConnection;
  t.evalQuery = (query, offset, limit, options) => dbc.evalQuery(query, offset, limit, { ...options, tag });
  t.rowCount = (query, options) => dbc.rowCount(query, { ...options, tag });
  return t;
};

export class PivotRequester {
  /*
   * The ViewParams of the latest change seen: the ones a query has been sent
   * (or is about to be sent) for. Results of queries for any other ViewParams
   * are stale, and dropped.
   */
  pendingViewParams: ViewParams | undefined | null;
  /** The base query (the table and its calculated columns) of the latest change seen. */
  pendingBaseQuery: reltab.QueryExp | null;
  /** The ViewParams of currentQueryView. */
  currentViewParams: ViewParams | undefined | null;
  currentQueryView: QueryView | undefined | null; // set when resolved
  /** A query waiting for changes to settle. */
  settleTimer: ReturnType<typeof setTimeout> | null;
  lastChangeTime: number;
  /** Counts data requests, so that only the latest one's rows are shown. */
  dataRequestSeq: number;
  /** The tag of the queries for pendingViewParams (see `tagged`), and a count for the next one's. */
  viewTag: string;
  viewSeq: number;

  pendingOffset: number;
  pendingLimit: number;
  errorCallback?: (e: Error) => void;
  setLoadingCallback: (loading: boolean) => void;

  constructor(
    stateRef: oneref.StateRef<AppState>,
    errorCallback?: (e: Error) => void,
    setLoadingCallback?: (loading: boolean) => void,
    public onViewQuery?: (
      query: reltab.QueryExp,
      offset?: number,
      limit?: number
    ) => void,
    public onViewRowCount?: (
      query: reltab.QueryExp,
      type: "filtered" | "unfiltered" | "view"
    ) => void,
    public onViewRowCountResolved?: (
      query: reltab.QueryExp,
      rowCount: number,
      type: "filtered" | "unfiltered" | "view"
    ) => void
  ) {
    this.currentQueryView = null;
    this.currentViewParams = null;
    this.pendingViewParams = null;
    this.pendingBaseQuery = null;
    this.settleTimer = null;
    this.lastChangeTime = 0;
    this.dataRequestSeq = 0;
    this.viewSeq = 0;
    this.viewTag = "view0";
    this.pendingOffset = 0;
    this.pendingLimit = 0;
    this.errorCallback = errorCallback;
    this.setLoadingCallback = setLoadingCallback || noopSetLoadingCallback;

    addStateChangeListener(stateRef, (_) => {
      this.onStateChange(stateRef);
    });

    // And invoke onStateChange initially to get things started:
    this.onStateChange(stateRef);
  }

  /** Whether results for these ViewParams are still wanted. */
  isCurrent(viewParams: ViewParams, baseQuery: reltab.QueryExp | null = this.pendingBaseQuery): boolean {
    return viewParams === this.pendingViewParams && baseQuery === this.pendingBaseQuery;
  }

  // issue a data request from a QueryView (for viewParams) and the
  // viewport's offset and limit:
  sendDataRequest(
    stateRef: oneref.StateRef<AppState>,
    queryView: QueryView,
    viewParams: ViewParams
  ): Promise<PagedDataView | null> {
    this.setLoadingCallback(true);
    const appState: AppState = mutableGet(stateRef);
    const viewState = appState.viewState;
    const [offset, limit] = paging.fetchParams(
      viewState.viewportTop,
      viewState.viewportBottom
    );
    this.pendingOffset = offset;
    this.pendingLimit = limit;
    const seq = ++this.dataRequestSeq;
    const dreq = requestDataView(
      tagged(viewState.dbc, this.viewTag),
      viewParams,
      queryView,
      offset,
      limit,
      this.onViewQuery
    );
    const stale = () => seq !== this.dataRequestSeq || !this.isCurrent(viewParams);
    return dreq.then((dataView) => {
      // A later request (for other view settings, or other rows) replaces
      // this one:
      if (stale()) {
        return null;
      }
      oneref.update(
        stateRef,
        vsUpdate(
          (vs: ViewState) =>
            vs
              .update("loadingTimer", (lt) => lt.stop())
              .set("dataView", dataView) as ViewState
        )
      );
      this.setLoadingCallback(false);
      return dataView;
    }, (err) => {
      // (Its settings changed, and their queries were interrupted.)
      if (stale()) {
        return null;
      }
      throw err;
    });
  }

  // issue the queries for the view's current settings:
  sendQueryRequest(stateRef: oneref.StateRef<AppState>) {
    const appState: AppState = mutableGet(stateRef);
    const viewState = appState.viewState;
    if (viewState === null) {
      return;
    }
    // What the grid shows: the view, with the formula bar's preview column.
    const viewParams = shownParams(viewState);
    const baseQuery = shownQuery(viewState);
    if (!this.isCurrent(viewParams, baseQuery)) {
      return;
    }
    // NOTE!  Very important to pass queryView (latest from appState) and not
    // this.currentQueryView, which may be stale.
    const qreq = requestQueryView(
      tagged(viewState.dbc, this.viewTag),
      baseQuery,
      shownSchema(viewState),
      viewParams,
      viewState.recordCount,
      viewState.queryView,
      this.onViewRowCount,
      this.onViewRowCountResolved
    );
    qreq
      .then((queryView) => {
        if (!this.isCurrent(viewParams, baseQuery)) {
          return null; // the view changed since; its own query follows
        }
        this.currentQueryView = queryView;
        this.currentViewParams = viewParams;
        oneref.update(
          stateRef,
          vsUpdate((vs: ViewState) => {
            /*
             * queryView.rowCount may have changed since last data request;
             * trim viewport to ensure its in range
             */
            const [viewportTop, viewportBottom] = paging.clampViewport(
              queryView.rowCount,
              vs.viewportTop,
              vs.viewportBottom
            );
            return vs
              .set("viewportTop", viewportTop)
              .set("viewportBottom", viewportBottom)
              .set("queryView", queryView) as ViewState;
          })
        );
        return this.sendDataRequest(stateRef, queryView, viewParams);
      })
      .catch((err) => {
        if (!this.isCurrent(viewParams, baseQuery)) {
          return; // an error for settings since changed
        }
        console.error(
          "PivotRequester: caught error updating view: ",
          err.message,
          err.stack
        );
        this.setLoadingCallback(false);
        oneref.update(
          stateRef,
          vsUpdate((vs: ViewState) =>
            vs.update("loadingTimer", (lt) => lt.stop())
          )
        );
        if (this.errorCallback) {
          this.errorCallback(err instanceof Error ? err : new Error(err));
        }
      });
    const ltUpdater = util.pathUpdater<AppState, Timer>(stateRef, [
      "viewState",
      "loadingTimer",
    ]);
    const nextAppState = appState.updateIn(
      ["viewState", "loadingTimer"],
      (lt) => (lt as Timer).run(200, ltUpdater as unknown as TimerUpdater)
    ) as AppState;
    oneref.update(stateRef, (_) => nextAppState);
  }

  onStateChange(stateRef: oneref.StateRef<AppState>) {
    const appState: AppState = mutableGet(stateRef);
    const viewState = appState.viewState;

    if (viewState === null) {
      return;
    }

    const viewParams = shownParams(viewState);
    const baseQuery = shownQuery(viewState);

    if (viewParams !== this.pendingViewParams || baseQuery !== this.pendingBaseQuery) {
      this.pendingViewParams = viewParams;
      this.pendingBaseQuery = baseQuery;
      // The queries for the settings before are stale: their results would
      // be dropped, so the database stops running them.
      const staleTag = this.viewTag;
      this.viewTag = "view" + ++this.viewSeq;
      viewState.dbc.interrupt?.(staleTag).catch((err) => console.warn("PivotRequester: interrupt failed: ", err));
      const now = Date.now();
      const settling = now - this.lastChangeTime < SETTLE_MS;
      this.lastChangeTime = now;
      if (this.settleTimer !== null) {
        clearTimeout(this.settleTimer);
        this.settleTimer = null;
      }
      if (settling) {
        this.settleTimer = setTimeout(() => {
          this.settleTimer = null;
          this.sendQueryRequest(stateRef);
        }, SETTLE_MS);
      } else {
        this.sendQueryRequest(stateRef);
      }
    } else if (
      this.currentQueryView != null &&
      this.currentViewParams === viewParams &&
      !paging.contains(
        this.pendingOffset,
        this.pendingLimit,
        viewState.viewportTop,
        viewState.viewportBottom
      )
    ) {
      // No change in view parameters, but the viewport is out of the range of
      // pendingOffset, pendingLimit:
      this.sendDataRequest(stateRef, this.currentQueryView, viewParams);
    }
  }
}
