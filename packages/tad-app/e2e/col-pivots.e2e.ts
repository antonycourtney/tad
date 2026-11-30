/*
 * Column pivots (doc/direct-plan.md, phase 4): journeys 2, 4 and 6 of
 * doc/cujs.md on small tables, the stacked header, sorting by a pivoted
 * column, the header options, and the cap on how many keys get columns.
 */
import * as fs from "fs";
import { Locator, Page } from "@playwright/test";
import { NewUIControls, openNewColumn } from "./new-ui-controls";
import { DomGrid } from "./dom-grid";
import { expect, test } from "./fixtures";
import { tadFile } from "./test-data";

const sidebar = (page: Page) => page.getByRole("complementary", { name: "View settings" });
const button = (page: Page, name: string) => sidebar(page).getByRole("button", { name, exact: true });
const row = (page: Page, c: string) => sidebar(page).locator(`.tui-mrow[data-column="${c}"]`);
const shelf = (page: Page, name: string) => sidebar(page).getByRole("group", { name, exact: true });
const shelfOrder = (page: Page, name: string) =>
  shelf(page, name)
    .locator(".tui-shelfchip")
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.column));
const header = (page: Page, column: string) => page.locator(`.tad-grid-header-cell[data-col-id="${column}"]`);
/** The stacked header's leaf cells (the spread's columns), left to right, in view or not. */
const leafTitles = (grid: unknown) => (grid as DomGrid).leafTitles();
/** A cell, scrolled into view if its column isn't rendered (in a narrow window). */
const shownCell = async (grid: unknown, col: number, row: number) => {
  await (grid as DomGrid).revealColumn(col);
  return (grid as DomGrid).cell(col, row);
};
const groupTitles = (page: Page) => page.locator(".tad-grid-header-group").allTextContents();
const blockTitles = (page: Page) => page.locator(".tad-grid-header-block .tad-grid-header-title").allTextContents();

/** Drag one element onto another with the mouse, in small steps (as dnd-kit needs). */
const drag = async (page: Page, from: Locator, to: Locator) => {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(a.x + a.width / 2 + ((b.x - a.x) * i) / steps, a.y + a.height / 2 + ((b.y - a.y) * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(100);
};

/** Drag onto the end of a shelf (past its chips). */
const dragToEnd = async (page: Page, from: Locator, to: Locator) => {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  const [x, y] = [b.x + b.width - 8, b.y + b.height / 2];
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(a.x + a.width / 2 + ((x - a.x - a.width / 2) * i) / steps, a.y + a.height / 2 + ((y - a.y - a.height / 2) * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(100);
};

const num = (s: string | null) => Number((s ?? "").replace(/,/g, ""));

/** The text of row `r`'s cells in the spread's columns, by their ids. */
const rowValues = async (page: Page, grid: DomGrid, ids: string[], r: number): Promise<number[]> => {
  const out: number[] = [];
  for (const id of ids) {
    out.push(num(await grid.cellText(await grid.columnIndex(id), r)));
  }
  return out;
};

const writeCsv = (name: string, header: string[], rows: (string | number | null)[][]): string => {
  // (In the test's own folder: the shared one's list of files is tested.)
  const file = test.info().outputPath(name);
  const cell = (v: string | number | null) => (v === null ? "" : String(v));
  fs.writeFileSync(file, [header.join(","), ...rows.map((r) => r.map(cell).join(","))].join("\n") + "\n");
  return file;
};

// --- Journey 2: Titanic, who survived ---

const TITANIC: [number, number, number, string, number][] = [
  // PassengerId, Survived, Pclass, Sex, Fare
  [1, 0, 3, "male", 7.25],
  [2, 1, 1, "female", 71.28],
  [3, 1, 3, "female", 7.92],
  [4, 1, 1, "female", 53.1],
  [5, 0, 3, "male", 8.05],
  [6, 0, 3, "male", 8.46],
  [7, 0, 1, "male", 51.86],
  [8, 0, 3, "male", 21.08],
  [9, 1, 3, "female", 11.13],
  [10, 1, 2, "female", 30.07],
  [11, 0, 3, "female", 16.7],
  [12, 1, 1, "female", 26.55],
  [13, 0, 3, "male", 8.05],
  [14, 0, 3, "male", 31.27],
  [15, 0, 3, "female", 7.85],
  [16, 1, 2, "female", 16.0],
  [17, 0, 3, "male", 29.12],
  [18, 1, 2, "male", 13.0],
  [19, 0, 3, "female", 18.0],
  [20, 1, 3, "female", 7.22],
  [21, 0, 2, "male", 26.0],
  [22, 1, 2, "male", 13.0],
  [23, 1, 3, "female", 8.03],
  [24, 1, 1, "male", 35.5],
];

test("journey 2: Pclass down the side, Sex across the top, survival and passengers in each", async ({
  openInTad,
}) => {
  const file = writeCsv("titanic.csv", ["PassengerId", "Survived", "Pclass", "Sex", "Fare"], TITANIC);
  const { page, grid, controls } = await openInTad(file);
  const nc = controls as NewUIControls;
  await nc.setShowTotalsRow(false);
  // Hide every column (the All box):
  await nc.setAllShown(false);
  // Pivot rows by Pclass; drag Sex to Columns:
  await button(page, "Pivot by Pclass").click();
  await drag(page, row(page, "Sex").locator(".tui-grip"), shelf(page, "Columns"));
  await expect.poll(() => shelfOrder(page, "Columns")).toEqual(["Sex"]);
  // (Sex is in the pivot, as the Pivot box shows, and not a column:)
  await expect(button(page, "Pivot by Sex")).toHaveAttribute("title", /^Columns\. Click to take it out of the pivot/);
  // Nothing is shown, so there's no value yet, but there's a Values shelf:
  await expect(shelf(page, "Values")).toContainText("Drag columns here");
  // Survived and PassengerId as the values:
  await drag(page, row(page, "Survived").locator(".tui-grip"), shelf(page, "Values"));
  await dragToEnd(page, row(page, "PassengerId").locator(".tui-grip"), shelf(page, "Values"));
  await expect.poll(() => shelfOrder(page, "Values")).toEqual(["Survived", "PassengerId"]);
  // Survived by Avg; PassengerId by Count, from the chips:
  const valueAgg = async (c: string, agg: string) => {
    await shelf(page, "Values").locator(`[data-column="${c}"]`).getByRole("button", { name: /Change how values are combined/ }).click();
    await page.getByRole("menuitemradio", { name: agg }).click();
  };
  await valueAgg("Survived", "Avg");
  await valueAgg("PassengerId", "Count");

  // A block for each value, a column for each sex and the total under it:
  await expect.poll(() => blockTitles(page)).toEqual(["Survived", "PassengerId"]);
  await expect(page.locator(".tad-grid-header-block .tad-grid-header-agg")).toHaveText(["· Avg", "· Count"]);
  await expect.poll(() => leafTitles(grid)).toEqual(["female", "male", "Total", "female", "male", "Total"]);
  await expect(header(page, "_tad_pivot")).toContainText("Pclass");
  await expect(page.locator(".tad-grid-cpbtn")).toContainText("Sex");

  // The 3 × 2 table, checked against the data:
  await grid.expectRowCount(3);
  const ids = await grid.columnIds();
  const spread = ids.filter((c) => c !== "_tad_pivot");
  expect(spread).toEqual(["_tad_cp0_0", "_tad_cp0_1", "Survived", "_tad_cp1_0", "_tad_cp1_1", "PassengerId"]);
  for (let r = 0; r < 3; r++) {
    const pclass = num(await grid.cellText(0, r));
    const of = (sex: string | null) => TITANIC.filter((t) => t[2] === pclass && (sex === null || t[3] === sex));
    const avg = (ts: typeof TITANIC) => ts.reduce((a, t) => a + t[1], 0) / ts.length;
    // (Survived is an integer column, so under Automatic its averages, the
    // survival rates, show as whole numbers until it's a percentage, below.)
    const rate = (ts: typeof TITANIC) => Math.round(avg(ts));
    const want = [rate(of("female")), rate(of("male")), rate(of(null)), of("female").length, of("male").length, of(null).length];
    // (Once the last change's query is in:)
    await expect
      .poll(async () => {
        const got = await rowValues(page, grid as DomGrid, spread, r);
        return got.every((v, i) => Math.abs(v - want[i]) < (i < 3 ? 0.01 : 1e-9));
      })
      .toBe(true);
  }

  // The survival rate as a percentage (phase 6): click its name, then %.
  await row(page, "Survived").locator(".tui-mname").click();
  const card = (controls as NewUIControls).card;
  await card.getByRole("group", { name: "Format" }).getByRole("button", { name: "%", exact: true }).click();
  const first = TITANIC.filter((t) => t[2] === num(TITANIC_FIRST_CLASS) && t[3] === "female");
  const rate = first.reduce((a, t) => a + t[1], 0) / first.length;
  const r1 = await rowOf(grid as DomGrid, TITANIC_FIRST_CLASS);
  const femaleCol = await grid.columnIndex("_tad_cp0_0");
  await expect.poll(() => grid.cellText(femaleCol, r1)).toBe(`${(rate * 100).toFixed(1)}%`);
  await expect(card).toContainText(/Shows \d+\.\d%/);
});

const TITANIC_FIRST_CLASS = "1";
/** The row whose pivot label is `label`. */
const rowOf = async (grid: DomGrid, label: string): Promise<number> => {
  for (let r = 0; r < 10; r++) {
    if ((await grid.cellText(0, r)) === label) {
      return r;
    }
  }
  throw new Error(`no row ${label}`);
};

// --- Journey 4: Superstore, where the profit is ---

const REGIONS = ["Central", "East", "West"];
const CATEGORIES = ["Furniture", "Office Supplies", "Technology"];
const store = (() => {
  const rows: [string, string, string, number, number][] = [];
  for (let i = 0; i < 90; i++) {
    const year = 2021 + (i % 4);
    const date = `${year}-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 27)).padStart(2, "0")}`;
    const sales = 100 + ((i * 37) % 900);
    const profit = ((i * 53) % 400) - 150;
    rows.push([date, REGIONS[i % 3], CATEGORIES[(i * 7) % 3], sales, profit]);
  }
  return rows;
})();

test("journey 4: years across the top, with Sales and Profit under each", async ({ openInTad }) => {
  const file = writeCsv("superstore.csv", ["Order Date", "Region", "Category", "Sales", "Profit"], store);
  const { page, grid, controls } = await openInTad(file);
  const nc = controls as NewUIControls;
  await nc.setShowTotalsRow(true);
  // New column: the year of Order Date (from its header's New column menu):
  await header(page, "Order Date").click({ button: "right" });
  const trigger = page.getByRole("menuitem", { name: "New column" });
  const sub = page.locator(".tui-newcol");
  await expect(async () => {
    if (!(await sub.isVisible())) {
      await trigger.hover();
      await page.waitForTimeout(200);
      if (!(await sub.isVisible())) {
        await trigger.press("ArrowRight");
      }
    }
    await expect(sub).toBeVisible({ timeout: 1000 });
  }).toPass();
  await sub.getByRole("menuitem", { name: /^Year/ }).click();
  await page.locator(".tui-fxbar").getByRole("button", { name: "Add column" }).click();
  await expect(page.locator(".tui-fxbar")).toHaveCount(0);
  const year = "Order Date_year";
  await expect(row(page, year)).toBeVisible();

  // Hide all; show Sales and Profit; pivot rows by Region and Category; the year to Columns:
  await nc.setAllShown(false);
  await button(page, "Show Sales").click();
  await button(page, "Show Profit").click();
  await button(page, "Pivot by Region").click();
  await button(page, "Pivot by Category").click();
  await drag(page, row(page, year).locator(".tui-grip"), shelf(page, "Columns"));
  // Sales (the first number shown) is the value; Profit, from its menu, too:
  await expect.poll(() => shelfOrder(page, "Values")).toEqual(["Sales"]);
  await header(page, "Profit").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add to values" }).click();
  await expect.poll(() => shelfOrder(page, "Values")).toEqual(["Sales", "Profit"]);
  await expect.poll(() => blockTitles(page)).toEqual(["Sales", "Profit"]);
  await expect.poll(() => leafTitles(grid)).toEqual([
    "2021", "2022", "2023", "2024", "Total",
    "2021", "2022", "2023", "2024", "Total",
  ]);

  // The header options: the values under each year instead.
  await page.locator(".tad-grid-cpbtn").click();
  const opts = page.getByRole("dialog", { name: "Column headers" });
  await expect(opts).toContainText(`a column for each ${year}`);
  await opts.getByRole("button", { name: "Below" }).click();
  await expect.poll(() => groupTitles(page)).toEqual(["2021", "2022", "2023", "2024", "Total"]);
  await expect.poll(() => leafTitles(grid)).toEqual([
    "Sales · Sum", "Profit · Sum", "Sales · Sum", "Profit · Sum", "Sales · Sum", "Profit · Sum",
    "Sales · Sum", "Profit · Sum", "Sales · Sum", "Profit · Sum",
  ]);
  // Names: Sales as Revenue, and without the aggregation:
  await opts.getByRole("textbox", { name: "Name for Sales in the headers" }).fill("Revenue");
  await opts.getByRole("textbox", { name: "Name for Sales in the headers" }).press("Enter");
  await opts.getByRole("switch", { name: "Show how they’re combined" }).click();
  await expect.poll(async () => (await leafTitles(grid)).slice(0, 2)).toEqual(["Revenue", "Profit"]);
  // Newest first:
  await opts.getByRole("button", { name: "Newest first" }).click();
  await expect.poll(() => groupTitles(page)).toEqual(["2024", "2023", "2022", "2021", "Total"]);
  await page.keyboard.press("Escape");
  await expect(opts).toHaveCount(0);

  // The numbers: the totals row, each year's Sales and Profit, and the total:
  const ids = (await grid.columnIds()).filter((c) => c !== "_tad_pivot");
  const want: number[] = [];
  for (const y of [2024, 2023, 2022, 2021]) {
    const ys = store.filter((s) => s[0].startsWith(String(y)));
    want.push(ys.reduce((a, s) => a + s[3], 0), ys.reduce((a, s) => a + s[4], 0));
  }
  want.push(store.reduce((a, s) => a + s[3], 0), store.reduce((a, s) => a + s[4], 0));
  await expect.poll(() => rowValues(page, grid as DomGrid, ids, 0)).toEqual(want);

  // Sort the regions by 2023's Profit, highest first (two clicks on its header):
  const profit2023 = page.locator('.tad-grid-header-sub[data-sort-id="Profit@[2023]"]');
  await profit2023.click();
  await profit2023.click();
  await expect(profit2023).toHaveAttribute("aria-sort", "descending");
  await expect(shelf(page, "Sort")).toContainText("Profit · 2023");
  const byRegion = REGIONS.map((r) => ({
    r,
    p: store.filter((s) => s[1] === r && s[0].startsWith("2023")).reduce((a, s) => a + s[4], 0),
  })).sort((a, b) => b.p - a.p);
  for (let i = 0; i < 3; i++) {
    await expect.poll(() => grid.cellText(0, i + 1)).toBe(byRegion[i].r);
  }

  // Taking the year out of the pivot ends the column pivot: Sales and Profit
  // are columns again. (The sort by 2023's Profit waits, unused, as in the mock-up.)
  await shelf(page, "Columns").getByRole("button", { name: `Remove ${year} from the columns` }).click();
  await expect(page.locator(".tad-grid-header-sub")).toHaveCount(0);
  await expect(shelf(page, "Values")).toHaveCount(0);
  await expect.poll(() => grid.columnIds()).toEqual(["_tad_pivot", "Sales", "Profit"]);
  await expect(shelf(page, "Sort")).toContainText("Profit");
});

// --- Phase 6: formulas over aggregates, and comparing pivoted columns ---

test("a margin of the totals, and Sales shown as the % change from the year before (phase 6)", async ({
  openInTad,
}) => {
  const file = writeCsv("superstore.csv", ["Order Date", "Region", "Category", "Sales", "Profit"], store);
  const { page, grid, controls } = await openInTad(file);
  const g = grid as DomGrid;
  await (controls as NewUIControls).openViewSettings();
  const fxbar = page.locator(".tui-fxbar");
  // Margin = Profit / Sales:
  await page.getByRole("button", { name: "New column", exact: true }).click();
  await page.keyboard.type("Margin");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Profit / Sales");
  await expect(fxbar.getByRole("status")).toContainText(/^DOUBLE/);
  await fxbar.getByRole("button", { name: "Add column" }).click();
  await expect(fxbar).toHaveCount(0);
  await button(page, "Pivot by Region").click();

  // Its header menu offers Of the totals, with the formula it stands for:
  await header(page, "Margin").click({ button: "right" });
  const menu = page.locator(".tui-colmenu");
  await menu.getByRole("menuitemradio", { name: "Of the totals" }).click();
  await expect(menu.locator(".tui-fxnote")).toHaveText("= sum(Profit) / sum(Sales)");
  await page.keyboard.press("Escape");
  await expect.poll(() => g.cellText(0, 0)).toBe("Central");
  const tot = (rows: typeof store, k: 3 | 4) => rows.reduce((a, s) => a + s[k], 0);
  const at = async (id: string, r: number) => (await g.cellText(await g.columnIndex(id), r)) ?? "";
  for (const reg of REGIONS) {
    const rows = store.filter((s) => s[1] === reg);
    await expect
      .poll(async () => num(await at("Margin", await rowOf(g, reg))))
      .toBeCloseTo(tot(rows, 4) / tot(rows, 3), 4);
  }

  // Years across the top, with Sales and Margin under each:
  const sub = await openNewColumn(page, "Order Date");
  await sub.getByRole("menuitem", { name: /^Year/ }).click();
  await fxbar.getByRole("button", { name: "Add column" }).click();
  const year = "Order Date_year";
  await expect(row(page, year)).toBeVisible();
  await drag(page, row(page, year).locator(".tui-grip"), shelf(page, "Columns"));
  await expect.poll(() => shelfOrder(page, "Values")).toEqual(["Sales"]);
  // (Scrolled into view first, in a narrow window.)
  await g.revealColumn(await g.columnIndex("Margin"));
  await header(page, "Margin").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add to values" }).click();
  await expect.poll(() => shelfOrder(page, "Values")).toEqual(["Sales", "Margin"]);

  // Sales, from its chip: shown as the % change from the year before.
  await shelf(page, "Values").getByRole("button", { name: /^Sales: Sum\./ }).click();
  await page.getByRole("menuitemradio", { name: "% change from the previous" }).click();
  await expect(shelf(page, "Values").getByRole("button", { name: /^Sales: Sum · % change\./ })).toBeVisible();
  await expect
    .poll(() => page.locator(".tad-grid-header-block .tad-grid-header-agg").allTextContents())
    .toEqual(["· Sum · % change", "· Of the totals"]);

  // East: 2021 is blank, each later year its % change, and the total stays a total;
  // the margins are each year's own totals':
  const ids = (await g.columnIds()).filter((c) => c.startsWith("_tad_cp"));
  expect(ids.length).toBe(8);
  const east = (y: number) => store.filter((s) => s[1] === "East" && s[0].startsWith(String(y)));
  const pct = (reg: string, y: number) => {
    const of = (yy: number) => tot(store.filter((s) => s[1] === reg && s[0].startsWith(String(yy))), 3);
    return ((of(y) - of(y - 1)) / Math.abs(of(y - 1))) * 100;
  };
  const r = await rowOf(g, "East");
  await expect.poll(() => at(ids[0], r)).toBe("");
  for (const y of [2022, 2023, 2024]) {
    const text = await at(ids[y - 2021], r);
    expect(text).toMatch(/%$/);
    expect(num(text.replace("%", ""))).toBeCloseTo(pct("East", y), 0);
    expect(num(await at(ids[4 + y - 2021], r))).toBeCloseTo(tot(east(y), 4) / tot(east(y), 3), 4);
  }
  expect(num(await at("Sales", r))).toBe(tot(store.filter((s) => s[1] === "East"), 3));

  // Sorting by 2023's % change sorts the regions by it:
  await page.locator('.tad-grid-header-sub[data-sort-id="Sales@[2023]"]').click();
  const order = [...REGIONS].sort((a, b) => pct(a, 2023) - pct(b, 2023));
  for (let i = 0; i < 3; i++) {
    await expect.poll(() => g.cellText(0, i)).toBe(order[i]);
  }
});

// --- Journey 6: CO₂, a wide table ---

const COUNTRIES = ["Chile", "France", "India", "Kenya", "Norway"];
const co2 = (() => {
  const rows: (string | number | null)[][] = [];
  COUNTRIES.forEach((c, ci) => {
    for (let y = 1950; y <= 2023; y += 3) {
      rows.push([c, y, c.slice(0, 3).toUpperCase(), Math.round((ci + 1) * (1 + (y - 1950) / 40) * 10 + ((y * 7) % 5)) / 10]);
    }
  });
  rows.push(["World", 2020, null, 4.7]);
  return rows;
})();

test("journey 6: a decade for each column, formatted, coloured and sorted as one", async ({ openInTad }) => {
  const file = writeCsv("co2.csv", ["country", "year", "iso_code", "co2_per_capita"], co2);
  const fileTad = test.info().outputPath("co2.tad");
  // (Its filter and decade column, as journey 6's first steps make them:)
  const json = JSON.parse(
    tadFile(file, {
      displayColumns: ["country", "year", "iso_code", "co2_per_capita", "decade"],
      calcColumns: [{ id: "decade", sql: "floor(year / 10) * 10", type: "DOUBLE" }],
      columnFormats: { decade: { type: "NumFormatOptions", rangeStep: null, commas: false, decimalPlaces: 0 } },
      filterExp: {
        expType: "FilterExp",
        op: "AND",
        opArgs: [{ expType: "UnaryRelExp", op: "NOTNULL", arg: { expType: "ColRef", colName: "iso_code" } }],
      },
    })
  );
  json.tadFileFormatVersion = 5;
  fs.writeFileSync(fileTad, JSON.stringify(json, null, 2));
  const { page, grid, controls } = await openInTad(fileTad);
  const nc = controls as NewUIControls;
  await nc.openViewSettings();
  // Hide all; find co2_per_capita and show it; pivot rows by country and columns by decade:
  await nc.setAllShown(false);
  const search = sidebar(page).getByRole("textbox", { name: "Find a column" });
  await search.fill("co2");
  await button(page, "Show co2_per_capita").click();
  await search.fill("");
  await button(page, "Pivot by country").click();
  await button(page, "Pivot by decade").click(); // Rows,
  await button(page, "Pivot by decade").click(); // then Columns
  await expect.poll(() => shelfOrder(page, "Columns")).toEqual(["decade"]);
  await expect.poll(() => shelfOrder(page, "Values")).toEqual(["co2_per_capita"]);
  await expect.poll(() => leafTitles(grid)).toEqual(["1950", "1960", "1970", "1980", "1990", "2000", "2010", "2020", "Total"]);
  await grid.expectRowCount(COUNTRIES.length); // World has no iso_code

  // co2_per_capita by Avg, one decimal place, coloured: every decade follows.
  await row(page, "co2_per_capita").locator(".tui-mname").click();
  const card = nc.card;
  await card.getByRole("combobox", { name: "Aggregate" }).selectOption("avg");
  await card.getByRole("button", { name: "Custom", exact: true }).click();
  await card.getByRole("button", { name: "One fewer decimal place" }).click();
  await expect(card.locator('output[aria-label="Decimal places"]')).toHaveText("1");
  await card.getByRole("group", { name: "Colors" }).getByRole("button", { name: "Greens" }).click();
  const ids = (await grid.columnIds()).filter((c) => c !== "_tad_pivot");
  const dom = grid as DomGrid;
  // Chile's average in the 1950s, once the averages are in (its sum, until
  // then, also has one decimal place):
  const chile50s = co2.filter((r) => r[0] === "Chile" && (r[1] as number) < 1960).map((r) => r[3] as number);
  const avg = (chile50s.reduce((a, b) => a + b, 0) / chile50s.length).toFixed(1);
  await expect.poll(() => grid.cellText(1, 0)).toBe(avg);
  for (const id of ids) {
    await expect
      .poll(async () => {
        const t = await grid.cellText(await grid.columnIndex(id), 0);
        return t === "" || /^\d+\.\d$/.test(t ?? "");
      })
      .toBe(true);
  }
  // One scale for the decades (the darkest is the highest of them all), and one of its own for the Total column:
  const all: { id: string; r: number; v: number }[] = [];
  for (const id of ids.slice(0, -1)) {
    for (let r = 0; r < COUNTRIES.length; r++) {
      const t = await grid.cellText(await grid.columnIndex(id), r);
      if (t) {
        all.push({ id, r, v: num(t) });
      }
    }
  }
  const top = all.reduce((a, b) => (b.v > a.v ? b : a));
  await expect(await shownCell(grid, await grid.columnIndex(top.id), top.r)).toHaveCSS("background-color", "rgb(0, 109, 44)");
  const tots: number[] = [];
  for (let r = 0; r < COUNTRIES.length; r++) {
    const t = await grid.cellText(await grid.columnIndex("co2_per_capita"), r);
    tots.push(t ? num(t) : -Infinity);
  }
  const topTot = tots.indexOf(Math.max(...tots));
  await expect(await shownCell(grid, await grid.columnIndex("co2_per_capita"), topTot)).toHaveCSS(
    "background-color",
    "rgb(0, 109, 44)"
  );

  // Sort by the 2020s, highest first:
  await dom.revealColumn(await grid.columnIndex(ids[7]));
  const s2020 = page.locator('.tad-grid-header-sub[data-sort-id="co2_per_capita@[2020]"]');
  await s2020.click();
  await s2020.click();
  await expect(s2020).toHaveAttribute("aria-sort", "descending");
  const in2020 = COUNTRIES.map((c) => {
    const vs = co2.filter((x) => x[0] === c && (x[1] as number) >= 2020).map((x) => x[3] as number);
    return { c, v: vs.reduce((a, b) => a + b, 0) / vs.length };
  }).sort((a, b) => b.v - a.v);
  for (let i = 0; i < COUNTRIES.length; i++) {
    await expect.poll(() => grid.cellText(0, i)).toBe(in2020[i].c);
  }
});

// --- No row pivot; the cap ---

test("a column pivot without row pivots is one row; too many keys show a note with ways out", async ({ openInTad }) => {
  const days: (string | number)[][] = [];
  for (let i = 0; i < 40; i++) {
    days.push([`2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, ["A", "B"][i % 2], 10 + i]);
  }
  const file = writeCsv("days.csv", ["day", "kind", "amount"], days);
  const { page, grid, controls } = await openInTad(file);
  const nc = controls as NewUIControls;
  await nc.openViewSettings();
  // Columns by kind, from its header menu: amount is the value, and there's one row, the total:
  await header(page, "kind").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Pivot columns by kind" }).click();
  await expect.poll(() => leafTitles(grid)).toEqual(["A", "B", "Total"]);
  await grid.expectRowCount(1);
  await expect.poll(() => grid.cellText(0, 0)).toBe("Total");
  await expect(header(page, "_tad_pivot")).toContainText("All rows");
  const sum = (k: string | null) => days.filter((d) => k === null || d[1] === k).reduce((a, d) => a + (d[2] as number), 0);
  await expect
    .poll(() => rowValues(page, grid as DomGrid, ["_tad_cp0_0", "_tad_cp0_1", "amount"], 0))
    .toEqual([sum("A"), sum("B"), sum(null)]);

  // By day: 40 days, so the first 24 get columns, and a note says so:
  await drag(page, row(page, "day").locator(".tui-grip"), shelf(page, "Columns").locator('[data-column="kind"]'));
  await shelf(page, "Columns").getByRole("button", { name: "Remove kind from the columns" }).click();
  await expect.poll(() => shelfOrder(page, "Columns")).toEqual(["day"]);
  const note = sidebar(page).locator(".tui-cpnote");
  await expect(note).toContainText("day has 40 values, so only the first 24 get columns.");
  await expect.poll(async () => (await page.locator(".tad-grid-header-sub").count()) > 0).toBe(true);
  await note.getByRole("button", { name: "Show all 40" }).click();
  await expect(note).toHaveCount(0);
  // Or a coarser column: its month (a new calculated column, in the day's place):
  await page.keyboard.press("ControlOrMeta+z");
  await expect(note).toBeVisible();
  await note.getByRole("button", { name: "Use its month" }).click();
  await expect.poll(() => shelfOrder(page, "Columns")).toEqual(["day_month"]);
  await expect(note).toHaveCount(0);
  await expect.poll(() => leafTitles(grid)).toEqual(["2026-01", "2026-02", "Total"]);
});

// --- Journey 5: taxi tips, by hour and day of the week ---

// 2026-03-02 is a Monday. Hours whose text order isn't their numeric order:
const HOURS = [0, 2, 9, 10, 23];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TRIPS: [string, number, number][] = [];
DAYS.forEach((_, d) =>
  HOURS.forEach((h, hi) => {
    const pickup = `2026-03-${String(2 + d).padStart(2, "0")} ${String(h).padStart(2, "0")}:15:00`;
    TRIPS.push([pickup, 10 + d + hi, 1 + d * 0.5 + hi * 0.25]);
  })
);

test("journey 5: the hours down the side and the days across the top, each in its own order", async ({
  openInTad,
}) => {
  const file = writeCsv("trips.csv", ["pickup", "fare", "tip"], TRIPS);
  const { page, grid, controls } = await openInTad(file);
  const nc = controls as NewUIControls;
  // New columns from pickup: the day of the week, and the hour.
  for (const [template, id] of [
    ["Day of the week", "pickup_weekday"],
    ["Hour of the day", "pickup_hour"],
  ]) {
    const sub = await openNewColumn(page, "pickup");
    await sub.getByRole("menuitem", { name: new RegExp(`^${template}`) }).click();
    await page.locator(".tui-fxbar").getByRole("button", { name: "Add column" }).click();
    await expect(header(page, id)).toHaveCount(1);
  }
  await nc.openViewSettings();
  await nc.setAllShown(false);
  await button(page, "Pivot by pickup_hour").click();
  await drag(page, row(page, "pickup_weekday").locator(".tui-grip"), shelf(page, "Columns"));
  await drag(page, row(page, "tip").locator(".tui-grip"), shelf(page, "Values"));
  await expect.poll(() => shelfOrder(page, "Values")).toEqual(["tip"]);

  // The days in calendar order, not A–Z, and the hours as numbers:
  await expect.poll(() => leafTitles(grid)).toEqual([...DAYS, "Total"]);
  const labels = async () => {
    const out: (string | null)[] = [];
    for (let r = 0; r < HOURS.length; r++) {
      out.push(await grid.cellText(0, r));
    }
    return out;
  };
  await expect.poll(labels).toEqual(HOURS.map(String));
  // Friday at 10:
  const fri = (await grid.columnIds()).filter((c) => c.startsWith("_tad_cp"))[4];
  const [, , tip] = TRIPS.find(([p]) => p === "2026-03-06 10:15:00")!;
  await expect.poll(async () => num(await grid.cellText(await grid.columnIndex(fri), HOURS.indexOf(10)))).toBe(tip);
});

test("in a column pivot's leaf rows, a cell under another key is blank, and a NULL is shaded", async ({ openInTad }) => {
  // Two orders of a: one x with no note, one y with a note.
  const file = writeCsv("sparse.csv", ["k", "s", "v", "note"], [["a", "x", 1, null], ["a", "y", 2, "late"]]);
  const { page, grid, controls } = await openInTad(file);
  const nc = controls as NewUIControls;
  await nc.setShowTotalsRow(false);
  await nc.setAllShown(false);
  await nc.setShown("note", true);
  await button(page, "Pivot by k").click();
  await drag(page, row(page, "s").locator(".tui-grip"), shelf(page, "Columns"));
  await drag(page, row(page, "v").locator(".tui-grip"), shelf(page, "Values"));
  await expect.poll(() => leafTitles(grid)).toEqual(["x", "y", "Total"]);
  await grid.expectRowCount(1);
  // Open a, down to its two rows:
  await page.locator(".tad-grid-toggle").first().click();
  await grid.expectRowCount(3);
  const dom = grid as DomGrid;
  const ids = await grid.columnIds();
  const [x, y, note] = [ids.indexOf("_tad_cp0_0"), ids.indexOf("_tad_cp0_1"), ids.indexOf("note")];
  for (const r of [1, 2]) {
    const isX = (await grid.cellText(x, r)) === "1";
    // The other key's cell: blank, not shaded as a NULL.
    const other = dom.cell(isX ? y : x, r);
    await expect(other).toHaveText("");
    await expect(other).not.toHaveClass(/tad-grid-null/);
    // x's order has no note: a blank cell, shaded.
    await dom.expectCellText(note, r, isX ? "" : "late");
    if (isX) {
      await expect(dom.cell(note, r)).toHaveClass(/tad-grid-null/);
    } else {
      await expect(dom.cell(note, r)).not.toHaveClass(/tad-grid-null/);
    }
  }
});
