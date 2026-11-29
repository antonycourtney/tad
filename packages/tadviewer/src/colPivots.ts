/*
 * Column pivots in the viewer (doc/direct-plan.md, phase 4): what the view
 * spreads, the cap on keys, and the stacked header's cells, as the mock-up's
 * Scene-Stacked and Direct-Pivot boards have them.
 */
import * as reltab from "reltab";
import * as aggtree from "aggtree";
import type { LevelStats, PivotKey, SpreadColumn, SpreadOptions } from "aggtree";
import { ViewParams } from "./ViewParams";
import { aggLabel, showAsLabel } from "./components/ui/aggs";

/** How many keys get columns, at first (as in the mock-up). */
export const CP_CAP = 24;
/** How many with "Show all". */
export const CP_MAX = 200;

/** The view's column pivot, as the last query found it. */
export interface Spread {
  colPivot: string[];
  values: string[];
  keys: PivotKey[];
  /** How many keys there are (more than keys.length when they're capped). */
  total: number;
  /** The values' columns, as shown. */
  columns: SpreadColumn[];
  /** Key and subtotal columns of other columns that colour values (phase 5), not shown. */
  sources: SpreadColumn[];
  /**
   * A value's key or subtotal column → the column, for the same key, of the
   * column that colours it. (A value's total is the value itself, and its
   * source's is the source.)
   */
  sourceOf: { [id: string]: string };
}

/**
 * The spread of a column pivot: the values' columns, and, not shown, the key
 * columns of the columns that colour them (`colorBy[v]`, if another column
 * colours value v), so that a cell's colour comes from the same key.
 */
export const makeSpread = (
  colPivot: string[],
  values: string[],
  colorBy: { [v: string]: string },
  keys: PivotKey[],
  total: number,
  opts: SpreadOptions
): Spread => {
  const extra = [...new Set(Object.values(colorBy))].filter((s) => !values.includes(s) && !colPivot.includes(s));
  const all = aggtree.spreadColumns([...values, ...extra], colPivot, keys, opts);
  const columns = all.filter((sc) => values.includes(sc.value));
  const sources = all.filter((sc) => !values.includes(sc.value) && sc.kind !== "tot");
  const bySortId = new Map(all.map((sc) => [sc.sortId, sc.id]));
  const sourceOf: { [id: string]: string } = {};
  for (const sc of columns) {
    const by = colorBy[sc.value];
    // (A total's source is the source itself.)
    const id = by !== undefined && sc.kind !== "tot" ? bySortId.get(aggtree.spreadSortId(by, sc.kind, sc.key)) : undefined;
    if (id !== undefined) {
      sourceOf[sc.id] = id;
    }
  }
  return { colPivot, values, keys, total, columns, sources, sourceOf };
};

/** The column pivot's columns and values that the table has. */
export const crosstabOf = (vp: ViewParams, schema: reltab.Schema): { colPivot: string[]; values: string[] } | null => {
  const has = (c: string) => schema.columns.includes(c);
  const colPivot = vp.colPivot.filter(has);
  const values = vp.values.filter((v) => has(v) && !colPivot.includes(v));
  return colPivot.length > 0 && values.length > 0 ? { colPivot, values } : null;
};

export const spreadOptions = (vp: ViewParams): SpreadOptions => ({
  subtotals: vp.colPivotOptions.subtotals && vp.colPivot.length > 1,
  totals: vp.colPivotOptions.totals,
  valuesBelow: vp.colPivotOptions.valuesAt === "bottom",
});

/** The schema with the spread's columns (each typed as its value). */
export const spreadSchema = (schema: reltab.Schema, columns: SpreadColumn[]): reltab.Schema =>
  columns
    .filter((sc) => sc.kind !== "tot")
    .reduce(
      (s, sc) => s.extend(sc.id, { ...schema.columnMetadata[sc.value], displayName: sc.id }),
      schema
    );

/**
 * The sort key for the query: spread columns' sort ids become their ids;
 * ones for keys that aren't shown are left out.
 */
export const spreadSortKey = (sortKey: [string, boolean][], columns: SpreadColumn[]): [string, boolean][] =>
  sortKey.flatMap(([id, asc]): [string, boolean][] => {
    const sc = columns.find((c) => c.sortId === id);
    if (sc !== undefined) {
      return [[sc.id, asc]];
    }
    return aggtree.sortIdValue(id) !== null ? [] : [[id, asc]];
  });

/** One range for a value's key columns (colours by value: query layer §4). */
export const combineStats = (ss: LevelStats[]): LevelStats => {
  let lo: number | null = null;
  let hi: number | null = null;
  let sum = 0;
  let count = 0;
  for (const s of ss) {
    if (s.lo !== null && (lo === null || s.lo < lo)) {
      lo = s.lo;
    }
    if (s.hi !== null && (hi === null || s.hi > hi)) {
      hi = s.hi;
    }
    if (s.mean !== null && s.count > 0) {
      sum += s.mean * s.count;
      count += s.count;
    }
  }
  return { lo, hi, mean: count > 0 ? sum / count : null, count };
};

// --- The stacked header ---

/** A cell of the stacked header, over the spread's columns from..to (grid column ids). */
export interface StackedCell {
  from: string;
  to: string;
  /** The header row it starts in (0 is the top), and how many rows it takes. */
  row: number;
  rows: number;
  label: string;
  /** A column's own header cell (the bottom of its path): it sorts. */
  leaf: boolean;
  /** A value's name (rather than a key's). */
  value: boolean;
  /** For a value's block (the values above): how it's combined ("Sum"), if the names show it. */
  agg: string;
  /** A subtotal's or the total's. */
  total: boolean;
  /** The value column, for a value's cell (its menu) and a leaf (what it shows). */
  column: string;
  /** For a leaf: its sort id; for a value's block cell, the value's. */
  sortId: string | null;
  /** The tooltip. */
  title: string;
}

export interface StackedHeader {
  /** Header rows: one for each column pivot column, and one for the values. */
  rows: number;
  cells: StackedCell[];
  /** Each spread column's sort id, by its id. */
  sortIds: { [id: string]: string };
  /** Each spread column's value column, by its id. */
  valueOf: { [id: string]: string };
  /** What each spread column shows, in words ("revenue in 2026-Q1", "revenue, the total"), by its id. */
  names: { [id: string]: string };
  /** The columns to be shown as totals (plain, not coloured). */
  totals: string[];
  /** The last column of each value's block (or each key's, with the values below), for its edge. */
  blockEnds: string[];
}

interface Seg {
  tok: string;
  label: string;
  value?: boolean;
  total?: boolean;
  agg?: string;
}

/**
 * The stacked header for a spread, as the mock-up's gridCells: each column's
 * path is its value and its key's parts (the value first, or with the values
 * below, last). Neighbours with the same path so far share a cell; a
 * subtotal's or total's cell reaches down over the rows it has no parts for.
 * `keyText(i, v)` shows a part of a key; `valueName(v)`, a value's name, and
 * `aggTag(v)` how it's combined, if the names show that ("" if not).
 */
export const stackedHeader = (
  spread: Spread,
  below: boolean,
  keyText: (level: number, v: reltab.Scalar) => string,
  valueName: (v: string) => string,
  aggTag: (v: string) => string = () => "",
  /** How a value's key columns show it, if not as it is ("% change"), for their descriptions. */
  showAsTag: (v: string) => string = () => ""
): StackedHeader => {
  const nDims = spread.colPivot.length;
  const valuesBelow = below && spread.values.length > 1;
  const segsFor = (sc: SpreadColumn): (Seg | null)[] => {
    const segs: (Seg | null)[] = [];
    for (let i = 0; i < nDims; i++) {
      if (sc.kind === "tot") {
        segs.push(i === 0 ? { tok: "Σ", label: "Total", total: true } : null);
      } else if (i < sc.key.length) {
        segs.push({ tok: "k" + JSON.stringify(sc.key[i]), label: keyText(i, sc.key[i]) });
      } else if (i === sc.key.length && sc.kind === "sub") {
        segs.push({ tok: "Σ", label: "Total", total: true });
      } else {
        segs.push(null);
      }
    }
    return segs;
  };
  const valSeg = (v: string): Seg => {
    const a = aggTag(v);
    // (A block's top shows the aggregation on its own; a value below, in its name.)
    return valuesBelow
      ? { tok: "v" + v, label: valueName(v) + (a ? " · " + a : ""), value: true }
      : { tok: "v" + v, label: valueName(v), value: true, agg: a };
  };
  const paths = spread.columns.map((sc) =>
    valuesBelow ? [...segsFor(sc), valSeg(sc.value)] : [valSeg(sc.value), ...segsFor(sc)]
  );
  const depth = nDims + 1;
  const cells: StackedCell[] = [];
  const cols = spread.columns;
  const pre = (j: number, lv: number) =>
    paths[j]
      .slice(0, lv + 1)
      .map((s) => (s ? s.tok : "~"))
      .join("|");
  const describe = (sc: SpreadColumn) =>
    valueName(sc.value) +
    (sc.kind === "tot"
      ? ", the total"
      : " in " +
        sc.key.map((k, i) => keyText(i, k)).join(" › ") +
        (sc.kind === "sub" ? " total" : "") +
        (showAsTag(sc.value) ? ", " + showAsTag(sc.value) : ""));
  for (let lv = 0; lv < depth; lv++) {
    let j = 0;
    while (j < cols.length) {
      const seg = paths[j][lv];
      if (!seg) {
        j++;
        continue;
      }
      const p = pre(j, lv);
      let k = j + 1;
      while (k < cols.length && paths[k][lv] && pre(k, lv) === p) {
        k++;
      }
      let span = 1;
      while (lv + span < depth && paths.slice(j, k).every((path) => !path[lv + span])) {
        span++;
      }
      const leaf = lv + span === depth && k === j + 1;
      const sc = cols[j];
      cells.push({
        from: sc.id,
        to: cols[k - 1].id,
        row: lv,
        rows: span,
        label: seg.label,
        leaf,
        value: !!seg.value,
        agg: seg.agg ?? "",
        total: !!seg.total,
        column: sc.value,
        sortId: leaf ? sc.sortId : seg.value ? sc.value : null,
        title: leaf ? "Sort by " + describe(sc) : seg.value ? valueName(sc.value) : seg.label,
      });
      j = k;
    }
  }
  const sortIds: { [id: string]: string } = {};
  const valueOf: { [id: string]: string } = {};
  const names: { [id: string]: string } = {};
  cols.forEach((sc) => {
    sortIds[sc.id] = sc.sortId;
    valueOf[sc.id] = sc.value;
    names[sc.id] = describe(sc);
  });
  const blockEnds = cols
    .filter((sc, i) => {
      const next = paths[i + 1];
      return next === undefined || (next[0]?.tok ?? "~") !== (paths[i][0]?.tok ?? "~");
    })
    .map((sc) => sc.id);
  return {
    rows: depth,
    cells,
    sortIds,
    valueOf,
    names,
    totals: cols.filter((sc) => sc.kind !== "key").map((sc) => sc.id),
    blockEnds,
  };
};

/** The stacked header for the view's spread, with its keys formatted as the view's columns are. */
export const viewStackedHeader = (
  spread: Spread,
  viewParams: ViewParams,
  baseSchema: reltab.Schema
): StackedHeader => {
  const opts = viewParams.colPivotOptions;
  const keyFormatters = spread.colPivot.map((c) => viewParams.getColumnFormatter(baseSchema, c));
  const keyText = (i: number, v: reltab.Scalar) => {
    if (v === null) {
      return "NULL";
    }
    const s = keyFormatters[i](v);
    return s == null || s === "" ? String(v) : String(s);
  };
  const valueName = (v: string) => opts.valueNames[v] || baseSchema.displayName(v);
  // (How a value shows, if not as it is, is in its title whatever aggInNames says: "Sales · Sum · % change".)
  const showAsTag = (v: string) => {
    const how = viewParams.showAs(v);
    return how === "value" ? "" : showAsLabel(how).toLowerCase();
  };
  const aggTag = (v: string) =>
    [opts.aggInNames ? aggLabel(viewParams.getAggFn(baseSchema, v)) : "", showAsTag(v)].filter((t) => t !== "").join(" · ");
  return stackedHeader(spread, opts.valuesAt === "bottom", keyText, valueName, aggTag, showAsTag);
};
