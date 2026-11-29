/*
 * Colours by value (doc/direct-plan.md, phase 2), as in the mock-up: the
 * palettes, the colour of a value in its level's range, the text colour on
 * it, and the swatches' and legends' gradients.
 *
 * The palettes are ColorBrewer ramps. Sequential ones skip the near-white and
 * the darkest steps; diverging ones keep a grey middle.
 */
import * as reltab from "reltab";
import type { ColorSettings, ViewParams } from "./ViewParams";

export interface Palette {
  id: string;
  name: string;
  /** Sequential (low to high), or diverging (either side of a centre). */
  kind: "seq" | "div";
  /** The ramp's colours, low to high, as hex without the "#". */
  stops: string[];
  /** A diverging palette's ends, low and high, in words. */
  ends?: [string, string];
}

export const PALETTES: Palette[] = [
  { id: "blues", name: "Blues", kind: "seq", stops: ["deebf7", "c6dbef", "9ecae1", "6baed6", "4292c6", "2171b5", "08519c"] },
  { id: "greens", name: "Greens", kind: "seq", stops: ["e5f5e0", "c7e9c0", "a1d99b", "74c476", "41ab5d", "238b45", "006d2c"] },
  { id: "oranges", name: "Oranges", kind: "seq", stops: ["fee6ce", "fdd0a2", "fdae6b", "fd8d3c", "f16913", "d94801", "a63603"] },
  { id: "purples", name: "Purples", kind: "seq", stops: ["efedf5", "dadaeb", "bcbddc", "9e9ac8", "807dba", "6a51a3", "54278f"] },
  { id: "ylgnbu", name: "Yellow to blue", kind: "seq", stops: ["edf8b1", "c7e9b4", "7fcdbb", "41b6c4", "1d91c0", "225ea8", "253494"] },
  {
    id: "rdbu",
    name: "Red to blue",
    kind: "div",
    ends: ["red", "blue"],
    stops: ["b2182b", "d6604d", "f4a582", "fddbc7", "f7f7f7", "d1e5f0", "92c5de", "4393c3", "2166ac"],
  },
  {
    id: "puor",
    name: "Orange to purple",
    kind: "div",
    ends: ["orange", "purple"],
    stops: ["b35806", "e08214", "fdb863", "fee0b6", "f7f7f7", "d8daeb", "b2abd2", "8073ac", "542788"],
  },
];

const BY_ID: Record<string, Palette> = Object.fromEntries(PALETTES.map((p) => [p.id, p]));

export const paletteById = (id: string | undefined): Palette | undefined =>
  id === undefined ? undefined : BY_ID[id];

/**
 * The column kinds that can be coloured by their own values, and can colour
 * other columns. A column of any other kind can be coloured by one of these.
 */
export const COLOR_KINDS: reltab.ColumnKind[] = ["integer", "real"];

export const colorable = (kind: reltab.ColumnKind) => COLOR_KINDS.includes(kind);

/** The number columns that can colour column `cid` (all but itself). */
export const colorSources = (schema: reltab.Schema, cid: string): string[] =>
  schema.columns.filter((c) => c !== cid && colorable(schema.columnType(c).kind));

/**
 * The column whose values colour `cid`, when it isn't a number and none has
 * been chosen: the sorted number column, or else the first shown one, or
 * else the first number column (null if there's none).
 */
export const defaultColorSource = (vp: ViewParams, schema: reltab.Schema, cid: string): string | null => {
  const ok = (c: string) => c !== cid && schema.columnIndex(c) != null && colorable(schema.columnType(c).kind);
  const sorted = vp.sortKey.map(([c]) => c).find(ok);
  if (sorted !== undefined) {
    return sorted;
  }
  return vp.displayColumns.find(ok) ?? vp.values.find(ok) ?? schema.columns.find(ok) ?? null;
};

/** Whether column `cid` can be coloured: by its own values, or (any other kind) by a number column's. */
export const canColor = (schema: reltab.Schema, cid: string): boolean =>
  schema.columnIndex(cid) != null && (colorable(schema.columnType(cid).kind) || colorSources(schema, cid).length > 0);

/** Each kind's palette until one is chosen (as in the mock-up). */
export const KIND_PALETTES: Partial<Record<reltab.ColumnKind, string>> = {
  integer: "greens",
  real: "blues",
};

/** How a column is coloured, its own settings over its type default's. */
export interface ColorSpec {
  palette: Palette;
  reversed: boolean;
  center: "zero" | "mean";
  /** Another number column whose values set the colours, or null for the column's own. */
  by: string | null;
}

/**
 * How a column of `kind` is coloured, from its own settings over its type
 * default's (each field on its own), or null if it isn't. (Only number kinds
 * have type defaults for colours: another kind is coloured by its own
 * settings, and only by another column: see columnColors.)
 */
export const resolveColors = (
  kind: reltab.ColumnKind,
  own: ColorSettings | undefined,
  def: ColorSettings | undefined
): ColorSpec | null => {
  if (!colorable(kind)) {
    def = undefined;
  }
  const on = own?.on ?? def?.on ?? false;
  const palette = paletteById(own?.palette ?? def?.palette ?? KIND_PALETTES[kind] ?? "blues");
  if (!on || palette === undefined) {
    return null;
  }
  return {
    palette,
    reversed: own?.reversed ?? def?.reversed ?? false,
    center: own?.center ?? def?.center ?? "zero",
    by: null,
  };
};

/** How column `cid` is coloured in a view, or null if it isn't. */
export const columnColors = (
  vp: ViewParams,
  schema: reltab.Schema,
  cid: string
): ColorSpec | null => {
  if (schema.columnIndex(cid) == null) {
    return null;
  }
  const kind = schema.columnType(cid).kind;
  const spec = resolveColors(kind, vp.columnColors[cid], vp.defaultColors[kind]);
  if (spec === null) {
    return null;
  }
  // Coloured by another column: a number column of the table. If it's gone,
  // a number column's own values set the colours, and another kind's aren't
  // coloured.
  const by = vp.columnColors[cid]?.by;
  const ok = by !== undefined && by !== cid && schema.columnIndex(by) != null && colorable(schema.columnType(by).kind);
  return ok ? { ...spec, by: by! } : colorable(kind) ? spec : null;
};

/** The settings a kind's columns start with: the type default, with its palette. */
export const defaultColorSettings = (vp: ViewParams, kind: reltab.ColumnKind): Required<Pick<ColorSettings, "on" | "palette" | "reversed" | "center">> => {
  const d = vp.defaultColors[kind] ?? {};
  return {
    on: d.on ?? false,
    palette: d.palette ?? KIND_PALETTES[kind] ?? "blues",
    reversed: d.reversed ?? false,
    center: d.center ?? "zero",
  };
};

/** The range of the values at one level of the tree (see aggtree's LevelStats). */
export interface ValueRange {
  lo: number | null;
  hi: number | null;
  mean: number | null;
}

export interface CellColor {
  /** The background, as CSS. */
  bg: string;
  /** Dark enough to need white text. */
  dark: boolean;
}

const rgbOf = (h: string) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));

const linear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};

/** The ramp's colour at t (0 to 1), and whether it needs white text. */
export const rampColor = (stops: string[], t: number): CellColor => {
  const n = stops.length - 1;
  const x = Math.max(0, Math.min(1, t)) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const f = x - i;
  const a = rgbOf(stops[i]);
  const b = rgbOf(stops[i + 1]);
  const c = a.map((v, j) => Math.round(v + (b[j] - v) * f));
  const y = 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
  return { bg: "#" + c.map((v) => v.toString(16).padStart(2, "0")).join(""), dark: y < 0.36 };
};

/** The text colour on a cell colour (the light one is the grid's own text colour, in light mode). */
export const textOn = (c: CellColor) => (c.dark ? "#ffffff" : "#1c1917");

const toNumber = (v: any): number | null =>
  typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null;

/**
 * Where value `v` falls in `range`, from 0 to 1, as `spec` colours it (a
 * diverging palette's middle is its centre), or null if it has no colour: no
 * value, or a range with nowhere to go.
 */
export const rampPosition = (spec: ColorSpec, value: any, range: ValueRange | null | undefined): number | null => {
  const v = toNumber(value);
  if (v === null || !isFinite(v) || range == null || range.lo === null || range.hi === null) {
    return null;
  }
  let t: number;
  if (spec.palette.kind === "div") {
    const mid = spec.center === "mean" ? range.mean ?? 0 : 0;
    const arm = Math.max(Math.abs(range.hi - mid), Math.abs(range.lo - mid));
    if (!arm) {
      return null;
    }
    t = 0.5 + (v - mid) / (2 * arm);
  } else {
    if (range.hi === range.lo) {
      return null;
    }
    t = (v - range.lo) / (range.hi - range.lo);
  }
  if (spec.reversed) {
    t = 1 - t;
  }
  return Math.max(0, Math.min(1, t));
};

/** A value's cell colour, or null if it has none (see rampPosition). */
export const colorFor = (spec: ColorSpec, value: any, range: ValueRange | null | undefined): CellColor | null => {
  const t = rampPosition(spec, value, range);
  return t === null ? null : rampColor(spec.palette.stops, t);
};

/** The palette's colours, low to high (or high to low, reversed), as a CSS gradient. */
export const gradientCss = (palette: Palette, reversed = false): string => {
  const stops = reversed ? [...palette.stops].reverse() : palette.stops;
  return `linear-gradient(90deg, ${stops.map((s) => "#" + s).join(", ")})`;
};

/** What the colours mean, in words: "Darker is higher", "Red below zero, blue above". */
export const colorWords = (spec: ColorSpec): string => {
  const p = spec.palette;
  if (p.kind === "seq" || !p.ends) {
    return spec.reversed ? "Darker is lower" : "Darker is higher";
  }
  const [lo, hi] = spec.reversed ? [p.ends[1], p.ends[0]] : p.ends;
  return `${lo.charAt(0).toUpperCase() + lo.slice(1)} below ${spec.center === "mean" ? "the average" : "zero"}, ${hi} above`;
};

/** The words for low → high, for one direction of a palette: "Darker for higher values". */
export const directionTitle = (palette: Palette, reversed: boolean): string => {
  if (palette.kind === "seq" || !palette.ends) {
    return `Darker for ${reversed ? "lower" : "higher"} values`;
  }
  const hi = reversed ? palette.ends[0] : palette.ends[1];
  return `${hi.charAt(0).toUpperCase() + hi.slice(1)} for higher values`;
};

/**
 * A coloured column, as the grid draws it: its cells' colours, from each
 * row's level's range, its legend, and its histogram bars' colours.
 */
export interface ColumnColoring {
  /** A cell's colours, for its value at the row's depth (0, the totals row: none). */
  cell(value: any, depth: number): CellColor | null;
  /**
   * Coloured by another column: its name, and the row's field with its value
   * (for a column pivot's column, the source's column for the same key).
   * Null for the column's own values.
   */
  by: string | null;
  source: string | null;
  /** The source's value as its cells show it (for the tooltip). */
  sourceText(value: any): string;
  /** The "by X" tag's tooltip. */
  byTitle: string;
  /** The legend under the header: the gradient, and what it means. */
  gradient: string;
  legendTitle: string;
  /** A histogram bar's colour, for the value at its middle (among the leaf rows). */
  bar(value: number): string | null;
}

/** A level's range, as numbers (aggtree's LevelStats), or null. */
type StatsByDepth = { [depth: number]: { [cid: string]: ValueRange } } | null | undefined;

/**
 * The ranges of a column pivot's value v other than its keys' (which are
 * under v itself): as each row level has a range of its own, so do v's
 * subtotals (one for each level of them: `len` is their keys' length) and
 * its totals.
 */
export const subtotalRangeId = (v: string, len: number) => `${v}\u0000sub${len}`;
export const totalRangeId = (v: string) => `${v}\u0000tot`;

/** Where a coloured column's ranges are, if not under its id (see columnColoring). */
export interface RangeOptions {
  /** The id its ranges are under (as subtotalRangeId). */
  rangeId?: string;
  /** It's coloured in the totals row too (a column pivot's keys and subtotals, across the row). */
  totalRow?: boolean;
  /** Every depth takes this depth's range (a pivot's labels by their own keys: the leaf rows' range). */
  fixedDepth?: number;
}

/**
 * How the grid colours column `cid`, given the ranges of its values at each
 * depth on screen (see QueryView's levelStats), or null if it isn't coloured.
 * `format` shows a value as the column's cells do (for the legend's range);
 * coloured by another column, it's that column's format, and the ranges are
 * that column's values.
 */
export const columnColoring = (
  spec: ColorSpec | null,
  cid: string,
  stats: StatsByDepth,
  nPivots: number,
  format: (v: any) => string | null | undefined,
  /** Coloured by another column, which isn't shown. */
  sourceHidden = false,
  opts: RangeOptions = {}
): ColumnColoring | null => {
  if (spec === null) {
    return null;
  }
  const rangeId = opts.rangeId ?? cid;
  const range = (depth: number) => stats?.[opts.fixedDepth ?? depth]?.[rangeId] ?? null;
  const top = range(1);
  const leaf = range(nPivots + 1);
  const fromTo = top && top.lo !== null && top.hi !== null ? `${format(top.lo) ?? top.lo} to ${format(top.hi) ?? top.hi}` : "";
  const span = fromTo ? ", " + fromTo : "";
  return {
    byTitle:
      spec.by === null
        ? ""
        : `The colors show ${spec.by}${sourceHidden ? " (hidden as a column)" : ""}, not ${cid}. ` +
          colorWords(spec) +
          (fromTo ? "; " + fromTo : "") +
          ". Hover a cell for both values",
    cell: (value, depth) => (depth > 0 || opts.totalRow ? colorFor(spec, value, range(depth)) : null),
    by: spec.by,
    source: spec.by,
    sourceText: (v) => (v == null ? "NULL" : format(v) ?? String(v)),
    gradient: gradientCss(spec.palette, spec.reversed),
    legendTitle:
      `Colored by ${spec.by ?? "value"}${span}` +
      (nPivots > 0 ? " in the top level. Each level has its own range." : "."),
    // (A histogram shows the column's own values, so it isn't coloured by another's.)
    bar: (value) => (spec.by !== null ? null : colorFor(spec, value, leaf)?.bg ?? null),
  };
};
