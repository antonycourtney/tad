import { ViewParams } from "./ViewParams";
import type { ViewAgg } from "./components/ui/aggs";
import { ViewState, withViewParams } from "./ViewState";
import { calcBaseQuery, calcBaseSchema, checkCalcColumns } from "./calcColumns";
import { friendlyError } from "./formulaErrors";
import { AppState, ExportFormat, OpenError, ToastState } from "./AppState";
import { openErrorText, openTitle } from "./openErrors";
import * as reltab from "reltab";
import { Activity } from "./components/defs";
import { Path, PathTree } from "aggtree";
import * as aggtree from "aggtree";
import { StateRef, update, mutableGet, awaitableUpdate_ } from "oneref";
import log from "loglevel";
import {
  DataSourcePath,
  DataSourceId,
  resolvePath,
  DataSourceConnection,
  and,
  col,
  constVal,
  NumericColumnHistogramData,
  SubExp,
  FilterExp,
} from "reltab";
import * as util from "./util";
import { QueryView } from "./QueryView";
import { chipsToFilterExp, filterExpToChips, RangeChip } from "./filterChips";
import * as undoHistory from "./undo";
import { reorderShown, withRecordCountId } from "./columnEdits";
import type { ExportWhat } from "./viewExport";

export async function initAppState(
  rtc: reltab.ReltabConnection,
  stateRef: StateRef<AppState>
): Promise<void> {
  const st = await awaitableUpdate_(
    stateRef,
    (st: AppState): AppState =>
      st.set("rtc", rtc).set("initialized", true) as AppState
  );
  console.log("initAppState: st: ", st.toJS());
}

export async function setActivity(
  activity: Activity,
  stateRef: StateRef<AppState>
) {
  await awaitableUpdate_(
    stateRef,
    (st: AppState) => st.set("activity", activity) as AppState
  );
}

export async function startAppLoadingTimer(
  stateRef: StateRef<AppState>
): Promise<void> {
  // hard to precisely type the path-dependent type of pathUpdater, so use any
  const ltUpdater = util.pathUpdater(stateRef, ["appLoadingTimer"]) as any;
  update(
    stateRef,
    (st: AppState): AppState =>
      st.set(
        "appLoadingTimer",
        st.appLoadingTimer.run(200, ltUpdater)
      ) as AppState
  );
}

export async function stopAppLoadingTimer(
  stateRef: StateRef<AppState>
): Promise<void> {
  update(
    stateRef,
    (st: AppState): AppState =>
      st.set("appLoadingTimer", st.appLoadingTimer.stop()) as AppState
  );
}

/**
 * The columns a table first shows: all of them but the record count column,
 * Row count (Rec before 1.0), which people took for their data (#9). The
 * pivot column shows its counts, and it can be shown from the column list.
 */
const initialColumns = (schema: reltab.Schema, recordCount: boolean): string[] =>
  schema.columns.filter((c) => !(recordCount && c === aggtree.recordCountColumn));

// replace current view in AppState with a query on the specified
// dataSource
export const setQueryView = async (
  stateRef: StateRef<AppState>,
  dsc: DataSourceConnection,
  sqlQuery: string,
  showColumnHistograms: boolean
): Promise<void> => {
  const appState = mutableGet(stateRef);

  // console.log("replaceCurrentView: queryTableName: ", dsPath, queryTableName);

  const baseQuery = reltab.sqlQuery(sqlQuery);
  const { schema: baseSchema, recordCount } = await aggtree.getTableSchema(
    dsc,
    baseQuery,
    appState.showRecordCount
  );

  // start off with all columns displayed (but the row count: #9):
  const displayColumns = initialColumns(baseSchema, recordCount);

  const openPaths = new PathTree();
  const initialViewParams = new ViewParams({
    displayColumns,
    openPaths,
    showColumnHistograms,
  });

  const viewState = new ViewState({
    dbc: dsc,
    tableSchema: baseSchema,
    tableQuery: baseQuery,
    baseSchema,
    recordCount,
    baseQuery,
    viewParams: initialViewParams,
    initialViewParams,
  });

  // We explicitly set rather than merge() because merge
  // will attempt to deep convert JS objects to Immutables

  await awaitableUpdate_(
    stateRef,
    (st: AppState): AppState => st.set("viewState", viewState) as AppState
  );
};

export const replaceCurrentView = async (
  dsPath: DataSourcePath,
  stateRef: StateRef<AppState>,
  viewParams?: ViewParams
): Promise<void> => {
  console.log("*** replaceCurrentView: dsPath: ", dsPath);
  const appState = mutableGet(stateRef);

  const targetNode = await resolvePath(appState.rtc, dsPath);
  if (targetNode.isContainer) {
    await setActivity("DataSource", stateRef);
    return;
  }

  const dbc = await appState.rtc.connect(dsPath.sourceId);

  const { path } = dsPath;
  const baseTableName = path[path.length - 1];

  const windowTitle = baseTableName;

  const queryTableName = await dbc.getTableName(dsPath);

  // console.log("replaceCurrentView: queryTableName: ", dsPath, queryTableName);

  const baseQuery = reltab.tableQuery(queryTableName);
  const { schema: baseSchema, recordCount } = await aggtree.getTableSchema(
    dbc,
    baseQuery,
    appState.showRecordCount
  );

  // start off with all columns displayed (but the row count: #9):
  const displayColumns = initialColumns(baseSchema, recordCount);

  const openPaths = new PathTree();
  if (!viewParams) {
    viewParams = new ViewParams({
      displayColumns,
      openPaths,
    });
  } else {
    // A view saved before 1.0 calls the row count "Rec":
    viewParams = withRecordCountId(viewParams, baseSchema, recordCount);
  }
  // A saved view's calculated columns, checked again (see calcColumns.ts):
  let calcErrors: { [id: string]: string } = {};
  if (viewParams.calcColumns.length > 0) {
    const checked = await checkCalcColumns(dbc, baseQuery, viewParams.calcColumns, explainCalcError(baseSchema));
    calcErrors = checked.broken;
    viewParams = viewParams.set("calcColumns", checked.calcs) as ViewParams;
  }
  const initialViewParams = viewParams;

  const viewState = new ViewState({
    dbc,
    dsPath,
    tableSchema: baseSchema,
    tableQuery: baseQuery,
    baseSchema: calcBaseSchema(baseSchema, viewParams.calcColumns, calcErrors),
    baseQuery: calcBaseQuery(baseQuery, viewParams.calcColumns, calcErrors),
    recordCount,
    calcErrors,
    viewParams,
    initialViewParams,
  });

  // We explicitly set rather than merge() because merge
  // will attempt to deep convert JS objects to Immutables

  await awaitableUpdate_(
    stateRef,
    (st: AppState): AppState => st.set("viewState", viewState) as AppState
  );
  // Saved calculated columns that don't work now are left out of the grid,
  // and listed, to be fixed (their ƒx says why):
  const broken = Object.keys(calcErrors);
  if (broken.length > 0) {
    const names = broken.join(", ");
    showToast(
      broken.length === 1
        ? `The calculated column ${names} doesn’t work. Its ƒx in the column list says why.`
        : `${broken.length} calculated columns don’t work: ${names}. Their ƒx in the column list says why.`,
      stateRef
    );
  }
};

/** Show why a table didn't open (#265), or with null, stop showing it. */
export const setOpenError = (openError: OpenError | null, stateRef: StateRef<AppState>): void => {
  update(stateRef, (s) => s.set("openError", openError) as AppState);
};

const reportOpenError = (path: DataSourcePath, err: unknown, stateRef: StateRef<AppState>): void => {
  console.error("Couldn't open ", path, err);
  const id = path.path.length > 0 ? path.path[path.path.length - 1] : path.sourceId.resourceId;
  setOpenError({ title: openTitle(String(id)), message: openErrorText(err) }, stateRef);
};

/**
 * Open a table, as openDataSourcePath does, but if it doesn't open, say why
 * in the window (#265).
 */
export const openTable = async (
  path: DataSourcePath,
  stateRef: StateRef<AppState>,
  viewParams?: ViewParams
): Promise<void> => {
  try {
    await openDataSourcePath(path, stateRef, viewParams);
  } catch (err) {
    reportOpenError(path, err, stateRef);
  }
};

/** Replace the view with a table's, after the unsaved-changes question. */
export const replaceView = async (path: DataSourcePath, stateRef: StateRef<AppState>): Promise<void> => {
  try {
    await startAppLoadingTimer(stateRef);
    await replaceCurrentView(path, stateRef);
  } catch (err) {
    reportOpenError(path, err, stateRef);
  } finally {
    stopAppLoadingTimer(stateRef);
  }
};

/**
 * Read the table again, keeping the view (#212). A file that changed since
 * it was opened is imported again (reltab-fs checks its modification time);
 * a Parquet file is read each time anyway. The view's unsaved changes and
 * undo history stay.
 */
export const reloadView = async (stateRef: StateRef<AppState>): Promise<void> => {
  const vs = mutableGet(stateRef).viewState;
  if (vs == null || vs.dsPath == null) {
    return;
  }
  const { dsPath, viewParams, initialViewParams, undoHistory, colSel } = vs;
  try {
    await startAppLoadingTimer(stateRef);
    await replaceCurrentView(dsPath, stateRef, viewParams);
    await awaitableUpdate_(stateRef, (st: AppState) =>
      st.viewState?.dsPath === dsPath
        ? (st.set(
            "viewState",
            st.viewState.set("initialViewParams", initialViewParams).set("undoHistory", undoHistory).set("colSel", colSel)
          ) as AppState)
        : st
    );
  } catch (err) {
    reportOpenError(dsPath, err, stateRef);
  } finally {
    stopAppLoadingTimer(stateRef);
  }
};

export const openDataSourcePath = async (
  path: DataSourcePath,
  stateRef: StateRef<AppState>,
  viewParams?: ViewParams
): Promise<void> => {
  const appState = mutableGet(stateRef);

  const modifiedViewParams =
    appState.viewState?.viewParams !== appState.viewState?.initialViewParams;

  if (modifiedViewParams) {
    setViewConfirmDialogOpen(true, path, stateRef);
  } else {
    try {
      await startAppLoadingTimer(stateRef);
      await replaceCurrentView(path, stateRef, viewParams);
    } finally {
      stopAppLoadingTimer(stateRef);
    }
  }
};

// helper to hoist a ViewParams => ViewParams fn to an AppState => AppState
// Always resets the viewport.
// The change is recorded in the view's undo history, and it dismisses the
// toast (an action that shows one does so after its change).
export const vpUpdate =
  (f: (vp: ViewParams) => ViewParams, options: undoHistory.ChangeOptions = {}) =>
  (s: AppState): AppState => {
    const vs = s.viewState;
    if (vs == null) {
      return s;
    }
    const prev = vs.viewParams;
    const next = f(prev);
    if (next === prev) {
      return s;
    }
    const history = undoHistory.recordChange(vs.undoHistory, prev, next, options);
    return s
      .set("viewState", withViewParams(vs, next).set("undoHistory", history) as ViewState)
      .set("toast", null) as AppState;
  };

// Like vpUpdate, for changes that aren't settings and so aren't undone, such as
// expanding pivot rows:
const vpNavUpdate =
  (f: (vp: ViewParams) => ViewParams) =>
  (s: AppState): AppState =>
    s.viewState == null
      ? s
      : (s.set("viewState", withViewParams(s.viewState, f(s.viewState.viewParams))) as AppState);

const applyUndo =
  (step: typeof undoHistory.undo) =>
  (s: AppState): AppState => {
    const vs = s.viewState;
    if (vs == null) {
      return s;
    }
    const r = step(vs.undoHistory, vs.viewParams);
    if (r == null) {
      return s;
    }
    return s
      .set(
        "viewState",
        withViewParams(vs, r.viewParams).set("undoHistory", r.history) as ViewState
      )
      .set("toast", null) as AppState;
  };

/** Undo the last change to the view's settings. */
export const undoView = (stateRef: StateRef<AppState>): void => {
  const before = mutableGet(stateRef).viewState?.viewParams.calcColumns;
  update(stateRef, applyUndo(undoHistory.undo));
  if (mutableGet(stateRef).viewState?.viewParams.calcColumns !== before) {
    recheckCalcColumns(stateRef);
  }
};

/** A calculated column's error, in the formula bar's words. */
const explainCalcError =
  (tableSchema: reltab.Schema) =>
  (error: string, sql: string, calcsBefore: string[]): string =>
    friendlyError(error, sql, tableSchema.columns.concat(calcsBefore), reltab.DUCKDB_ALLOWED_FUNCTIONS).msg;

/**
 * Check the view's calculated columns again (after they change), and mark
 * the ones that don't work, if that's changed.
 */
export const recheckCalcColumns = async (stateRef: StateRef<AppState>): Promise<void> => {
  const vs = mutableGet(stateRef).viewState;
  if (vs == null || vs.tableQuery == null || vs.viewParams.calcColumns.length === 0) {
    return;
  }
  const vp = vs.viewParams;
  let broken: { [id: string]: string };
  try {
    broken = (await checkCalcColumns(vs.dbc, vs.tableQuery, vp.calcColumns, explainCalcError(vs.tableSchema))).broken;
  } catch (e) {
    console.error("recheckCalcColumns: ", e);
    return;
  }
  update(stateRef, (s) => {
    const v = s.viewState;
    if (v == null || v.viewParams !== vp) {
      return s; // changed since; its own check follows
    }
    const ids = new Set(vp.calcColumns.map((c) => c.id));
    const errors = Object.fromEntries(Object.entries(v.calcErrors).filter(([id]) => !ids.has(id)));
    Object.assign(errors, broken);
    const old = Object.entries(v.calcErrors).filter(([id]) => ids.has(id));
    const same = old.length === Object.keys(broken).length && old.every(([id, why]) => broken[id] === why);
    return same ? s : (s.set("viewState", withViewParams(v, vp, errors)) as AppState);
  });
};

/** Redo the last change undone. */
export const redoView = (stateRef: StateRef<AppState>): void => {
  const before = mutableGet(stateRef).viewState?.viewParams.calcColumns;
  update(stateRef, applyUndo(undoHistory.redo));
  if (mutableGet(stateRef).viewState?.viewParams.calcColumns !== before) {
    recheckCalcColumns(stateRef);
  }
};

/** Whether keys typed now go to a text field (whose undo is its own). */
export const isTextEntry = (el: Element | null): boolean => {
  if (el == null) {
    return false;
  }
  if ((el as HTMLElement).isContentEditable) {
    return true;
  }
  if (el.tagName === "TEXTAREA") {
    return true;
  }
  if (el.tagName === "INPUT") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(type);
  }
  return false;
};

// When ⌘Z was last handled from the keyboard. In Electron the Edit menu's
// Undo has the same shortcut; this keeps one key press from undoing twice if
// both see it.
let lastKeyEditCommand = 0;

/**
 * ⌘Z or ⇧⌘Z pressed outside a text field: undo or redo a view change.
 * Returns whether it was handled.
 */
export const handleUndoKey = (
  e: KeyboardEvent,
  stateRef: StateRef<AppState>
): boolean => {
  if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey) {
    return false;
  }
  const key = e.key.toLowerCase();
  const isUndo = key === "z" && !e.shiftKey;
  const isRedo = (key === "z" && e.shiftKey) || (key === "y" && e.ctrlKey && !e.metaKey);
  if (!(isUndo || isRedo) || isTextEntry(document.activeElement)) {
    return false;
  }
  e.preventDefault();
  lastKeyEditCommand = Date.now();
  if (isUndo) {
    undoView(stateRef);
  } else {
    redoView(stateRef);
  }
  return true;
};

/**
 * The Edit menu's Undo or Redo: in a text field, the field's own; otherwise
 * the view's.
 */
export const editCommand = (
  command: "undo" | "redo",
  stateRef: StateRef<AppState>
): void => {
  if (Date.now() - lastKeyEditCommand < 250) {
    return; // the key press already did it
  }
  if (isTextEntry(document.activeElement)) {
    document.execCommand(command);
  } else if (command === "undo") {
    undoView(stateRef);
  } else {
    redoView(stateRef);
  }
};

let nextToastId = 1;

/**
 * Show a toast. By default its button undoes the last change; pass
 * actionLabel and onAction for another action.
 */
export const showToast = (
  text: string,
  stateRef: StateRef<AppState>,
  options: Omit<ToastState, "id" | "text"> = {}
): void => {
  const toast: ToastState = { id: nextToastId++, text, ...options };
  update(stateRef, (s) => s.set("toast", toast) as AppState);
};

/** Dismiss the toast (only if it's still the one with this id, if given). */
export const dismissToast = (stateRef: StateRef<AppState>, id?: number): void => {
  update(stateRef, (s) =>
    s.toast != null && (id == null || s.toast.id === id)
      ? (s.set("toast", null) as AppState)
      : s
  );
};

export const toggleShown = (
  cid: string,
  stateRef: StateRef<AppState>
): void => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.toggleShown(cid))
  );
};
export const toggleAllShown = (stateRef: StateRef<AppState>): void => {
  update(stateRef, (s) => {
    const schema = s.viewState.baseSchema;
    const viewParams = s.viewState.viewParams;
    const allShown = schema.columns.length === viewParams.displayColumns.length;
    const nextDisplayColumns = allShown ? [] : schema.columns;
    return vpUpdate(
      (viewParams) =>
        viewParams.set("displayColumns", nextDisplayColumns) as ViewParams
    )(s);
  });
};
export const togglePivot = (
  cid: string,
  stateRef: StateRef<AppState>
): void => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.togglePivot(cid))
  );
};
export const toggleSort = (cid: string, stateRef: StateRef<AppState>): void => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.toggleSort(cid))
  );
};
export const setSortDir = (
  cid: string,
  asc: boolean,
  stateRef: StateRef<AppState>
): void => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.setSortDir(cid, asc))
  );
};
export const setPivots = (cids: string[], stateRef: StateRef<AppState>): void => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.setVPivots(cids))
  );
};

export const setPivotLeafColumn = (
  cid: string | null,
  stateRef: StateRef<AppState>
): void => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.set("pivotLeafColumn", cid) as ViewParams)
  );
};

export const setShowRoot = (show: boolean, stateRef: StateRef<AppState>): void => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.set("showRoot", show) as ViewParams)
  );
};

export const toggleShowRoot = (stateRef: StateRef<AppState>): void => {
  update(
    stateRef,
    vpUpdate(
      (viewParams) =>
        viewParams.set("showRoot", !viewParams.showRoot) as ViewParams
    )
  );
};
export const setShowColumnHistograms = (
  stateRef: StateRef<AppState>,
  showColumnHistograms: boolean
): void => {
  update(
    stateRef,
    vpUpdate(
      (viewParams) =>
        viewParams.set(
          "showColumnHistograms",
          showColumnHistograms
        ) as ViewParams
    )
  );
};
export const toggleShowColumnHistograms = (
  stateRef: StateRef<AppState>
): void => {
  update(
    stateRef,
    vpUpdate(
      (viewParams) =>
        viewParams.set(
          "showColumnHistograms",
          !viewParams.showColumnHistograms
        ) as ViewParams
    )
  );
};

/*
 * single column version of setting sort key
 * (until we implement compound sort keys)
 */
export const setSortKey = (
  sortKey: Array<[string, boolean]>,
  stateRef: StateRef<AppState>
) => {
  update(stateRef, (st: AppState): AppState => {
    const nextSt = vpUpdate(
      (viewParams) => viewParams.set("sortKey", sortKey) as ViewParams
    )(st);
    return nextSt;
  });
};

/**
 * The shown columns in a new order (e.g. dragged in the grid). In the new UI
 * the column list's order (columnOrder) follows: they take the places of the
 * shown columns in it, and hidden columns stay where they are.
 */
export const setColumnOrder = (
  displayColumns: Array<string>,
  stateRef: StateRef<AppState>
) => {
  update(stateRef, (s) =>
    vpUpdate((viewParams) => reorderShown(viewParams, s.viewState.baseSchema.columns, displayColumns))(s)
  );
};

export const openPath = (path: Path, stateRef: StateRef<AppState>) => {
  log.info("openPath: opening path: ", path);
  update(
    stateRef,
    vpNavUpdate((viewParams) => viewParams.openPath(path))
  );
};

export const closePath = (path: Path, stateRef: StateRef<AppState>) => {
  update(
    stateRef,
    vpNavUpdate((viewParams) => viewParams.closePath(path))
  );
};

export const setAggFn = (
  cid: string,
  aggFn: ViewAgg,
  stateRef: StateRef<AppState>
) => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.setAggFn(cid, aggFn))
  );
};

export const updateViewport = (
  top: number,
  bottom: number,
  stateRef: StateRef<AppState>
) => {
  update(
    stateRef,
    (st) =>
      st.update(
        "viewState",
        (vs) =>
          vs!.set("viewportTop", top).set("viewportBottom", bottom) as ViewState
      ) as AppState
  );
};

export const setDefaultFormatOptions = (
  colType: string,
  opts: any,
  stateRef: StateRef<AppState>
) => {
  update(
    stateRef,
    vpUpdate(
      (viewParams) =>
        viewParams.setIn(["defaultFormats", colType], opts) as ViewParams,
      // e.g. the decimals stepper's clicks:
      { mergeKey: "format-default:" + colType }
    )
  );
};

export const setColumnFormatOptions = (
  cid: string,
  opts: any,
  stateRef: StateRef<AppState>
) => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.setColumnFormat(cid, opts), {
      mergeKey: "format:" + cid,
    })
  );
};

export const clearColumnFormat = (cid: string, stateRef: StateRef<AppState>) => {
  update(
    stateRef,
    vpUpdate((viewParams) => viewParams.clearColumnFormat(cid))
  );
};

export const setShowHiddenCols = (
  show: boolean,
  stateRef: StateRef<AppState>
) => {
  update(
    stateRef,
    vpUpdate(
      (viewParams) => viewParams.set("showHiddenCols", show) as ViewParams
    )
  );
};

export const setExportBeginDialogOpen = (
  openState: boolean,
  stateRef: StateRef<AppState>
) => {
  update(stateRef, (s) => s.set("exportBeginDialogOpen", openState));
};

export const setExportProgressDialogOpen = (
  openState: boolean,
  exportPathBaseName: string,
  stateRef: StateRef<AppState>
) => {
  console.log("exportProgressDialogOpen: ", exportPathBaseName);
  update(
    stateRef,
    (s) =>
      s
        .set("exportProgressDialogOpen", openState)
        .set("exportPathBaseName", exportPathBaseName) as AppState
  );
};
export const setExportFormat = (
  exportFormat: ExportFormat,
  stateRef: StateRef<AppState>
) => {
  update(stateRef, (s) => s.set("exportFormat", exportFormat));
};

export const setExportWhat = (exportWhat: ExportWhat, stateRef: StateRef<AppState>) => {
  update(stateRef, (s) => s.set("exportWhat", exportWhat));
};

export const setExportPath = (
  exportPath: string,
  stateRef: StateRef<AppState>
) => {
  update(stateRef, (s) => s.set("exportPath", exportPath));
};

export const setOpenLocationDialogOpen = (openState: boolean, stateRef: StateRef<AppState>): void => {
  update(stateRef, (s) => s.set("openLocationDialogOpen", openState) as AppState);
};

export const setViewConfirmDialogOpen = (
  openState: boolean,
  path: DataSourcePath | null,
  stateRef: StateRef<AppState>
) => {
  update(
    stateRef,
    (s) =>
      s
        .set("viewConfirmDialogOpen", openState)
        .set("viewConfirmSourcePath", path) as AppState
  );
};

export const setExportProgress = (
  percentComplete: number,
  stateRef: StateRef<AppState>
) => {
  update(stateRef, (s) => s.set("exportPercent", percentComplete) as AppState);
};

export const setFilter = (
  fe: reltab.FilterExp,
  stateRef: StateRef<AppState>
) => {
  update(
    stateRef,
    // Quick edits to the filter (e.g. typing) are undone together:
    vpUpdate((viewParams) => viewParams.set("filterExp", fe) as ViewParams, {
      mergeKey: "filter",
    })
  );
};

export const setHistogramBrushFilter = (
  colId: string,
  range: [number, number] | null,
  stateRef: StateRef<AppState>
) => {
  let baseFE: FilterExp;
  if (range !== null) {
    // Set the column's range chip in the filter bar (adding one if needed):
    const viewState = mutableGet(stateRef).viewState;
    const { match, chips } = filterExpToChips(
      viewState.viewParams.filterExp,
      viewState.baseSchema
    );
    // An integer column's whole numbers in the brushed range:
    const isInt = viewState.baseSchema.columnType(colId).kind === "integer";
    const brushed: RangeChip = {
      kind: "range",
      column: colId,
      op: "between",
      min: isInt ? Math.ceil(range[0]) : range[0],
      max: isInt ? Math.floor(range[1]) : range[1],
      keepNull: false,
    };
    const i = chips.findIndex((c) => c.kind === "range" && c.column === colId);
    const nextChips = i >= 0 ? chips.map((c, j) => (j === i ? brushed : c)) : [...chips, brushed];
    setFilter(chipsToFilterExp({ match, chips: nextChips }), stateRef);
    return;
  }
  if (range !== null) {
    const appState = mutableGet(stateRef);
    const prevFE = appState.viewState.viewParams.filterExp;
    // ensure that prevFE is either null or a top-level "AND" operator:
    if (prevFE != null) {
      if (prevFE.op !== "AND") {
        log.info(
          "setHistogramBrushFilter: unexpected structure for current filter expression, ignoring brush filter"
        );
        return;
      }
      // drop any previous mentions of colId from the filter expression:
      const cleanOpArgs = prevFE.opArgs.filter((subExp: SubExp) => {
        if (subExp.expType === "BinRelExp") {
          const lhs = subExp.lhs;
          if (lhs.expType === "ColRef" && lhs.colName === colId) {
            return false;
          }
        }
        return true;
      });
      baseFE = new FilterExp("AND", cleanOpArgs);
    } else {
      baseFE = and();
    }
    const nextFE = baseFE
      .ge(col(colId), constVal(range[0]))
      .le(col(colId), constVal(range[1]));
    update(
      stateRef,
      vpUpdate(
        (viewParams) => viewParams.set("filterExp", nextFE) as ViewParams
      )
    );
  }
};

export const setHistogramBrushRange = (
  colId: string,
  range: [number, number] | null,
  stateRef: StateRef<AppState>
) => {
  if (range !== null) {
    update(
      stateRef,
      (st: AppState): AppState =>
        st.updateIn(["viewState", "queryView"], (qvu: unknown) => {
          const oldQueryView = qvu as QueryView;
          const oldHistData = oldQueryView.histoMap[colId];
          const newHistData: NumericColumnHistogramData = {
            ...oldHistData,
            brushMinVal: range[0],
            brushMaxVal: range[1],
          };
          const newHistoMap = {
            ...oldQueryView.histoMap,
            [colId]: newHistData,
          };
          const newQueryView = oldQueryView.set("histoMap", newHistoMap);
          return newQueryView;
        }) as AppState
    );
  }
};

/*
 * TODO: dead code?
export const ensureDistinctColVals = (colId: string, stateRef: StateRef<AppState>) => {
  update(stateRef, appState => {
    const updSet = appState.requestedColumnVals.add(colId);
    return appState.set("requestedColumnVals", updSet);
  });
};
*/
