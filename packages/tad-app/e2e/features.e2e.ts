/*
 * Features from the GitHub issues: pivot labels in their column's format
 * (#268), median and percentiles (#297), long text (#92), the selection's
 * rows (#300), numbers in the region's format (#175), dark mode (#159).
 */
import * as fs from "fs";
import * as path from "path";
import { PARQUET_FILE, testFile } from "./test-data";
import { DomGrid } from "./dom-grid";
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

test("a cut-off cell shows all its text in a tooltip (#92)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("survey.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const long = "I liked it, mostly. " + "The longer answer goes on and on. ".repeat(20);
  fs.writeFileSync(file, `id,answer\n1,"${long}"\n2,short\n`);
  const { grid } = await openInTad(file);
  const dom = grid as DomGrid;
  const answer = await grid.columnIndex("answer");
  await dom.cell(answer, 0).hover();
  await expect(dom.cell(answer, 0)).toHaveAttribute("title", long);
  // A cell that fits has none:
  await dom.cell(answer, 1).hover();
  await expect(dom.cell(answer, 1)).not.toHaveAttribute("title");
});

test("the selection's rows are tinted across the grid (#300)", async ({ openInTad }) => {
  const { grid, page } = await openInTad(testFile(PARQUET_FILE));
  const dom = grid as DomGrid;
  await dom.clickCell(0, 2);
  await page.keyboard.press("Shift+ArrowDown");
  const rowOf = (r: number) => page.locator(`.tad-grid-row[data-row="${r}"]`);
  await expect(rowOf(2)).toHaveClass(/tad-grid-row-insel/);
  await expect(rowOf(3)).toHaveClass(/tad-grid-row-insel/);
  await expect(rowOf(1)).not.toHaveClass(/tad-grid-row-insel/);
  await expect(rowOf(4)).not.toHaveClass(/tad-grid-row-insel/);
});

test("numbers use the region's separators (#175)", async ({ openInTad }) => {
  const { grid } = await openInTad(testFile(PARQUET_FILE), { env: { TAD_NUMBER_LOCALE: "pt-BR" } });
  const revenue = await grid.columnIndex("revenue");
  await grid.expectCellText(revenue, 1, "4.351,32"); // 4,351.32 in en-US
});

test("follows the system's dark appearance (#159)", async ({ openInTad }) => {
  const { page } = await openInTad(testFile(PARQUET_FILE));
  // (Playwright emulates the page's colour scheme, which stands in for the system's.)
  const gridBg = () => page.locator(".tad-grid").evaluate((el) => getComputedStyle(el).getPropertyValue("--tad-grid-bg").trim());
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/tad-dark/);
  await expect.poll(gridBg).toBe("#22201e");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).not.toHaveClass(/tad-dark/);
  await expect.poll(gridBg).not.toBe("#22201e");
});
