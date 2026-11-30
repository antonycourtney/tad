import * as Immutable from "immutable";
import { ViewParams } from "./ViewParams";
import { QueryView } from "./QueryView";
import { PagedDataView } from "./PagedDataView";
import { Timer } from "./Timer";
import * as reltab from "reltab";
import { DataSourcePath } from "reltab";
import { emptyHistory, UndoHistory } from "./undo";
import { ColumnSelection, noSelection, pruneSelection } from "./columnSelection";
import { calcBaseQuery, calcBaseSchema, FX_ID, orderCalcs } from "./calcColumns";
import { addCalcColumn, deleteColumns, setCalcSql } from "./columnEdits";
import { FormatOptions } from "./FormatOptions";
import { recordCountColumn } from "aggtree";

/**
 * The formula bar (FormulaBar.tsx), while it's open: what it was opened
 * with, and the draft that checks, which the grid shows as a preview column
 * (FX_ID for a new column, or the column being edited), outside the view's
 * settings and their undo.
 */
export interface FxState {
  /** A new one each time the bar opens (or opens again with other values). */
  seq: number;
  mode: "new" | "edit";
  /** The column being edited. */
  cid: string | null;
  name: string;
  sql: string;
  /** Where a new column goes: after this column, or at the end. */
  after: string | null;
  /** A template's display format for the new column. */
  format: FormatOptions | null;
  /** Where the caret starts (by default, the end). */
  caret?: number;
  /** A partial template's: name the column from its expression until a name's typed. */
  autoName?: boolean;
  /** Show the suggestions at once (a partial template's). */
  acForce?: boolean;
  /** Start in the name field (the + button's). */
  focusName?: boolean;
  /** The draft that checks: its SQL and type, and the name the preview shows. */
  preview: { sql: string; type: string; label: string } | null;
}

/** The formula bar's preview: the view as the grid shows and queries it, with the draft. */
export interface FxPreview {
  id: string;
  params: ViewParams;
  query: reltab.QueryExp;
  schema: reltab.Schema;
  /** What it was made from, to make it again only when that changes. */
  src: readonly unknown[];
}

/**
 * Immutable representation of all state associated
 * with a single view.
 *
 * Consists of user-editable ViewParams plus any associated
 * query / network / render state
 */
export interface ViewStateProps {
  dbc: reltab.DataSourceConnection | null;
  dsPath: DataSourcePath | null;
  /** The table's query and schema (with the row count), before calculated columns. */
  tableQuery: reltab.QueryExp | null;
  tableSchema: reltab.Schema | null;
  /**
   * The table's, with the view's working calculated columns (see
   * calcColumns.ts): what everything else queries. Always in step with
   * viewParams.calcColumns (see withViewParams).
   */
  baseQuery: reltab.QueryExp | null;
  baseSchema: reltab.Schema | null; // always in sync with baseQuery
  /**
   * Whether the schema has the record count column, Row count, that aggtree adds
   * (not when the table has a column of its own by that name).
   */
  recordCount: boolean;
  /**
   * The calculated columns that don't work, and why. (Entries for deleted
   * columns stay, for undo; a column added again clears its own.)
   */
  calcErrors: { readonly [id: string]: string };
  fx: FxState | null;
  fxPreview: FxPreview | null;

  viewParams: ViewParams;
  initialViewParams: ViewParams; // for dirty detection
  loadingTimer: Timer;
  viewportTop: number;
  viewportBottom: number;
  queryView: QueryView | undefined | null;
  dataView: PagedDataView | undefined | null;

  delayedCalcMode: boolean; // If true, don't recalc from view params until user hits "apply"

  /** Changes to viewParams that ⌘Z can undo (see undo.ts). */
  undoHistory: UndoHistory;

  /** The selected columns and the open settings card (see columnSelection.ts). */
  colSel: ColumnSelection;
}

const defaultViewStateProps: ViewStateProps = {
  dbc: null,
  dsPath: null,
  tableQuery: null,
  tableSchema: null,
  baseQuery: null,
  baseSchema: null,
  recordCount: false,
  calcErrors: {},
  fx: null,
  fxPreview: null,
  viewParams: new ViewParams(),
  initialViewParams: new ViewParams(),
  loadingTimer: new Timer(),
  viewportTop: 0,
  viewportBottom: 0,
  queryView: null,
  dataView: null,
  delayedCalcMode: true,
  undoHistory: emptyHistory,
  colSel: noSelection,
};

export class ViewState
  extends Immutable.Record(defaultViewStateProps)
  implements ViewStateProps
{
  public readonly dbc!: reltab.DataSourceConnection;
  public readonly dsPath!: DataSourcePath;
  public readonly tableQuery!: reltab.QueryExp;
  public readonly tableSchema!: reltab.Schema;
  public readonly calcErrors!: { readonly [id: string]: string };
  public readonly fx!: FxState | null;
  public readonly fxPreview!: FxPreview | null;
  public readonly baseQuery!: reltab.QueryExp;
  public readonly baseSchema!: reltab.Schema; // always in sync with baseQuery
  public readonly recordCount!: boolean;
  public readonly viewParams!: ViewParams;
  public readonly initialViewParams!: ViewParams;
  public readonly loadingTimer!: Timer;
  public readonly viewportTop!: number;
  public readonly viewportBottom!: number;
  public readonly queryView!: QueryView | undefined | null;
  public readonly dataView!: PagedDataView | undefined | null;
  public readonly delayedCalcMode!: boolean;
  public readonly undoHistory!: UndoHistory;
  public readonly colSel!: ColumnSelection;
}

/**
 * The view state with new view params, and the base query and schema made
 * again if its calculated columns changed. `calcErrors`, if given, replaces
 * the broken columns' reasons (otherwise those of columns still there stay).
 */
export const withViewParams = (
  vs: ViewState,
  vp: ViewParams,
  calcErrors?: { readonly [id: string]: string }
): ViewState => {
  if (vp.calcColumns === vs.viewParams.calcColumns && calcErrors === undefined) {
    return withFxPreview(vs.set("viewParams", vp) as ViewState);
  }
  const errors = calcErrors ?? vs.calcErrors;
  if (vs.tableQuery == null || vs.tableSchema == null) {
    return vs.set("viewParams", vp).set("calcErrors", errors) as ViewState;
  }
  const baseSchema = calcBaseSchema(vs.tableSchema, vp.calcColumns, errors);
  return withFxPreview(
    vs
      .set("viewParams", vp)
      .set("calcErrors", errors)
      .set("baseQuery", calcBaseQuery(vs.tableQuery, vp.calcColumns, errors))
      .set("baseSchema", baseSchema)
      // (A deleted column isn't selected any more.)
      .set("colSel", pruneSelection(vs.colSel, baseSchema.columns)) as ViewState
  );
};

/** The view state with the formula bar (or none), and its preview made again. */
export const withFx = (vs: ViewState, fx: FxState | null): ViewState =>
  withFxPreview(vs.set("fx", fx) as ViewState);

const omitKey = <T>(o: { readonly [k: string]: T }, k: string) =>
  Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));

/** The formula bar's preview, from its draft and the view's settings. */
const withFxPreview = (vs: ViewState): ViewState => {
  const fx = vs.fx;
  const p = fx?.preview;
  if (fx == null || p == null || vs.tableQuery == null || vs.tableSchema == null) {
    return vs.fxPreview === null ? vs : (vs.set("fxPreview", null) as ViewState);
  }
  const src = [vs.viewParams, vs.calcErrors, fx.mode, fx.cid, fx.after, fx.format, p.sql, p.type];
  const prev = vs.fxPreview;
  const same = prev !== null && prev.src.length === src.length && prev.src.every((x, i) => x === src[i]);
  let id: string;
  let params: ViewParams;
  let errors = vs.calcErrors;
  if (fx.mode === "new") {
    id = FX_ID;
    params = same
      ? prev!.params
      : addCalcColumn(cleanParams(vs), vs.baseSchema.columns, { id: FX_ID, sql: p.sql, type: p.type }, fx.after, fx.format);
  } else {
    id = fx.cid!;
    errors = omitKey(errors, id);
    if (same) {
      params = prev!.params;
    } else {
      params = setCalcSql(vs.viewParams, id, p.sql, p.type);
      params = params.set("calcColumns", orderCalcs(params.calcColumns)) as ViewParams;
      params = withoutBroken(params, errors);
    }
  }
  const query = same ? prev!.query : calcBaseQuery(vs.tableQuery, params.calcColumns, errors);
  let schema = calcBaseSchema(vs.tableSchema, params.calcColumns, errors);
  if (fx.mode === "new" && schema.columnMetadata[FX_ID] !== undefined) {
    const meta = { ...schema.columnMetadata, [FX_ID]: { ...schema.columnMetadata[FX_ID], displayName: p.label } };
    schema = new reltab.Schema(schema.dialect, schema.columns, meta);
  }
  if (same && prev!.schema.displayName(id) === schema.displayName(id)) {
    return vs;
  }
  return vs.set("fxPreview", { id, params, query, schema, src }) as ViewState;
};

/** The view's settings without the calculated columns that don't work (or anything about them). */
const withoutBroken = (vp: ViewParams, errors: { readonly [id: string]: string }): ViewParams => {
  const ids = vp.calcColumns.filter((c) => c.id in errors).map((c) => c.id);
  return ids.length === 0 ? vp : deleteColumns(vp, ids);
};

const cleanCache = new WeakMap<ViewParams, { errors: object; params: ViewParams }>();

/**
 * The view's settings as they're queried: without the calculated columns
 * that don't work (which stay in the view, to be fixed).
 */
export const cleanParams = (vs: ViewState): ViewParams => {
  const vp = vs.viewParams;
  if (!vp.calcColumns.some((c) => c.id in vs.calcErrors)) {
    return vp;
  }
  const hit = cleanCache.get(vp);
  if (hit !== undefined && hit.errors === vs.calcErrors) {
    return hit.params;
  }
  const params = withoutBroken(vp, vs.calcErrors);
  cleanCache.set(vp, { errors: vs.calcErrors, params });
  return params;
};

const listCache = new WeakMap<ViewState, ViewState>();

/**
 * The view for the column list: its schema has the calculated columns that
 * don't work too (with the types they were saved with), so they're listed,
 * to be fixed or deleted.
 */
export const listedView = (vs: ViewState): ViewState => {
  const schema = vs.baseSchema;
  const broken = vs.viewParams.calcColumns.filter((c) => c.id in vs.calcErrors && !schema.columns.includes(c.id));
  if (broken.length === 0) {
    return vs;
  }
  const hit = listCache.get(vs);
  if (hit !== undefined) {
    return hit;
  }
  const meta = { ...schema.columnMetadata };
  for (const c of broken) {
    reltab.ensureDialectColumnType(schema.dialect, c.type);
    meta[c.id] = { displayName: c.id, columnType: c.type };
  }
  const listed = vs.set(
    "baseSchema",
    new reltab.Schema(schema.dialect, schema.columns.concat(broken.map((c) => c.id)), meta)
  ) as ViewState;
  listCache.set(vs, listed);
  return listed;
};

/** The view's settings as the grid shows and queries them: with the formula bar's preview. */
export const shownParams = (vs: ViewState): ViewParams => vs.fxPreview?.params ?? cleanParams(vs);
export const shownQuery = (vs: ViewState): reltab.QueryExp => vs.fxPreview?.query ?? vs.baseQuery;
export const shownSchema = (vs: ViewState): reltab.Schema => vs.fxPreview?.schema ?? vs.baseSchema;

/**
 * The table's own columns (and calculated ones): all but the record count
 * column, Row count, which "all columns" leaves out (#9).
 */
export const ownColumns = (vs: ViewState): string[] =>
  vs.recordCount ? vs.baseSchema.columns.filter((c) => c !== recordCountColumn) : vs.baseSchema.columns;
