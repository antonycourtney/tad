/*
 * Changes to a set of columns at once (one column is a set of one), as the
 * Direct design's column list, settings card and header menus make them
 * (doc/direct-plan.md, phase 1). Each is a pure ViewParams transform; the
 * actions (actions.ts) apply them, and show a toast with Undo when a change
 * touches more than one column.
 *
 * `columns` is every column of the view (the table's, and later the
 * calculated ones), in the table's order.
 *
 * The column list's order (columnOrder) is kept for every column, shown or
 * not, so that a row doesn't move when its column is shown or hidden; the
 * shown columns (displayColumns) are always in that order.
 */
import * as reltab from "reltab";
import { AggFn, Schema } from "reltab";
import { FormatOptions } from "./FormatOptions";
import { NumFormatOptions } from "./NumFormatOptions";
import { TextFormatOptions } from "./TextFormatOptions";
import { builtinDefaultFormat, ColorSettings, ViewParams } from "./ViewParams";
import { colorable, KIND_PALETTES } from "./colorScales";

/** The ViewParams with columnOrder set (from the current order) if it wasn't. */
export const withColumnOrder = (vp: ViewParams, columns: string[]): ViewParams =>
  vp.columnOrder.length > 0 ? vp : (vp.set("columnOrder", vp.orderedColumns(columns)) as ViewParams);

/** Set the shown columns (in the list's order). */
const withShown = (vp: ViewParams, columns: string[], shown: Set<string>): ViewParams => {
  const v = withColumnOrder(vp, columns);
  return v.set(
    "displayColumns",
    v.orderedColumns(columns).filter((c) => shown.has(c))
  ) as ViewParams;
};

/** `cs` in the list's order. */
export const inListOrder = (vp: ViewParams, columns: string[], cs: string[]): string[] => {
  const set = new Set(cs);
  return vp.orderedColumns(columns).filter((c) => set.has(c));
};

// --- Show ---

/**
 * Show or hide `cs`. Showing or hiding a column by hand also forgets that
 * pivoting hid it.
 */
export function setShown(vp: ViewParams, columns: string[], cs: string[], on: boolean): ViewParams {
  const shown = new Set(vp.displayColumns);
  cs.forEach((c) => (on ? shown.add(c) : shown.delete(c)));
  const pivotHidden = vp.pivotHidden.filter((c) => !cs.includes(c));
  return withShown(vp, columns, shown).set("pivotHidden", pivotHidden) as ViewParams;
}

/** Show `cs` and hide every other column. */
export function showOnly(vp: ViewParams, columns: string[], cs: string[]): ViewParams {
  return withShown(vp, columns, new Set(cs)).set("pivotHidden", []) as ViewParams;
}

// --- Order ---

/** Move `c` to just before `before` in the list (or to the end). */
export function moveColumn(
  vp: ViewParams,
  columns: string[],
  c: string,
  before: string | null
): ViewParams {
  const order = vp.orderedColumns(columns).filter((x) => x !== c);
  const at = before === null ? -1 : order.indexOf(before);
  const next = at < 0 ? [...order, c] : [...order.slice(0, at), c, ...order.slice(at)];
  const shown = new Set(vp.displayColumns);
  return vp
    .set("columnOrder", next)
    .set("displayColumns", next.filter((x) => shown.has(x))) as ViewParams;
}

/**
 * The shown columns in a new order (e.g. dragged in the grid): they take
 * the places of the shown columns in the list, and hidden ones stay put.
 */
export function reorderShown(vp: ViewParams, columns: string[], displayColumns: string[]): ViewParams {
  const order = vp.orderedColumns(columns);
  const shown = new Set(displayColumns);
  const queue = displayColumns.filter((c) => order.includes(c));
  const next = order.map((c) => (shown.has(c) ? queue.shift()! : c));
  return vp.set("columnOrder", next).set("displayColumns", next.filter((c) => shown.has(c))) as ViewParams;
}

// --- Pivot ---

export interface PivotChange {
  vp: ViewParams;
  /** Columns that pivoting hid, just now. */
  hidden: string[];
}

/**
 * The pivot rule: a column that joins the pivot is hidden as a column (it's in
 * the tree already), and one that leaves it is shown again if pivoting was
 * what hid it. Apply it to every change of the pivot, from `prev` to `next`.
 */
export function applyPivotRule(prev: ViewParams, next: ViewParams, columns: string[]): PivotChange {
  const was = new Set(prev.vpivots);
  const now = new Set(next.vpivots);
  const shown = new Set(next.displayColumns);
  const pivotHidden = new Set(next.pivotHidden);
  const hidden: string[] = [];
  for (const c of next.vpivots) {
    if (!was.has(c) && shown.has(c)) {
      shown.delete(c);
      pivotHidden.add(c);
      hidden.push(c);
    }
  }
  for (const c of prev.vpivots) {
    if (!now.has(c) && pivotHidden.has(c)) {
      shown.add(c);
      pivotHidden.delete(c);
    }
  }
  if (next.vpivots.length === prev.vpivots.length && next.vpivots.every((c) => was.has(c))) {
    return { vp: next, hidden }; // the same columns (perhaps reordered)
  }
  const vp = withShown(next, columns, shown).set(
    "pivotHidden",
    next.orderedColumns(columns).filter((c) => pivotHidden.has(c))
  ) as ViewParams;
  return { vp, hidden };
}

/** Pivot the rows by `cs` too (after the current pivot), or take them out of it. */
export function setPivotRows(
  vp: ViewParams,
  columns: string[],
  cs: string[],
  on: boolean
): PivotChange {
  const ordered = inListOrder(vp, columns, cs);
  const pivots = on
    ? [...vp.vpivots, ...ordered.filter((c) => !vp.vpivots.includes(c))]
    : vp.vpivots.filter((c) => !cs.includes(c));
  return applyPivotRule(vp, vp.setVPivots(pivots), columns);
}

/** Set the pivot (e.g. from the shelf), with the pivot rule. */
export function setPivots(vp: ViewParams, columns: string[], pivots: string[]): PivotChange {
  return applyPivotRule(vp, vp.setVPivots(pivots), columns);
}

// --- Sort ---

export type SortDirection = "asc" | "desc";

/**
 * Sort by each of `cs` in this direction (added at the end of the sort, or
 * changing its direction), or stop sorting by them (null). Other sort keys
 * stay as they are.
 */
export function setSortDir(
  vp: ViewParams,
  columns: string[],
  cs: string[],
  dir: SortDirection | null
): ViewParams {
  const set = new Set(cs);
  const kept = vp.sortKey
    .filter(([c]) => dir !== null || !set.has(c))
    .map(([c, asc]): [string, boolean] => (set.has(c) ? [c, dir === "asc"] : [c, asc]));
  const added = inListOrder(vp, columns, cs)
    .filter((c) => dir !== null && !kept.some(([k]) => k === c))
    .map((c): [string, boolean] => [c, dir === "asc"]);
  return vp.set("sortKey", [...kept, ...added]) as ViewParams;
}

/** A column's sort box: ascending, then descending, then off. Other keys stay. */
export function cycleSort(vp: ViewParams, c: string): ViewParams {
  const i = vp.sortKey.findIndex(([k]) => k === c);
  const next = vp.sortKey.slice();
  if (i < 0) {
    next.push([c, true]);
  } else if (vp.sortKey[i][1]) {
    next[i] = [c, false];
  } else {
    next.splice(i, 1);
  }
  return vp.set("sortKey", next) as ViewParams;
}

/** The sort direction of a column, or null. */
export const sortDirOf = (vp: ViewParams, c: string): SortDirection | null => {
  const k = vp.sortKey.find(([x]) => x === c);
  return k ? (k[1] ? "asc" : "desc") : null;
};

// --- Aggregation ---

export interface AggChange {
  vp: ViewParams;
  /** The columns that took it (the others can't use it, e.g. Sum for text). */
  applied: string[];
}

/** Aggregate each of `cs` that can use it with `agg`. */
export function setAggs(vp: ViewParams, schema: Schema, cs: string[], agg: AggFn): AggChange {
  const applied = cs.filter((c) => reltab.aggFns(schema.columnType(c)).includes(agg));
  const aggMap = { ...vp.aggMap };
  applied.forEach((c) => (aggMap[c] = agg));
  return { vp: vp.set("aggMap", aggMap) as ViewParams, applied };
}

/** `cs` go back to their type's default aggregation. */
export function clearAggs(vp: ViewParams, cs: string[]): ViewParams {
  const aggMap = { ...vp.aggMap };
  cs.forEach((c) => delete aggMap[c]);
  return vp.set("aggMap", aggMap) as ViewParams;
}

// --- Formats ---

/** Props to change in a format, from the column's current one. */
export type FormatPatch = (f: FormatOptions, column: string) => Record<string, any> | null;

/**
 * Change each of `cs`'s format (each from its current one, own or default).
 * Columns the patch doesn't apply to (it returns null) are left alone.
 */
export function setFormats(vp: ViewParams, schema: Schema, cs: string[], patch: FormatPatch): ViewParams {
  let formats = vp.columnFormats;
  for (const c of cs) {
    const f = vp.getColumnFormat(schema, c);
    if (!(f instanceof NumFormatOptions || f instanceof TextFormatOptions)) {
      continue;
    }
    const p = patch(f, c);
    if (p != null) {
      formats = formats.set(c, (f as any).merge(p));
    }
  }
  return vp.set("columnFormats", formats) as ViewParams;
}

/** `cs` go back to their type's default format. */
export function clearFormats(vp: ViewParams, cs: string[]): ViewParams {
  let formats = vp.columnFormats;
  cs.forEach((c) => (formats = formats.delete(c)));
  return vp.set("columnFormats", formats) as ViewParams;
}

/** Change a type's default format. null: back to Tad's own default. */
export function setDefaultFormat(
  vp: ViewParams,
  kind: string,
  patch: Record<string, any> | null
): ViewParams {
  const builtin = builtinDefaultFormat(kind);
  const current = vp.defaultFormats.get(kind) as FormatOptions | undefined;
  if (current == null || builtin == null) {
    return vp;
  }
  const next = patch == null ? builtin : (current as any).merge(patch);
  return vp.setIn(["defaultFormats", kind], next) as ViewParams;
}

// --- Colours by value ---

export interface ColorChange {
  vp: ViewParams;
  /** The columns it applied to: the number columns. */
  applied: string[];
}

/** A column's colour settings without `keys` (none left: no entry). */
const withoutColorKeys = (
  colors: { [cid: string]: ColorSettings },
  c: string,
  keys: (keyof ColorSettings)[]
) => {
  const own: ColorSettings = { ...colors[c] };
  keys.forEach((k) => delete own[k]);
  if (Object.keys(own).length > 0) {
    colors[c] = own;
  } else {
    delete colors[c];
  }
};

/**
 * Colour each number column of `cs` with `palette`, or (null) take its
 * colours off. Off, for a column whose type default colours it, is a
 * setting of its own (as in the mock-up's setHeat).
 */
export function setColorPalette(vp: ViewParams, schema: Schema, cs: string[], palette: string | null): ColorChange {
  const applied = cs.filter((c) => colorable(schema.columnType(c).kind));
  const colors = { ...vp.columnColors };
  for (const c of applied) {
    if (palette !== null) {
      colors[c] = { ...colors[c], on: true, palette };
    } else if (vp.defaultColors[schema.columnType(c).kind]?.on) {
      colors[c] = { on: false };
    } else {
      delete colors[c];
    }
  }
  return { vp: vp.set("columnColors", colors) as ViewParams, applied };
}

/** Set one colour setting of `cs` (undefined: back to the type default's). */
export function setColorField<K extends keyof ColorSettings>(
  vp: ViewParams,
  cs: string[],
  key: K,
  value: ColorSettings[K] | undefined
): ViewParams {
  const colors = { ...vp.columnColors };
  for (const c of cs) {
    if (value === undefined) {
      withoutColorKeys(colors, c, [key]);
    } else {
      colors[c] = { ...colors[c], [key]: value };
    }
  }
  return vp.set("columnColors", colors) as ViewParams;
}

/** `cs` go back to their type default's colours (whether, and which palette), keeping the rest. */
export function clearColors(vp: ViewParams, cs: string[]): ViewParams {
  const colors = { ...vp.columnColors };
  cs.forEach((c) => withoutColorKeys(colors, c, ["on", "palette"]));
  return vp.set("columnColors", colors) as ViewParams;
}

/** Tad's own colours for a kind: none, in the kind's palette. */
export const builtinColors = (kind: reltab.ColumnKind): Required<Omit<ColorSettings, "by">> => ({
  on: false,
  palette: KIND_PALETTES[kind] ?? "blues",
  reversed: false,
  center: "zero",
});

/**
 * Change a type default's colours. A setting that's Tad's own is dropped, so
 * that what's left is what differs (blue, on the default's card).
 */
export function setDefaultColors(
  vp: ViewParams,
  kind: reltab.ColumnKind,
  patch: Partial<ColorSettings>
): ViewParams {
  const b: ColorSettings = builtinColors(kind);
  const next: ColorSettings = { ...vp.defaultColors[kind], ...patch };
  (Object.keys(next) as (keyof ColorSettings)[]).forEach((k) => {
    if (next[k] === undefined || next[k] === b[k]) {
      delete next[k];
    }
  });
  const defaults = { ...vp.defaultColors };
  if (Object.keys(next).length > 0) {
    defaults[kind] = next;
  } else {
    delete defaults[kind];
  }
  return vp.set("defaultColors", defaults) as ViewParams;
}

/** Whether a column has settings of its own for how it shows (not the type default's). */
export const hasOwnDisplay = (vp: ViewParams, c: string): boolean =>
  c in vp.aggMap || vp.columnFormats.has(c) || c in vp.columnColors;

/** `cs` go back to their type defaults for aggregation, format and colours. */
export function resetDisplay(vp: ViewParams, cs: string[]): ViewParams {
  const colors = { ...vp.columnColors };
  cs.forEach((c) => delete colors[c]);
  return clearFormats(clearAggs(vp, cs), cs).set("columnColors", colors) as ViewParams;
}

/** A type default back to Tad's own: aggregation, format and colours. */
export function resetTypeDefault(vp: ViewParams, kind: reltab.ColumnKind): ViewParams {
  const colors = { ...vp.defaultColors };
  delete colors[kind];
  return setDefaultFormat(vp.setDefaultAggFn(kind, null), kind, null).set(
    "defaultColors",
    colors
  ) as ViewParams;
}
