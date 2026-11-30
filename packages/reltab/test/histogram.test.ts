/*
 * Column histograms' bins: as wide as a round step, so that their edges, which
 * a filter picked from the bars uses, are round numbers.
 */
// (reltab first: its modules import each other, in this order.)
import "../src/reltab";
import { binsForColumn, columnHistogramQuery } from "../src/histogram";
import { tableQuery } from "../src/QueryExp";
import { DuckDBDialect } from "../src/dialectRegistry";
import { NumericSummaryStats } from "../src/ColumnStats";

const stats = (min: number, max: number, count: number): NumericSummaryStats => ({
  statsType: "numeric",
  min,
  max,
  approxUnique: 0,
  count,
  pctNull: 0,
});

const bins = (min: number, max: number, count: number) => {
  const q = columnHistogramQuery(
    tableQuery("t"),
    "x",
    DuckDBDialect.columnTypes["DOUBLE"],
    stats(min, max, count)
  )!;
  const edges = [];
  for (let i = 0; i <= q.binCount; i++) {
    edges.push(q.niceMinVal + i * q.binWidth);
  }
  return { ...q, edges };
};

/** Whether n is a whole number of steps, as decimals go. */
const isMultiple = (n: number, step: number) => Math.abs(n / step - Math.round(n / step)) < 1e-9;

test("bins are a round width, and cover the range", () => {
  // 2,000,000 rows from 2 to 27.84 (the shipping costs of the website's video):
  // 23 bins of 1.1304… before.
  const b = bins(2, 27.84, 2_000_000);
  expect(b.binWidth).toBe(1);
  expect(b.niceMinVal).toBe(2);
  expect(b.niceMaxVal).toBe(28);
  expect(b.binCount).toBe(26);
  expect(b.edges[7]).toBe(9);
});

test.each([
  [0.013, 0.987, 100],
  [-41.5, 1234.25, 5000],
  [0.5, 0.5004, 1000],
  [1e6, 9.9e6, 50_000_000],
  [-3, 3, 30],
])("from %p to %p over %p rows: round edges, about as many bins as asked for", (min, max, count) => {
  const b = bins(min, max, count);
  const step = b.binWidth;
  const mantissa = step / Math.pow(10, Math.floor(Math.log10(step)));
  expect([1, 2, 5, 10].some((m) => Math.abs(mantissa - m) < 1e-9)).toBe(true);
  expect(isMultiple(b.niceMinVal, step)).toBe(true);
  expect(b.niceMinVal).toBeLessThanOrEqual(min);
  expect(b.niceMaxVal).toBeGreaterThanOrEqual(max);
  expect(Math.abs(b.niceMinVal + b.binCount * step - b.niceMaxVal)).toBeLessThan(step * 1e-9);
  const asked = binsForColumn(stats(min, max, count));
  expect(b.binCount).toBeGreaterThanOrEqual(Math.floor(asked / 2));
  expect(b.binCount).toBeLessThanOrEqual(asked * 2 + 2);
});
