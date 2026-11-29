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
