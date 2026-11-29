/*
 * Aggregation functions as the UI names and lists them (the settings card,
 * the header menus, the toasts).
 */
import { AggFn, aggFns, ColumnType } from "reltab";

/** An aggregation function's name, as the menus show it. */
export const aggLabel = (fn: AggFn) =>
  fn === "null"
    ? "None"
    : fn === "countDistinct"
    ? "Distinct"
    : fn.charAt(0).toUpperCase() + fn.slice(1);

/** What an aggregation function does, for its tooltip. */
export const aggTitle = (fn: AggFn): string | undefined =>
  ({
    sum: "The total",
    avg: "The average",
    median: "The middle value: half are at or below it",
    p75: "75% of the values are at or below it",
    p95: "95% of the values are at or below it",
    p99: "99% of the values are at or below it",
    min: "The smallest value",
    max: "The largest value",
    count: "How many values there are",
    countDistinct: "How many different values there are",
    uniq: "The value, when every row has the same one",
    null: "Nothing, in pivot rows",
  } as Partial<Record<AggFn, string>>)[fn];

export const AGG_ORDER: AggFn[] = [
  "sum",
  "avg",
  "median",
  "min",
  "max",
  "p75",
  "p95",
  "p99",
  "count",
  "countDistinct",
  "uniq",
  "null",
];

/** Aggregation functions in the mock-up's order. */
export const inAggOrder = (fns: AggFn[]): AggFn[] => [
  ...AGG_ORDER.filter((fn) => fns.includes(fn)),
  ...fns.filter((fn) => !AGG_ORDER.includes(fn)),
];

/** A column type's aggregation functions, in the mock-up's order. */
export const aggChoices = (ct: ColumnType): AggFn[] => inAggOrder(aggFns(ct));
