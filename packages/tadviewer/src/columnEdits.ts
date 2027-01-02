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
import { DateFormatOptions } from "./DateFormatOptions";
import { TimeZoneFormatOptions } from "./TimeZoneFormatOptions";
import { hasTimeZone, Schema } from "reltab";
import type { ViewAgg } from "./components/ui/aggs";
import { FormatOptions } from "./FormatOptions";
import { NumFormatOptions } from "./NumFormatOptions";
import { TextFormatOptions } from "./TextFormatOptions";
import { builtinDefaultFormat, CalcColumn, ColorSettings, ColPivotOptions, ViewParams } from "./ViewParams";
import { legacyRecordCountColumn, recordCountColumn, sortIdValue } from "aggtree";
import { renameRefs } from "./calcColumns";
import { canColor, colorable, defaultColorSource, KIND_PALETTES } from "./colorScales";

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
  // (The rows' pivot and the columns' are one pivot here, as in the mock-up.)
  const prevPivots = [...prev.vpivots, ...prev.colPivot];
  const nextPivots = [...next.vpivots, ...next.colPivot];
  const was = new Set(prevPivots);
  const now = new Set(nextPivots);
  const shown = new Set(next.displayColumns);
  const pivotHidden = new Set(next.pivotHidden);
  const hidden: string[] = [];
  for (const c of nextPivots) {
    if (!was.has(c) && shown.has(c)) {
      shown.delete(c);
      pivotHidden.add(c);
      hidden.push(c);
    }
  }
  for (const c of prevPivots) {
    if (!now.has(c) && pivotHidden.has(c)) {
      shown.add(c);
      pivotHidden.delete(c);
    }
  }
  if (nextPivots.length === prevPivots.length && nextPivots.every((c) => was.has(c))) {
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

// --- Column pivots (phase 4) ---

/** Where a column is in the pivot: the rows', the columns', or a value under the columns. */
export type PivotRole = "rows" | "cols" | "vals";

export type PivotShelf = "vpivots" | "colPivot" | "values";

const SHELF_OF: { [r in PivotRole]: PivotShelf } = { rows: "vpivots", cols: "colPivot", vals: "values" };
const SHELVES: PivotShelf[] = ["vpivots", "colPivot", "values"];

export const pivotRole = (vp: ViewParams, c: string): PivotRole | null =>
  vp.vpivots.includes(c) ? "rows" : vp.colPivot.includes(c) ? "cols" : vp.values.includes(c) ? "vals" : null;

const isNumber = (schema: Schema, c: string) => {
  const k = schema.columnType(c).kind;
  return k === "integer" || k === "real";
};

/**
 * The value for a new column pivot by `cp`, as the mock-up picks it: the
 * first number column sorted by, or else the first shown one (not an id,
 * nor in the pivot).
 */
export function defaultValues(vp: ViewParams, schema: Schema, cp: string): string[] {
  const ok = (c: string) =>
    schema.columns.includes(c) && isNumber(schema, c) && c !== cp && !vp.vpivots.includes(c) && !vp.colPivot.includes(c) && !/(^|_)id$/i.test(c);
  const sorted = vp.sortKey.map(([c]) => c).find(ok);
  if (sorted !== undefined) {
    return [sorted];
  }
  const first = vp.displayColumns.find(ok);
  return first !== undefined ? [first] : [];
}

/** The shelves as `lists` has them (the others as they were), with the pivot rule. */
function setShelves(
  vp: ViewParams,
  columns: string[],
  schema: Schema,
  lists: { [s in PivotShelf]?: string[] },
  cp: string | null
): PivotChange {
  let next = vp;
  if (lists.vpivots !== undefined) {
    next = next.setVPivots(lists.vpivots);
  }
  if (lists.colPivot !== undefined) {
    next = next.set("colPivot", lists.colPivot) as ViewParams;
  }
  if (lists.values !== undefined) {
    next = next.set("values", lists.values) as ViewParams;
  }
  // A new column pivot needs a value to spread:
  if (cp !== null && next.colPivot.length > 0 && next.values.length === 0) {
    next = next.set("values", defaultValues(next, schema, cp)) as ViewParams;
  }
  return applyPivotRule(vp, next, columns);
}

/**
 * Put `cs` in the pivot as `role` (the rows', the columns', or values: only
 * number columns), taking them out of the other places; or (null) out of
 * the pivot altogether.
 */
export function setPivotRole(
  vp: ViewParams,
  columns: string[],
  schema: Schema,
  cs: string[],
  role: PivotRole | null
): PivotChange {
  const items = inListOrder(vp, columns, role === "vals" ? cs.filter((c) => isNumber(schema, c)) : cs);
  const key = role === null ? null : SHELF_OF[role];
  const lists: { [s in PivotShelf]?: string[] } = {};
  for (const k of SHELVES) {
    lists[k] =
      k === key
        ? [...vp[k], ...items.filter((c) => !vp[k].includes(c))]
        : vp[k].filter((c) => !items.includes(c));
  }
  return setShelves(vp, columns, schema, lists, role === "cols" ? items[0] ?? null : null);
}

/** The next role for a row's Pivot box: off → Rows → Columns → off (a value goes to Rows). */
export const nextPivotRole = (r: PivotRole | null): PivotRole | null =>
  r === null || r === "vals" ? "rows" : r === "rows" ? "cols" : null;

/** A shelf's columns, as a drag leaves them (taken off the other shelves). */
export function setShelf(
  vp: ViewParams,
  columns: string[],
  schema: Schema,
  shelf: PivotShelf,
  list: string[]
): PivotChange {
  const items = shelf === "values" ? list.filter((c) => isNumber(schema, c)) : list;
  const lists: { [s in PivotShelf]?: string[] } = { [shelf]: items };
  for (const k of SHELVES) {
    if (k !== shelf) {
      lists[k] = vp[k].filter((c) => !items.includes(c));
    }
  }
  const added = items.find((c) => !vp[shelf].includes(c)) ?? null;
  return setShelves(vp, columns, schema, lists, shelf === "colPivot" ? added : null);
}

/** A column pivot's header options. */
export const setColPivotOptions = (vp: ViewParams, patch: Partial<ColPivotOptions>): ViewParams =>
  vp.set("colPivotOptions", { ...vp.colPivotOptions, ...patch }) as ViewParams;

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
export function setAggs(vp: ViewParams, schema: Schema, cs: string[], agg: ViewAgg): AggChange {
  const applied = cs.filter((c) =>
    agg === "ofTotals" ? vp.totalsFormula(schema, c) !== null : reltab.aggFns(schema.columnType(c)).includes(agg)
  );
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
    let f = vp.getColumnFormat(schema, c);
    const kind = schema.columnType(c).kind;
    if (f == null && (kind === "date" || kind === "timestamp")) {
      f = hasTimeZone(schema.columnType(c)) && !vp.isDatePeriod(c) ? new TimeZoneFormatOptions() : new DateFormatOptions();
    }
    if (
      !(
        f instanceof NumFormatOptions ||
        f instanceof TextFormatOptions ||
        f instanceof DateFormatOptions ||
        f instanceof TimeZoneFormatOptions
      )
    ) {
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
 * Colour each column of `cs` with `palette`, or (null) take its colours off.
 * Off, for a column whose type default colours it, is a setting of its own
 * (as in the mock-up's setHeat). A column that isn't a number is coloured by
 * a number column's values: the one it has, or else the default source (the
 * sorted number column, or the first shown).
 */
export function setColorPalette(vp: ViewParams, schema: Schema, cs: string[], palette: string | null): ColorChange {
  const applied = cs.filter((c) => canColor(schema, c));
  const colors = { ...vp.columnColors };
  for (const c of applied) {
    const num = colorable(schema.columnType(c).kind);
    if (palette !== null) {
      colors[c] = { ...colors[c], on: true, palette };
      if (!num && colors[c].by === undefined) {
        colors[c].by = defaultColorSource(vp, schema, c) ?? undefined;
      }
    } else if (num && vp.defaultColors[schema.columnType(c).kind]?.on) {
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

/**
 * Colour `cs` by column `by`'s values, or ("") by their own. A column isn't
 * coloured by itself: that's its own values.
 */
export function setColorBy(vp: ViewParams, cs: string[], by: string): ViewParams {
  const colors = { ...vp.columnColors };
  for (const c of cs) {
    if (by !== "" && by !== c) {
      colors[c] = { ...colors[c], by };
    } else {
      withoutColorKeys(colors, c, ["by"]);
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

// --- Calculated columns (phase 3) ---

/** A filter's conditions, with each column reference passed through `f` (null drops the condition). */
const mapFilterColumns = (
  fe: reltab.FilterExp,
  f: (column: string) => string | null
): reltab.FilterExp => {
  const mapVal = (v: reltab.ValExp): reltab.ValExp | null =>
    v.expType === "ColRef" ? (f(v.colName) === null ? null : reltab.col(f(v.colName)!)) : v;
  const args: reltab.SubExp[] = [];
  for (const a of fe.opArgs) {
    if (a.expType === "FilterExp") {
      const sub = mapFilterColumns(a, f);
      if (sub.opArgs.length > 0) {
        args.push(sub);
      }
    } else if (a.expType === "BinRelExp") {
      const lhs = mapVal(a.lhs);
      const rhs = mapVal(a.rhs);
      if (lhs !== null && rhs !== null) {
        args.push(new reltab.BinRelExp(a.op, lhs, rhs));
      }
    } else {
      const arg = mapVal(a.arg);
      if (arg !== null) {
        args.push(new reltab.UnaryRelExp(a.op, arg));
      }
    }
  }
  return new reltab.FilterExp(fe.op, args);
};

/**
 * Add a calculated column after column `after` in the list (or at the end),
 * shown, with an optional format of its own (a template's).
 */
export function addCalcColumn(
  vp: ViewParams,
  columns: string[],
  calc: CalcColumn,
  after: string | null,
  format?: FormatOptions | null
): ViewParams {
  const order = withColumnOrder(vp, columns).orderedColumns(columns).filter((c) => c !== calc.id);
  const at = after !== null ? order.indexOf(after) : -1;
  order.splice(at >= 0 ? at + 1 : order.length, 0, calc.id);
  const all = columns.concat([calc.id]);
  let next = vp
    .set("calcColumns", vp.calcColumns.concat([calc]))
    .set("columnOrder", order) as ViewParams;
  next = next.set(
    "displayColumns",
    order.filter((c) => c === calc.id || vp.displayColumns.includes(c))
  ) as ViewParams;
  if (format) {
    next = next.set("columnFormats", next.columnFormats.set(calc.id, format)) as ViewParams;
  }
  return withColumnOrder(next, all);
}

/** Change a calculated column's SQL (and its type). */
export function setCalcSql(vp: ViewParams, id: string, sql: string, type: string): ViewParams {
  return vp.set(
    "calcColumns",
    vp.calcColumns.map((c) => (c.id === id ? { ...c, sql, type } : c))
  ) as ViewParams;
}

/**
 * Rename a calculated column everywhere: in the other expressions, the
 * list, the pivot, the sort, the filter, and its own settings.
 */
export function renameColumn(vp: ViewParams, from: string, to: string): ViewParams {
  const swap = (c: string) => (c === from ? to : c);
  // (A column pivot's sort ids start with their value's id.)
  const swapSortId = (id: string) => (sortIdValue(id) === from ? to + id.slice(from.length) : swap(id));
  const rekey = <T,>(o: { [k: string]: T }) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [swap(k), v])) as { [k: string]: T };
  const colors = rekey(vp.columnColors);
  for (const k of Object.keys(colors)) {
    if (colors[k].by === from) {
      colors[k] = { ...colors[k], by: to };
    }
  }
  let formats = vp.columnFormats;
  const fmt = formats.get(from);
  if (fmt !== undefined) {
    formats = formats.delete(from).set(to, fmt);
  }
  return vp
    .set(
      "calcColumns",
      vp.calcColumns.map((c) => ({ ...c, id: swap(c.id), sql: renameRefs(c.sql, from, to) }))
    )
    .set("columnOrder", vp.columnOrder.map(swap))
    .set("displayColumns", vp.displayColumns.map(swap))
    .set("vpivots", vp.vpivots.map(swap))
    .set("colPivot", vp.colPivot.map(swap))
    .set("values", vp.values.map(swap))
    .set("colPivotOptions", { ...vp.colPivotOptions, valueNames: rekey(vp.colPivotOptions.valueNames) })
    .set("pivotHidden", vp.pivotHidden.map(swap))
    .set("pivotLeafColumn", vp.pivotLeafColumn != null ? swap(vp.pivotLeafColumn) : vp.pivotLeafColumn)
    .set("sortKey", vp.sortKey.map(([c, asc]) => [swapSortId(c), asc] as [string, boolean]))
    .set("aggMap", rekey(vp.aggMap))
    .set("columnColors", colors)
    .set("columnFormats", formats)
    .set("filterExp", mapFilterColumns(vp.filterExp, swap)) as ViewParams;
}

/**
 * A view saved before 1.0, where the record count column was named "Rec",
 * with "Rec" changed to the record count column's id wherever the view uses
 * it. Not when the table (`schema`) or one of the view's calculated columns
 * has a column of that name, which the view means instead; nor when the
 * table has no record count column. Otherwise the view itself, unchanged.
 */
export function withRecordCountId(vp: ViewParams, schema: Schema, recordCount: boolean): ViewParams {
  const from = legacyRecordCountColumn;
  if (!recordCount || schema.columns.includes(from) || vp.calcColumns.some((c) => c.id === from)) {
    return vp;
  }
  const next = renameColumn(vp, from, recordCountColumn);
  return JSON.stringify(next) === JSON.stringify(vp) ? vp : next;
}

/**
 * Delete calculated columns, and everything about them: the list's places,
 * the pivot, the sort, the filter's conditions on them, their settings.
 */
export function deleteColumns(vp: ViewParams, ids: string[]): ViewParams {
  const gone = new Set(ids);
  const keep = (c: string) => !gone.has(c);
  const omit = <T,>(o: { [k: string]: T }) =>
    Object.fromEntries(Object.entries(o).filter(([k]) => keep(k))) as { [k: string]: T };
  const colors = omit(vp.columnColors);
  for (const k of Object.keys(colors)) {
    if (colors[k].by !== undefined && gone.has(colors[k].by!)) {
      const { by, ...rest } = colors[k];
      colors[k] = rest;
    }
  }
  let formats = vp.columnFormats;
  ids.forEach((c) => (formats = formats.delete(c)));
  return vp
    .set("calcColumns", vp.calcColumns.filter((c) => keep(c.id)))
    .set("columnOrder", vp.columnOrder.filter(keep))
    .set("displayColumns", vp.displayColumns.filter(keep))
    .set("vpivots", vp.vpivots.filter(keep))
    .set("colPivot", vp.colPivot.filter(keep))
    .set("values", vp.values.filter(keep))
    .set("colPivotOptions", { ...vp.colPivotOptions, valueNames: omit(vp.colPivotOptions.valueNames) })
    .set("pivotHidden", vp.pivotHidden.filter(keep))
    .set("pivotLeafColumn", vp.pivotLeafColumn != null && gone.has(vp.pivotLeafColumn) ? null : vp.pivotLeafColumn)
    .set("sortKey", vp.sortKey.filter(([c]) => keep(sortIdValue(c) ?? c)))
    .set("aggMap", omit(vp.aggMap))
    .set("columnColors", colors)
    .set("columnFormats", formats)
    .set("filterExp", mapFilterColumns(vp.filterExp, (c) => (keep(c) ? c : null))) as ViewParams;
}
