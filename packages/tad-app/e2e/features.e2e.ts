/*
 * Features from the GitHub issues: pivot labels in their column's format
 * (#268), median and percentiles (#297).
 */
import * as fs from "fs";
import * as path from "path";
import { expect, test } from "./fixtures";

test("pivot labels use the column's format (#268)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("reals.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "x,year,n\n0.30000000000000004,2024,1\n1.5,2025,2\n0.30000000000000004,2024,3\n");
  const { grid, controls } = await openInTad(file);
  const shown = (await grid.cellText(0, 0)) ?? ""; // x as the column shows it
  expect(shown).not.toContain("0000000");
  await controls.setPivot(["x"]);
  await grid.expectRowCount(2);
  await grid.expectCellText(0, 0, shown);
  // An integer key stays as it is, unless its column has a format of its own:
  await controls.setPivot(["year"]);
  await grid.expectCellText(0, 0, "2024");
});

test("median and percentiles in pivot rows (#297)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("pcts.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // (Real values: an integer column's averages and percentiles show as whole numbers.)
  fs.writeFileSync(file, "k,v\na,1.5\na,2.5\na,4.0\na,10.5\nb,5.5\n");
  const { grid, controls } = await openInTad(file);
  await controls.setPivot(["k"]);
  const v = await grid.columnIndex("v");
  const value = async () => Number(((await grid.cellText(v, 0)) ?? "").replace(/,/g, ""));
  await controls.setAggregation("v", "median");
  await expect.poll(value).toBeCloseTo(3.25, 2);
  await controls.setAggregation("v", "p75");
  await expect.poll(value).toBeCloseTo(5.625, 1);
});
