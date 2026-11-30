/*
 * The Direct design's actions on sets of columns (doc/direct-plan.md,
 * phase 1): the column list's boxes, the settings card, the select menu and
 * the grid headers' selection menu. Each applies a transform from
 * columnEdits.ts as one undoable change; a change to more than one column
 * shows a toast with Undo that says what it did.
 *
 * Pivoting a shown column hides it (it's in the tree already); the toast for
 * that offers to show it too, the first few times.
 */
import { mutableGet, StateRef, update } from "oneref";
import { AggFn, ColumnKind } from "reltab";
import { AppState } from "./AppState";
import { showToast, vpUpdate } from "./actions";
import * as edits from "./columnEdits";
import * as sel from "./columnSelection";
import { ColumnSelection } from "./columnSelection";
import { pivotHideToasts, PIVOT_HIDE_TOASTS } from "./components/ui/prefs";
import { aggLabel, showAsLabel, ViewAgg } from "./components/ui/aggs";
import type { ShowAs } from "aggtree";
import { ChangeOptions } from "./undo";
import { ColorSettings, ViewParams } from "./ViewParams";
import { ownColumns, ViewState } from "./ViewState";

/** "1 column", "3 columns". */
export const nCols = (n: number, what = "column") => `${n} ${what}${n === 1 ? "" : "s"}`;

/** "What it did", or "What it did for 3 columns". */
const forN = (cs: readonly string[], what: string) =>
  cs.length > 1 ? `${what} for ${nCols(cs.length)}` : what;

const current = (stateRef: StateRef<AppState>) => {
  const vs = mutableGet(stateRef).viewState;
  return { vp: vs.viewParams, schema: vs.baseSchema, columns: vs.baseSchema.columns, own: ownColumns(vs) };
};

interface ToastSpec {
  text: string;
  /** How many columns the change was to: the toast shows only for more than one. */
  n: number;
  actionLabel?: string;
  onAction?: () => void;
}

/** Make the change (one undo step), then show its toast, if any. */
const commit = (
  stateRef: StateRef<AppState>,
  next: ViewParams,
  toast: ToastSpec | null = null,
  options: ChangeOptions = {}
) => {
  update(stateRef, vpUpdate(() => next, options));
  if (toast !== null && toast.n > 1) {
    showToast(toast.text, stateRef, { actionLabel: toast.actionLabel, onAction: toast.onAction });
  }
};

// --- Show ---

export const setShown = (cs: string[], on: boolean, stateRef: StateRef<AppState>): void => {
  const { vp, columns } = current(stateRef);
  commit(stateRef, edits.setShown(vp, columns, cs, on), {
    text: `${on ? "Showed" : "Hid"} ${nCols(cs.length)}`,
    n: cs.length,
  });
};

export const showOnly = (cs: string[], stateRef: StateRef<AppState>): void => {
  const { vp, columns } = current(stateRef);
  commit(stateRef, edits.showOnly(vp, columns, cs), {
    text: `Showing only ${nCols(cs.length)}`,
    n: 2,
  });
};

/** The All row's box: show every column, or hide them all if they're all shown. */
/** Show the table's own columns (not the row count, #9), or if they're all shown, hide every column. */
export const toggleAllShown = (stateRef: StateRef<AppState>): void => {
  const { vp, columns, own } = current(stateRef);
  const allShown = own.every((c) => vp.displayColumns.includes(c));
  commit(stateRef, edits.setShown(vp, columns, allShown ? columns : own, !allShown));
};

// --- Order ---

export const moveColumn = (c: string, before: string | null, stateRef: StateRef<AppState>): void => {
  const { vp, columns } = current(stateRef);
  commit(stateRef, edits.moveColumn(vp, columns, c, before));
};

// --- Pivot ---

/** After a pivot change hid columns: say so (one column, the first few times; or with Undo). */
const pivotToast = (
  stateRef: StateRef<AppState>,
  change: edits.PivotChange,
  text: string | null,
  n: number
) => {
  const { hidden } = change;
  if (n > 1 && text !== null) {
    showToast(
      hidden.length > 0 ? `${text}, and hid ${hidden.length === 1 ? "it" : "them"} as columns` : text,
      stateRef
    );
    return;
  }
  if (hidden.length === 0 || pivotHideToasts.get() >= PIVOT_HIDE_TOASTS) {
    return;
  }
  pivotHideToasts.set(pivotHideToasts.get() + 1);
  const { schema } = current(stateRef);
  const one = hidden.length === 1;
  showToast(
    `${one ? schema.displayName(hidden[0]) + " is" : nCols(hidden.length) + " are"} in the pivot now, so ${
      one ? "it’s hidden as a column" : "they’re hidden as columns"
    }`,
    stateRef,
    {
      actionLabel: one ? "Show it too" : "Show them too",
      onAction: () => setShown(hidden, true, stateRef),
    }
  );
};

/** Pivot the rows by `cs` too, or take them out of the pivot. */
export const setPivotRows = (cs: string[], on: boolean, stateRef: StateRef<AppState>): void => {
  const { vp, columns } = current(stateRef);
  const change = edits.setPivotRows(vp, columns, cs, on);
  update(stateRef, vpUpdate(() => change.vp));
  const text = on
    ? `Pivoted the rows by ${nCols(cs.length)}`
    : `Took ${nCols(cs.length)} out of the pivot`;
  pivotToast(stateRef, change, text, cs.length);
};

/** The pivot, as the Rows shelf sets it (reordered, or a column dropped on it). */
export const setPivots = (pivots: string[], stateRef: StateRef<AppState>): void => {
  const { vp, columns } = current(stateRef);
  const change = edits.setPivots(vp, columns, pivots);
  update(stateRef, vpUpdate(() => change.vp));
  pivotToast(stateRef, change, null, 1);
};

/** Put `cs` in the pivot as `role` (rows, columns, values), or take them out (null). */
export const setPivotRole = (
  cs: string[],
  role: edits.PivotRole | null,
  stateRef: StateRef<AppState>
): void => {
  const { vp, columns, schema } = current(stateRef);
  const change = edits.setPivotRole(vp, columns, schema, cs, role);
  update(stateRef, vpUpdate(() => change.vp));
  const what =
    role === null
      ? `Took ${nCols(cs.length)} out of the pivot`
      : (role === "rows" ? "Pivoted the rows by " : role === "cols" ? "Made columns from " : "Added to values: ") +
        nCols(cs.length);
  pivotToast(stateRef, change, what, cs.length);
};

/** Add the number columns of `cs` to the values (at the end), or take `cs` out of them. */
export const setValues = (cs: string[], on: boolean, stateRef: StateRef<AppState>): void => {
  const { vp, columns, schema } = current(stateRef);
  const nums = cs.filter((c) => {
    const k = schema.columnType(c).kind;
    return k === "integer" || k === "real";
  });
  const list = on ? [...vp.values, ...nums.filter((c) => !vp.values.includes(c))] : vp.values.filter((c) => !cs.includes(c));
  const change = edits.setShelf(vp, columns, schema, "values", list);
  update(stateRef, vpUpdate(() => change.vp));
  const n = on ? nums.length : cs.length;
  pivotToast(stateRef, change, `${on ? "Added" : "Took"} ${nCols(n)} ${on ? "to" : "out of"} values`, n);
};

/** A row's Pivot box: off → Rows → Columns → off, for the columns it's for. */
export const cyclePivotRole = (c: string, cs: string[], stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  setPivotRole(cs, edits.nextPivotRole(edits.pivotRole(vp, c)), stateRef);
};

/** A pivot shelf's columns, as a drag leaves them. */
export const setShelf = (shelf: edits.PivotShelf, list: string[], stateRef: StateRef<AppState>): void => {
  const { vp, columns, schema } = current(stateRef);
  const change = edits.setShelf(vp, columns, schema, shelf, list);
  update(stateRef, vpUpdate(() => change.vp));
  pivotToast(stateRef, change, null, 1);
};

/** The column pivot's header options. */
export const setColPivotOptions = (
  patch: Partial<ViewParams["colPivotOptions"]>,
  stateRef: StateRef<AppState>
): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.setColPivotOptions(vp, patch));
};

/** How a column pivot's value shows in its keys' columns (phase 6). */
export const setShowAs = (column: string, how: ShowAs, stateRef: StateRef<AppState>): void => {
  const { vp, schema } = current(stateRef);
  const { [column]: _old, ...rest } = vp.colPivotOptions.showAs ?? {};
  const showAs = how === "value" ? rest : { ...rest, [column]: how };
  commit(stateRef, edits.setColPivotOptions(vp, { showAs }), {
    text: `${schema.displayName(column)}: ${how === "value" ? "the values" : showAsLabel(how).toLowerCase() + " from the previous"}`,
    n: 1,
  });
};

// --- Sort ---

export const setSortDir = (
  cs: string[],
  dir: edits.SortDirection | null,
  stateRef: StateRef<AppState>
): void => {
  const { vp, columns } = current(stateRef);
  commit(stateRef, edits.setSortDir(vp, columns, cs, dir), {
    text: dir
      ? `Sorted by ${nCols(cs.length)}, ${dir === "asc" ? "ascending" : "descending"}`
      : `Stopped sorting by ${nCols(cs.length)}`,
    n: cs.length,
  });
};

/** A row's Sort box: ascending, descending, off. */
export const cycleSort = (c: string, stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.cycleSort(vp, c));
};

/** The selection's Sort: replaces the sort with these columns, in list order. */
export const sortBy = (cs: string[], dir: edits.SortDirection, stateRef: StateRef<AppState>): void => {
  const { vp, columns } = current(stateRef);
  const keys = edits.inListOrder(vp, columns, cs).map((c): [string, boolean] => [c, dir === "asc"]);
  commit(stateRef, vp.set("sortKey", keys) as ViewParams, {
    text: `Sorted by ${nCols(cs.length)}`,
    n: cs.length,
  });
};

// --- Aggregation ---

export const setAggs = (cs: string[], agg: ViewAgg, stateRef: StateRef<AppState>): void => {
  const { vp, schema } = current(stateRef);
  const { vp: next, applied } = edits.setAggs(vp, schema, cs, agg);
  const skipped = cs.length - applied.length;
  commit(stateRef, next, {
    text:
      `Set ${nCols(applied.length)} to ${aggLabel(agg)}` +
      (skipped > 0
        ? agg === "ofTotals"
          ? `. Skipped ${nCols(skipped)}: only formulas of number columns have totals to work from`
          : `. Skipped ${nCols(skipped, "text column")}`
        : ""),
    n: applied.length,
  });
};

export const clearAggs = (cs: string[], stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.clearAggs(vp, cs), {
    text: forN(cs, "The default aggregation"),
    n: cs.length,
  });
};

// --- Formats ---

/**
 * Change the formats of `cs` (each from its own). `what` says what it did,
 * for the toast. Repeats of the same change merge into one undo step (e.g.
 * the decimals stepper's clicks).
 */
export const setFormats = (
  cs: string[],
  patch: edits.FormatPatch,
  what: string,
  stateRef: StateRef<AppState>
): void => {
  const { vp, schema } = current(stateRef);
  commit(
    stateRef,
    edits.setFormats(vp, schema, cs, patch),
    { text: forN(cs, what), n: cs.length },
    { mergeKey: `formats:${cs.join(",")}:${what}` }
  );
};

export const clearFormats = (cs: string[], stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.clearFormats(vp, cs), {
    text: forN(cs, "The default format"),
    n: cs.length,
  });
};

// --- Colours by value ---

/** Colour the number columns of `cs` with a palette, or (null) take their colours off. */
export const setColorPalette = (cs: string[], palette: string | null, stateRef: StateRef<AppState>): void => {
  const { vp, schema } = current(stateRef);
  const { vp: next, applied } = edits.setColorPalette(vp, schema, cs, palette);
  commit(stateRef, next, {
    text: (palette !== null ? "Colored " : "Took the colors off ") + nCols(applied.length),
    n: applied.length,
  });
};

/** Set one colour setting of `cs` (undefined: back to the default). `what` is for the toast. */
export const setColorField = <K extends keyof ColorSettings>(
  cs: string[],
  key: K,
  value: ColorSettings[K] | undefined,
  what: string,
  stateRef: StateRef<AppState>
): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.setColorField(vp, cs, key, value), { text: forN(cs, what), n: cs.length });
};

/** Colour `cs` by another column's values, or ("") their own. */
export const setColorBy = (cs: string[], by: string, stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.setColorBy(vp, cs, by), {
    text: forN(cs, by !== "" ? `Colored by ${by}` : cs.length === 1 ? "Colored by its own values" : "Colored by their own values"),
    n: cs.length,
  });
};

export const clearColors = (cs: string[], stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.clearColors(vp, cs), { text: forN(cs, "The default colors"), n: cs.length });
};

/** The ⋯ menu's "Reset the display to the defaults". */
export const resetDisplay = (cs: string[], stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  const own = cs.filter((c) => edits.hasOwnDisplay(vp, c));
  commit(stateRef, edits.resetDisplay(vp, own), {
    text: `Reset ${nCols(own.length)} to the defaults`,
    n: 2,
  });
};

// --- Type defaults ---

export const setDefaultAgg = (kind: ColumnKind, agg: AggFn | null, stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  commit(stateRef, vp.setDefaultAggFn(kind, agg));
};

export const setDefaultFormat = (
  kind: ColumnKind,
  patch: Record<string, any> | null,
  stateRef: StateRef<AppState>
): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.setDefaultFormat(vp, kind, patch), null, {
    mergeKey: "format-default:" + kind,
  });
};

export const setDefaultColors = (
  kind: ColumnKind,
  patch: Partial<ColorSettings>,
  stateRef: StateRef<AppState>
): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.setDefaultColors(vp, kind, patch));
};

export const resetTypeDefault = (kind: ColumnKind, stateRef: StateRef<AppState>): void => {
  const { vp } = current(stateRef);
  commit(stateRef, edits.resetTypeDefault(vp, kind));
};

// --- The selection and the card (not undoable: they're the UI's, not the view's) ---

export const updateSelection = (
  f: (s: ColumnSelection) => ColumnSelection,
  stateRef: StateRef<AppState>
): void => {
  update(stateRef, (s) => {
    const vs = s.viewState;
    if (vs == null) {
      return s;
    }
    const next = f(vs.colSel);
    return next === vs.colSel ? s : (s.set("viewState", vs.set("colSel", next) as ViewState) as AppState);
  });
};

export const clearSelection = (stateRef: StateRef<AppState>): void =>
  updateSelection(() => sel.noSelection, stateRef);

/**
 * Open the settings card for these columns (e.g. from a header menu's
 * "Format…"), opening the View settings sidebar if it's closed.
 */
export const openColumnCard = (cs: string[], stateRef: StateRef<AppState>): void => {
  const { vp, columns } = current(stateRef);
  const order = vp.orderedColumns(columns);
  update(stateRef, (s) =>
    s
      .set("activity", "Pivot")
      .set("viewState", s.viewState.set("colSel", sel.openCard(cs, order)) as ViewState) as AppState
  );
};
