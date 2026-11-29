/*
 * Colour by another column (doc/direct-plan.md, phase 5): journey 4 of
 * doc/cujs.md on a small table, with Sales by year coloured by Profit, which
 * is hidden. (The journey's Margin needs a formula over aggregates: phase 6.)
 */
import * as fs from "fs";
import { Page } from "@playwright/test";
import { NewUIControls } from "./new-ui-controls";
import { DomGrid } from "./dom-grid";
import { expect, test } from "./fixtures";
import { tadFile } from "./test-data";

const sidebar = (page: Page) => page.getByRole("complementary", { name: "View settings" });
const row = (page: Page, c: string) => sidebar(page).locator(`.tui-mrow[data-column="${c}"]`);
const shelf = (page: Page, name: string) => sidebar(page).getByRole("group", { name, exact: true });
/** The stacked header's leaf cells (the spread's columns), left to right, in view or not. */
const leafTitles = (grid: unknown) => (grid as DomGrid).leafTitles();
/** A cell, scrolled into view if its column isn't rendered (in a narrow window). */
const shownCell = async (grid: unknown, col: number, row: number) => {
  await (grid as DomGrid).revealColumn(col);
  return (grid as DomGrid).cell(col, row);
};
const fmt = (n: number) => n.toLocaleString("en-US");

const YEARS = [2022, 2023];
const REGIONS = ["Central", "East", "West"];
// Year, Region, Sales, Profit: some of each year's regions lose money.
const STORE: [number, string, number, number][] = [];
REGIONS.forEach((r, ri) =>
  YEARS.forEach((y, yi) => {
    for (let i = 0; i < 3; i++) {
      const sales = 100 + 37 * ri + 53 * yi + 11 * i;
      const profit = (ri + yi) % 2 === 0 ? 20 + 3 * i : -15 - 4 * i;
      STORE.push([y, r, sales, profit]);
    }
  })
);
const sum = (r: string, y: number | null, k: 2 | 3) =>
  STORE.filter((s) => s[1] === r && (y === null || s[0] === y)).reduce((a, s) => a + s[k], 0);

/** Red over blue (a loss), or blue over red (a gain), in a cell's background. */
const hue = async (page: Page, cell: ReturnType<DomGrid["cell"]>) => {
  const bg = await cell.evaluate((el) => getComputedStyle(el).backgroundColor);
  const [r, , b] = bg.match(/\d+/g)!.map(Number);
  return r > b ? "red" : b > r ? "blue" : "grey";
};

const openStore = async (openInTad: (f: string) => Promise<any>) => {
  const file = test.info().outputPath("store-colorby.csv");
  fs.writeFileSync(file, ["Year,Region,Sales,Profit", ...STORE.map((s) => s.join(","))].join("\n") + "\n");
  // Region down the side, the years across the top, Sales in each; Profit hidden:
  const json = JSON.parse(
    tadFile(file, {
      displayColumns: ["Sales"],
      vpivots: ["Region"],
      colPivot: ["Year"],
      values: ["Sales"],
      pivotHidden: ["Region", "Year"],
      columnFormats: { Year: { type: "NumFormatOptions", rangeStep: null, commas: false, decimalPlaces: 0 } },
    })
  );
  json.tadFileFormatVersion = 5;
  const fileTad = test.info().outputPath("store-colorby.tad");
  fs.writeFileSync(fileTad, JSON.stringify(json, null, 2));
  return openInTad(fileTad);
};

test("journey 4: Sales by year, coloured by the hidden Profit, with both in the tooltips", async ({ openInTad }) => {
  const { page, grid, controls } = await openStore(openInTad);
  const nc = controls as NewUIControls;
  await expect.poll(() => leafTitles(grid)).toEqual(["2022", "2023", "Total"]);
  await controls.openViewSettings();

  // Sales: red to blue, by Profit (from its card's By list).
  await row(page, "Sales").locator(".tui-mname").click();
  const card = nc.card;
  await card.getByRole("group", { name: "Colors" }).getByRole("button", { name: /^Red to blue/ }).click();
  const by = card.getByRole("button", { name: "Color by", exact: true });
  await expect(by).toHaveText("Its own values");
  await by.click();
  await page.getByRole("menuitemradio", { name: "Profit" }).click();
  await expect(by).toHaveText(/^Profit\s*· Sum$/);
  await expect(card).toContainText("Profit is hidden, but its values still set the colors");
  await expect(row(page, "Sales").locator(".tui-tag-by")).toHaveText("by Profit");
  await expect(page.locator(".tad-grid-header-block .tad-grid-bytag")).toHaveText("by Profit");

  // Each year's cells take their colour from that year's Profit (red for a
  // loss, blue for a gain), and the tooltip has both. The Total column takes
  // Profit for the region as a whole, on a range of its own.
  const regionRow = async (r: string) => {
    for (let i = 0; i < REGIONS.length; i++) {
      if ((await grid.cellText(0, i)) === r) {
        return i;
      }
    }
    throw new Error(`no row for ${r}`);
  };
  const leafCol = async (y: number) =>
    grid.columnIndex((await page.locator(`.tad-grid-header-sub[data-sort-id="Sales@[${y}]"]`).getAttribute("data-col-id"))!);
  for (const r of REGIONS) {
    const ri = await regionRow(r);
    for (const y of YEARS) {
      const cell = await shownCell(grid, await leafCol(y), ri);
      await expect(cell).toHaveAttribute("title", `Sales in ${y}: ${fmt(sum(r, y, 2))} · Profit: ${fmt(sum(r, y, 3))}`);
      expect(await hue(page, cell)).toBe(sum(r, y, 3) < 0 ? "red" : "blue");
    }
  }
  const westTotal = await shownCell(grid, await grid.columnIndex("Sales"), await regionRow("West"));
  await expect(westTotal).toHaveAttribute(
    "title",
    `Sales, the total: ${fmt(sum("West", null, 2))} · Profit: ${fmt(sum("West", null, 3))}`
  );
  expect(await hue(page, westTotal)).toBe("blue");

  // Profit by its average, from the By list:
  await by.click();
  await page.getByRole("combobox", { name: "How Profit is combined" }).selectOption("avg");
  await page.keyboard.press("Escape");
  await expect(by).toHaveText(/^Profit\s*· Avg$/);
  const avg = (r: string, y: number) => sum(r, y, 3) / STORE.filter((s) => s[1] === r && s[0] === y).length;
  const east = await regionRow("East");
  await expect(await shownCell(grid, await leafCol(2022), east)).toHaveAttribute(
    "title",
    new RegExp(` · Profit: ${fmt(avg("East", 2022)).replace(/[.]/g, "\\.")}`)
  );

  // Its own values again (from the header menu), and back with ⌘Z:
  await page.locator(".tad-grid-header-block").first().click({ button: "right" });
  await page.getByRole("menu").getByRole("combobox", { name: "Color by" }).selectOption("");
  await page.keyboard.press("Escape");
  await expect(page.locator(".tad-grid-bytag")).toHaveCount(0);
  await expect(row(page, "Sales").locator(".tui-tag-by")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".tad-grid-bytag")).toHaveText("by Profit");

  // Without the column pivot, the Sales column is coloured by Profit too:
  await shelf(page, "Columns").getByRole("button", { name: "Remove Year from the columns" }).click();
  await expect(page.locator(".tad-grid-header-sub")).toHaveCount(0);
  await expect(page.locator(`.tad-grid-header-cell[data-col-id="Sales"] .tad-grid-bytag`)).toHaveText("by Profit");
  const west = await regionRow("West");
  const avgAll = sum("West", null, 3) / STORE.filter((s) => s[1] === "West").length;
  await expect(await shownCell(grid, await grid.columnIndex("Sales"), west)).toHaveAttribute(
    "title",
    new RegExp(`^Sales: ${fmt(sum("West", null, 2))} · Profit: ${fmt(avgAll)}\\b`)
  );
});

test("any column: a text column, and the pivot column's labels, coloured by a number column", async ({ openInTad }) => {
  const file = test.info().outputPath("store-text.csv");
  fs.writeFileSync(file, ["Year,Region,Sales,Profit", ...STORE.map((s) => s.join(","))].join("\n") + "\n");
  const json = JSON.parse(
    tadFile(file, { displayColumns: ["Year", "Region", "Sales", "Profit"], sortKey: [["Profit", false]] })
  );
  json.tadFileFormatVersion = 5;
  const fileTad = test.info().outputPath("store-text.tad");
  fs.writeFileSync(fileTad, JSON.stringify(json, null, 2));
  const { page, grid, controls } = await openInTad(fileTad);
  const nc = controls as NewUIControls;
  const dom = grid as DomGrid;
  await controls.openViewSettings();

  // Region: Greens, by the sorted number column (Profit) until another is chosen.
  await row(page, "Region").locator(".tui-mname").click();
  const card = nc.card;
  await card.getByRole("group", { name: "Colors" }).getByRole("button", { name: /^Greens/ }).click();
  const by = card.getByRole("button", { name: "Color by", exact: true });
  await expect(by).toHaveText("Profit");
  // (A text column has no values of its own to go by.)
  await by.click();
  await expect(page.getByRole("menuitemradio", { name: "Its own values" })).toHaveCount(0);
  await page.getByRole("menuitemradio", { name: "Sales" }).click();
  await expect(by).toHaveText("Sales");
  const regionCol = await grid.columnIndex("Region");
  const cell = dom.cell(regionCol, 0);
  await expect(cell).toHaveClass(/tad-grid-colored/);
  await expect(cell).toHaveAttribute("title", new RegExp(`^Region: \\w+ · Sales: \\d+$`));
  await expect(page.locator('.tad-grid-header-cell[data-col-id="Region"] .tad-grid-bytag')).toHaveText("by Sales");

  // Pivoted by Region, its labels take its colours: by each region's Sales, on the regions' range.
  await row(page, "Region").locator(".tui-mname").click(); // (closes the card)
  await sidebar(page).getByRole("button", { name: "Pivot by Region" }).click();
  await grid.expectRowCount(REGIONS.length);
  const pivotHead = page.locator('.tad-grid-header-cell[data-col-id="_tad_pivot"]');
  await expect(pivotHead.locator(".tad-grid-bytag")).toHaveText("by Sales");
  const regionRow = async (r: string) => {
    for (let i = 0; i < 6; i++) {
      if ((await grid.cellText(0, i)) === r) {
        return i;
      }
    }
    throw new Error(`no row for ${r}`);
  };
  const totals = REGIONS.map((r) => sum(r, null, 2));
  const top = REGIONS[totals.indexOf(Math.max(...totals))];
  const label = dom.cell(0, await regionRow(top));
  await expect(label).toHaveClass(/tad-grid-colored/);
  await expect(label).toHaveCSS("background-color", "rgb(0, 109, 44)");
  await expect(label).toHaveAttribute("title", `${top} · Sales: ${fmt(Math.max(...totals))}`);

  // The pivot column's header opens the Row labels popover: no colors, and the labels are plain.
  await pivotHead.locator(".tad-grid-rlbtn").click();
  const pop = page.getByRole("dialog", { name: "Row labels" });
  await expect(pop).toBeVisible();
  await pop.getByRole("button", { name: "No colors" }).click();
  await expect(label).not.toHaveClass(/tad-grid-colored/);
  await expect(pivotHead.locator(".tad-grid-bytag")).toHaveCount(0);
  // And back, by the sorted Profit:
  await pop.getByRole("group", { name: "Colors for the Region labels" }).getByRole("button", { name: /^Blues/ }).click();
  await expect(pivotHead.locator(".tad-grid-bytag")).toHaveText("by Profit");
});

test("sorting by a column's colors sorts by the column that sets them (phase 6)", async ({ openInTad }) => {
  // Two rows a region: by Sales, Central, East, West; by Profit, East, West, Central.
  const rows: [string, number, number][] = [
    ["Central", 150, -10],
    ["East", 100, 25],
    ["West", 50, 5],
  ];
  const file = test.info().outputPath("store-sortcolors.csv");
  fs.writeFileSync(file, ["Region,Sales,Profit", ...rows.flatMap((r) => [r.join(","), r.join(",")])].join("\n") + "\n");
  // Regions down the side, Sales coloured by the hidden Profit:
  const json = JSON.parse(
    tadFile(file, {
      displayColumns: ["Sales"],
      vpivots: ["Region"],
      pivotHidden: ["Region"],
      columnColors: { Sales: { on: true, palette: "rdbu", by: "Profit" } },
    })
  );
  json.tadFileFormatVersion = 5;
  const fileTad = test.info().outputPath("store-sortcolors.tad");
  fs.writeFileSync(fileTad, JSON.stringify(json, null, 2));
  const { page, grid, controls } = await openInTad(fileTad);
  await expect(page.locator(`.tad-grid-header-cell[data-col-id="Sales"] .tad-grid-bytag`)).toHaveText("by Profit");

  const regions = async () => {
    const out: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      out.push((await grid.cellText(0, i)) ?? "");
    }
    return out;
  };
  const byProfit = (dir: 1 | -1) => (dir < 0 ? ["East", "West", "Central"] : ["Central", "West", "East"]);
  const bySales = ["Central", "East", "West"];

  const menu = page.getByRole("menu", { name: "Sales column" });
  const openMenu = async () => {
    await page.locator(`.tad-grid-header-cell[data-col-id="Sales"]`).click({ button: "right" });
    await expect(menu).toBeVisible();
  };
  await openMenu();
  await menu.getByRole("menuitem", { name: "Sort by Profit (the colors), high to low" }).click();
  await expect.poll(regions).toEqual(byProfit(-1));
  await (controls as NewUIControls).openViewSettings();
  await expect.poll(() => (controls as NewUIControls).shelfOrder("Sort")).toEqual(["Profit"]);

  await openMenu();
  await expect(menu.getByRole("menuitem", { name: /high to low/ }).locator(".tui-mi-check")).toHaveCount(1);
  await menu.getByRole("menuitem", { name: "Sort by Profit (the colors), low to high" }).click();
  await expect.poll(regions).toEqual(byProfit(1));

  // Sorting by Sales itself replaces it:
  await openMenu();
  await menu.getByRole("menuitem", { name: "Sort descending" }).click();
  await expect.poll(regions).toEqual(bySales);

  // A column coloured by its own values has no such items:
  await page.locator(`.tad-grid-header-cell[data-col-id="Sales"]`).click({ button: "right" });
  await menu.getByRole("combobox", { name: "Color by" }).selectOption("");
  await page.keyboard.press("Escape");
  await openMenu();
  await expect(menu.getByRole("menuitem", { name: /the colors/ })).toHaveCount(0);
});
