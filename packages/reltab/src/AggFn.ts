/**
 * Aggregation functions.
 *
 */

// We'll eventually want to turn this into a richer type like ColumnType, but let's
// stick with the simple enum for now:
// We'll add "nullstr" here, but don't expect it to show up in any UI; generated
// during toSql elaboration step.
export type AggFn =
  | "avg"
  | "median"
  | "p75"
  | "p95"
  | "p99"
  | "count"
  | "min"
  | "max"
  | "sum"
  | "uniq"
  | "countDistinct"
  | "null"
  | "nullstr";

// "uniq" gives the group's value when every row has the same one, and NULL
// otherwise; "countDistinct" is the number of distinct (non-NULL) values.
// "median" and "p75", "p95", "p99" are percentiles, interpolated (#297).

/** The fraction a percentile aggregation is at, or null for the others. */
export const aggQuantile = (fn: AggFn): number | null =>
  ({ median: 0.5, p75: 0.75, p95: 0.95, p99: 0.99 } as Partial<Record<AggFn, number>>)[fn] ?? null;
export const basicAggFns: AggFn[] = ["min", "max", "uniq", "countDistinct", "null"];
export const numericAggFns: AggFn[] = [
  "avg",
  "median",
  "p75",
  "p95",
  "p99",
  "count",
  "min",
  "max",
  "sum",
  "uniq",
  "countDistinct",
  "null",
];

/**
 * The kind of value an aggregation gives, when it isn't the kind of the column
 * it aggregates: averages are real, and counts are integers.
 */
export const aggResultKind = (fn: AggFn): "real" | "integer" | null => {
  switch (fn) {
    case "avg":
    case "median":
    case "p75":
    case "p95":
    case "p99":
      return "real";
    case "count":
    case "countDistinct":
      return "integer";
    default:
      return null;
  }
};

/**
 * An aggregate formula (doc/direct-plan.md, phase 6): SQL over its inputs'
 * aggregates, such as sum(Profit) / sum(Sales), in a groupBy. In `sql`,
 * aggSlot(i) marks where the i-th input's aggregate goes; it's checked as a
 * calculated column's SQL is, with the slots as NULLs.
 */
export interface AggFormula {
  expType: "AggFormula";
  sql: string;
  /** Each input: its aggregation and its column. */
  inputs: [AggFn, string][];
  /** The SQL type name of the result. */
  sqlType: string;
}

/** Where the i-th input's aggregate goes in an AggFormula's SQL. (A NUL can't be in a checked expression.) */
export const aggSlot = (i: number): string => `\u0000${i}\u0000`;

const SLOT_RE = /\u0000(\d+)\u0000/g;

/** An aggregate formula's SQL, with each slot replaced by `f(i)`. */
export const fillAggSlots = (sql: string, f: (i: number) => string): string =>
  sql.replace(SLOT_RE, (_, i) => f(Number(i)));

export const aggFormula = (sql: string, inputs: [AggFn, string][], sqlType: string): AggFormula => ({
  expType: "AggFormula",
  sql,
  inputs,
  sqlType,
});


/** An aggregation of one column, as a formula (its aggregate alone). */
export const aggAsFormula = (fn: AggFn, cid: string, sqlType: string): AggFormula =>
  aggFormula(aggSlot(0), [[fn, cid]], sqlType);

/**
 * Two formulas combined by `f`, which gets each one's SQL (in parentheses)
 * and gives the result's: b's slots follow a's.
 */
export const combineAggFormulas = (
  a: AggFormula,
  b: AggFormula,
  f: (x: string, y: string) => string,
  sqlType: string
): AggFormula => {
  const n = a.inputs.length;
  const bSql = fillAggSlots(b.sql, (i) => aggSlot(i + n));
  return aggFormula(f(`(${a.sql})`, `(${bSql})`), [...a.inputs, ...b.inputs], sqlType);
};
