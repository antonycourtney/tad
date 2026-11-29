/*
 * Aggregation functions as the UI names and lists them (the settings card,
 * the header menus, the toasts).
 */
import { AggFn, aggFns, ColumnType, Schema } from "reltab";
import type { ShowAs } from "aggtree";
import type { ViewParams } from "../../ViewParams";

/**
 * How a column is aggregated, as the view has it: an aggregation function,
 * or for a calculated column, "Of the totals" (phase 6): its formula worked
 * out from its inputs' totals (see calcColumns.ts's totalsFormula).
 */
export type ViewAgg = AggFn | "ofTotals";

/** An aggregation function's name, as the menus show it. */
export const aggLabel = (fn: ViewAgg) =>
  fn === "null"
    ? "None"
    : fn === "countDistinct"
    ? "Distinct"
    : fn === "ofTotals"
    ? "Of the totals"
    : fn.charAt(0).toUpperCase() + fn.slice(1);

/** An aggregation's name in a tag or a chip, where there's less room ("Of totals"). */
export const aggShortLabel = (fn: ViewAgg) => (fn === "ofTotals" ? "Of totals" : aggLabel(fn));

/** What an aggregation function does, for its tooltip. */
export const aggTitle = (fn: ViewAgg): string | undefined =>
  ({
    ofTotals: "The formula, worked out from its inputs’ totals",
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
  } as Partial<Record<ViewAgg, string>>)[fn];

export const AGG_ORDER: ViewAgg[] = [
  "sum",
  "avg",
  "ofTotals",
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
export const inAggOrder = <T extends ViewAgg>(fns: T[]): T[] => [
  ...(AGG_ORDER as T[]).filter((fn) => fns.includes(fn)),
  ...fns.filter((fn) => !AGG_ORDER.includes(fn)),
];

/** A column type's aggregation functions, in the mock-up's order. */
export const aggChoices = (ct: ColumnType): AggFn[] => inAggOrder(aggFns(ct));

/** Column `cid`'s aggregations: its type's, and Of the totals if it's a formula of numbers. */
export const columnAggChoices = (vp: ViewParams, schema: Schema, cid: string): ViewAgg[] =>
  inAggOrder<ViewAgg>([...aggChoices(schema.columnType(cid)), ...(vp.totalsFormula(schema, cid) !== null ? ["ofTotals" as const] : [])]);

/** The aggregations any of `cs` can take. */
export const columnsAggChoices = (vp: ViewParams, schema: Schema, cs: readonly string[]): ViewAgg[] =>
  inAggOrder(Array.from(new Set(cs.flatMap((c) => columnAggChoices(vp, schema, c)))));

/** An aggregation's tooltip for column `cid`: Of the totals gives the formula. */
export const aggTitleFor = (vp: ViewParams, schema: Schema, cid: string, fn: ViewAgg): string | undefined =>
  fn === "ofTotals" ? formulaNote(vp, schema, cid) ?? aggTitle(fn) : aggTitle(fn);

/** Of the totals' formula for `cid`, as the menus show it beside the choice: "= sum(Profit) / sum(Sales)". */
export const formulaNote = (vp: ViewParams, schema: Schema, cid: string): string | null => {
  const f = vp.totalsFormula(schema, cid);
  return f !== null ? "= " + f.display : null;
};

/** How a column pivot's value shows, as its menu and block title say it. */
export const showAsLabel = (how: ShowAs): string =>
  how === "change" ? "Change" : how === "pctChange" ? "% change" : "Values";

export const SHOW_AS: { how: ShowAs; label: string; title: string }[] = [
  { how: "value", label: "Values", title: "Each key’s value" },
  {
    how: "change",
    label: "Change from the previous",
    title: "Each key’s value less the one before it (the first key’s is blank; the total stays a total)",
  },
  {
    how: "pctChange",
    label: "% change from the previous",
    title: "The change from the key before, as a percentage of that one (the first key’s is blank)",
  },
];
