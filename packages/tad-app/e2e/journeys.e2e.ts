/*
 * The critical user journeys of doc/cujs.md, as the Direct design does them
 * (doc/direct-plan.md, phase 1): each test takes the journey's steps in the
 * new UI's sidebar, one action per step as doc/cujs.md counts them, and
 * checks the view they make.
 */
import * as fs from "fs";
import * as path from "path";
import { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { GridDriver } from "./grid-driver";
import { DomGrid } from "./dom-grid";
import { NewUIControls } from "./new-ui-controls";
import { PARQUET_FILE, queryOrders, REGIONS, tadFile, testFile } from "./test-data";
import { UI_IMPL } from "./view-controls";

test.skip(UI_IMPL !== "new", "for the new UI");

const MOVIES = path.resolve(__dirname, "..", "csv", "movie_metadata.csv");

const sidebar = (page: Page) => page.getByRole("complementary", { name: "View settings" });
const button = (page: Page, name: string) => sidebar(page).getByRole("button", { name, exact: true });
const row = (page: Page, c: string) => sidebar(page).locator(`.tui-mrow[data-column="${c}"]`);
const toast = (page: Page) => page.getByRole("status").filter({ has: page.locator(".tui-toast-action") });

/** The first of the grid's first `n` rows whose pivot cell starts with `text` (once loaded). */
const findRow = async (grid: GridDriver, text: string, n = 30): Promise<number> => {
  const find = async () => {
    for (let r = 0; r < n; r++) {
      if (((await grid.cellText(0, r)) ?? "").trim().startsWith(text)) {
        return r;
      }
    }
    return -1;
  };
  await expect.poll(find, { message: `a row ${text} in the first ${n}` }).toBeGreaterThanOrEqual(0);
  return find();
};

const expectNumber = async (grid: GridDriver, col: number, row: number, expected: number) =>
  expect
    .poll(async () => Number(((await grid.cellText(col, row)) ?? "").replace(/,/g, "")))
    .toBeCloseTo(expected, 1);

/** Journey 1's steps 1 to 5, in the Direct design: 9 actions, all in the column list. */
const journey1 = async (page: Page, controls: NewUIControls) => {
  await controls.openViewSettings();
  // 1. The All row's Show box hides every column:
  await button(page, "Show all columns").click();
  await expect(button(page, "Show all columns")).toHaveAttribute("aria-pressed", "false");
  // 2. Show gross and movie_imdb_link:
  await button(page, "Show gross").click();
  await button(page, "Show movie_imdb_link").click();
  // 3. Pivot by country, then director_name:
  await button(page, "Pivot by country").click();
  await button(page, "Pivot by director_name").click();
  await expect.poll(() => controls.shelfOrder("Rows")).toEqual(["country", "director_name"]);
  // 4. Sort by gross: ascending, then descending:
  await button(page, "Sort by gross").click();
  await button(page, "Sort by gross").click();
  await expect(controls.shelf("Sort").getByRole("button", { name: "Sort gross ascending" })).toBeVisible();
  // 5. Label the leaf rows with movie_title (a column list, as Filter's: 2
  // actions, or 3 with a search):
  await sidebar(page).getByRole("button", { name: "Label leaf rows with", exact: true }).click();
  const leafList = page.getByRole("dialog", { name: "Label leaf rows with" });
  await leafList.getByRole("textbox", { name: "Find a column to label leaf rows with" }).fill("movie_t");
  await leafList.getByRole("menuitemradio", { name: "movie_title", exact: true }).click();
  await expect(sidebar(page).getByRole("button", { name: "Label leaf rows with", exact: true })).toHaveText("movie_title");
};

test("journey 1: the top-grossing directors in each country", async ({ openInTad }) => {
  const { page, grid, controls } = await openInTad(MOVIES);
  await journey1(page, controls as NewUIControls);

  // Only gross and movie_imdb_link are columns (pivoting by country and
  // director_name didn't show them: step 1 had hidden them already):
  await expect.poll(() => grid.columnIds()).toEqual(["_pivot", "gross", "movie_imdb_link"]);
  // 6. Open USA (the biggest), Steven Spielberg (the biggest there) and Tim Burton:
  const usa = await findRow(grid, "USA");
  await grid.clickCell(0, usa);
  await expect.poll(() => grid.cellText(0, usa + 1)).toMatch(/^Steven Spielberg/);
  const burton = await findRow(grid, "Tim Burton");
  await grid.clickCell(0, burton);
  await grid.clickCell(0, usa + 1);
  // Spielberg's films, labelled by their titles, highest gross first:
  await expect.poll(() => grid.cellText(0, usa + 2)).toMatch(/^E\.T\. the Extra-Terrestrial/);
});

test("journey 1b: with budget, and a filter of three conditions", async ({ openInTad }) => {
  const { page, grid, controls } = await openInTad(MOVIES);
  const nc = controls as NewUIControls;
  await journey1(page, nc);
  await button(page, "Show budget").click();
  await expect.poll(() => grid.columnIds()).toEqual(["_pivot", "gross", "movie_imdb_link", "budget"]);
  await controls.setFilter("all", [
    { column: "gross", op: "NOTNULL" },
    { column: "budget", op: "NOTNULL" },
    { column: "budget", op: "GE", value: 10_000_000 },
  ]);
  await expect(page.locator(".tui-filterbar .tui-chip")).toHaveCount(3);
  const usa = await findRow(grid, "USA");
  await grid.clickCell(0, usa);
  await expect.poll(() => grid.cellText(0, usa + 1)).toMatch(/^Steven Spielberg/);
});

test("journey 3: compare groups, several columns changed at once", async ({ openInTad }) => {
  const { page, grid, controls } = await openInTad(testFile(PARQUET_FILE));
  const nc = controls as NewUIControls;
  await controls.setShowTotalsRow(true);

  // 1. Pivot by region, then product (which hides them as columns):
  await button(page, "Pivot by region").click();
  await button(page, "Pivot by product").click();
  await expect(button(page, "Show region")).toHaveAttribute("aria-pressed", "false");
  await expect(row(page, "region").locator(".tui-mname")).not.toHaveClass(/tui-off/);
  // 2. Hide country and note:
  await button(page, "Show country").click();
  await button(page, "Show note").click();
  await expect.poll(() => grid.columnIds()).not.toContain("country");

  // 3. Click quantity, Shift-click revenue; Avg in the card's Aggregate:
  await row(page, "quantity").locator(".tui-mname").click();
  await row(page, "revenue").locator(".tui-mname").click({ modifiers: ["Shift"] });
  const card = nc.card;
  await expect(card).toHaveAttribute("aria-label", "Settings for 3 columns");
  await card.getByRole("combobox", { name: "Aggregate" }).selectOption("avg");
  await expect(toast(page)).toContainText("Set 3 columns to Avg");
  // The totals row (quantity is an integer, so its average is a whole number, under Automatic):
  const qtyCol = await grid.columnIndex("quantity");
  const priceCol = await grid.columnIndex("unit_price");
  await expectNumber(grid, qtyCol, 0, Math.round(await queryOrders("avg(quantity)")));
  for (const c of ["quantity", "unit_price", "revenue"]) {
    await expect(row(page, c).locator(".tui-tag").first()).toHaveText("Avg");
  }

  // The toast's Undo puts all three back:
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expectNumber(grid, qtyCol, 0, await queryOrders("sum(quantity)"));
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectNumber(grid, qtyCol, 0, Math.round(await queryOrders("avg(quantity)")));

  // 4. Click unit_price, Shift-click revenue; Custom; one decimal place fewer:
  await row(page, "unit_price").locator(".tui-mname").click();
  await row(page, "revenue").locator(".tui-mname").click({ modifiers: ["Shift"] });
  await expect(card).toHaveAttribute("aria-label", "Settings for 2 columns");
  await card.getByRole("button", { name: "Custom", exact: true }).click();
  await expect(card.locator('output[aria-label="Decimal places"]')).toHaveText("2");
  await card.getByRole("button", { name: "One fewer decimal place" }).click();
  await expect(card.locator('output[aria-label="Decimal places"]')).toHaveText("1");
  await expect.poll(() => grid.cellText(priceCol, 0)).toMatch(/^[\d,]+\.\d$/);
  // quantity keeps its type default:
  await expect(row(page, "quantity").locator(".tui-tag")).toHaveCount(1);
  await expect(row(page, "unit_price").locator(".tui-tag")).toHaveCount(2);

  // 5. Click revenue; a palette under Colors:
  await row(page, "revenue").locator(".tui-mname").click();
  await expect(card).toHaveAttribute("aria-label", "Settings for revenue");
  await card.getByRole("group", { name: "Colors" }).getByRole("button", { name: "Greens" }).click();
  await expect(card.getByRole("button", { name: "Greens" })).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "revenue").locator('.tui-tag[title="Colored: Greens, its own"]')).toHaveCount(1);
  // Each region (the top level) is coloured from the regions' range, the highest darkest;
  // the totals row isn't coloured:
  const dom = grid as DomGrid;
  const revCol = await grid.columnIndex("revenue");
  const avgs = await Promise.all(
    REGIONS.map((r) => queryOrders("avg(revenue)", `region = '${r}'`))
  );
  const top = REGIONS[avgs.indexOf(Math.max(...avgs))];
  const topRow = await findRow(grid, top);
  await expect(dom.cell(revCol, topRow)).toHaveClass(/tad-grid-colored/);
  await expect(dom.cell(revCol, topRow)).toHaveCSS("background-color", "rgb(0, 109, 44)");
  await expect(dom.cell(revCol, topRow)).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(dom.cell(revCol, topRow)).toHaveAttribute("title", /^revenue: /);
  await expect(dom.cell(revCol, 0)).not.toHaveClass(/tad-grid-colored/);
  // The legend under the header says the range:
  await expect(
    page.locator('.tad-grid-header-cell[data-col-id="revenue"] .tad-grid-legend')
  ).toHaveAttribute("title", /^Colored by value, .* to .* in the top level\. Each level has its own range\.$/);
  // Low → high flips it, and ↺ goes back to the type default (no colours):
  await card.getByRole("button", { name: "Darker for lower values" }).click();
  await expect(dom.cell(revCol, topRow)).toHaveCSS("background-color", "rgb(229, 245, 224)");
  await card.getByRole("button", { name: "Use the Real default (no colors)" }).click();
  await expect(dom.cell(revCol, topRow)).not.toHaveClass(/tad-grid-colored/);
});

test("colours: a type default colours every column of its type, unless one is set not to be", async ({
  openInTad,
}) => {
  const { page, grid, controls } = await openInTad(testFile(PARQUET_FILE));
  const dom = grid as DomGrid;
  await (controls as NewUIControls).openViewSettings();
  await sidebar(page).locator('.tui-defchip[data-kind="integer"]').click();
  const card = sidebar(page).getByRole("group", { name: "Settings for Integer columns" });
  await card.getByRole("group", { name: "Colors" }).getByRole("button", { name: "Greens" }).click();
  await expect(card).toContainText("Every integer column is colored, unless it’s set not to be");
  const qtyCol = await grid.columnIndex("quantity");
  await expect(dom.cell(qtyCol, 1)).toHaveClass(/tad-grid-colored/);
  // quantity's header menu: no colours, its own setting:
  await page.locator('.tad-grid-header-cell[data-col-id="quantity"]').click({ button: "right" });
  await page.getByRole("menuitemradio", { name: "No colors" }).click();
  await page.keyboard.press("Escape");
  await expect(dom.cell(qtyCol, 1)).not.toHaveClass(/tad-grid-colored/);
  await expect(row(page, "quantity").locator('.tui-tag[title="Not colored, its own setting"]')).toHaveCount(1);
});

test("keys act on the selected columns: H hides, R pivots, S sorts", async ({ openInTad }) => {
  const { page, grid, controls } = await openInTad(testFile(PARQUET_FILE));
  const nc = controls as NewUIControls;
  await controls.openViewSettings();
  await row(page, "quantity").locator(".tui-mname").click();
  await row(page, "revenue").locator(".tui-mname").click({ modifiers: ["ControlOrMeta"] });
  await expect(sidebar(page).locator(".tui-sellbl")).toHaveText(/2 selected/);
  // The grid's headers show the selection:
  await expect(page.locator('.tad-grid-header-cell[data-col-id="revenue"]')).toHaveClass(/tad-grid-header-picked/);

  await page.keyboard.press("h");
  await expect(toast(page)).toContainText("Hid 2 columns");
  await expect.poll(() => grid.columnIds()).not.toContain("quantity");
  await page.keyboard.press("h");
  await expect.poll(() => grid.columnIds()).toContain("quantity");

  await page.keyboard.press("s");
  await expect.poll(() => nc.shelfOrder("Sort")).toEqual(["quantity", "revenue"]);

  await page.keyboard.press("Escape");
  await expect(sidebar(page).locator(".tui-sellbl")).toHaveText(/All/);

  // ⌘A selects every listed column:
  await row(page, "region").locator(".tui-mname").click();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(sidebar(page).locator(".tui-sellbl")).toHaveText(/10 selected/);
  await page.keyboard.press("Escape");

  // R pivots by the selection, in list order:
  await row(page, "country").locator(".tui-mname").click();
  await row(page, "region").locator(".tui-mname").click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("r");
  await expect.poll(() => nc.shelfOrder("Rows")).toEqual(["region", "country"]);
  await expect(toast(page)).toContainText("Pivoted the rows by 2 columns, and hid them as columns");
  await grid.expectRowCount(REGIONS.length);
});

test("⌘-click and Shift-click on the grid's headers select columns", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const header = (c: string) => page.locator(`.tad-grid-header-cell[data-col-id="${c}"]`);
  await header("quantity").click({ modifiers: ["ControlOrMeta"] });
  await header("revenue").click({ modifiers: ["Shift"] });
  for (const c of ["quantity", "unit_price", "revenue"]) {
    await expect(row(page, c)).toHaveClass(/tui-picked/);
  }
  // Selecting doesn't sort:
  await expect(header("quantity")).not.toHaveAttribute("aria-sort", /.*/);
  // The header menu of a selected column is for the selection:
  await header("unit_price").click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("3 columns");
  await menu.getByRole("menuitem", { name: "Hide these 3" }).click();
  await expect(header("unit_price")).toHaveCount(0);
  await expect(toast(page)).toContainText("Hid 3 columns");
});

test("journey 7: read someone else's view without opening anything", async ({ openInTad }) => {
  // Pivoted by region (which pivoting hid), sorted by revenue, filtered to
  // quantity of at least 5; note hidden; unit_price has its own aggregation
  // and revenue its own format:
  const file = testFile("journey7.tad");
  const json = JSON.parse(
    tadFile(testFile(PARQUET_FILE), {
      showRoot: true,
      vpivots: ["region"],
      pivotHidden: ["region"],
      displayColumns: ["order_id", "country", "product", "quantity", "unit_price", "revenue", "order_url", "Rec"],
      sortKey: [["revenue", false]],
      aggMap: { unit_price: "avg" },
      columnFormats: {
        revenue: { type: "NumFormatOptions", formatMethod: "toLocaleString", decimalPlaces: 0, commas: true },
      },
      filterExp: {
        expType: "FilterExp",
        op: "AND",
        opArgs: [
          { expType: "BinRelExp", op: "GE", lhs: { expType: "ColRef", colName: "quantity" }, rhs: { expType: "ConstVal", val: 5 } },
        ],
      },
    })
  );
  json.tadFileFormatVersion = 5;
  fs.writeFileSync(file, JSON.stringify(json, null, 2));
  const { page, grid, controls } = await openInTad(file);
  const nc = controls as NewUIControls;
  await controls.openViewSettings();

  // Pivot and sort: on the shelves.
  await expect.poll(() => nc.shelfOrder("Rows")).toEqual(["region"]);
  await expect.poll(() => nc.shelfOrder("Sort")).toEqual(["revenue"]);
  await expect(nc.shelf("Sort")).toContainText("desc");
  // The filter: in the filter bar.
  await expect(page.locator(".tui-filterbar .tui-chip")).toHaveCount(1);
  // Hidden: unticked Show boxes, and dimmed names; a pivoted column isn't dimmed:
  await expect(button(page, "Show note")).toHaveAttribute("aria-pressed", "false");
  await expect(row(page, "note").locator(".tui-mname")).toHaveClass(/tui-off/);
  await expect(button(page, "Show region")).toHaveAttribute("aria-pressed", "false");
  await expect(button(page, "Pivot by region")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "region").locator(".tui-mname")).not.toHaveClass(/tui-off/);
  await expect(sidebar(page).locator(".tui-allrow")).toContainText("2 hidden");
  // Their own aggregation and format: tags on their rows, and nowhere else:
  await expect(row(page, "unit_price").locator(".tui-tag")).toHaveText(["Avg"]);
  await expect(row(page, "revenue").locator(".tui-tag")).toHaveCount(1);
  await expect(sidebar(page).locator(".tui-mrow .tui-tag")).toHaveCount(2);
  // Nothing was opened:
  await expect(nc.card).toHaveCount(0);

  // Then remove the filter: × on its chip. (The totals row's quantity.)
  const qtyCol = await grid.columnIndex("quantity");
  await expectNumber(grid, qtyCol, 0, await queryOrders("sum(quantity)", "quantity >= 5"));
  await page.locator(".tui-filterbar").getByRole("button", { name: /^Remove the quantity/ }).click();
  await expect(page.locator(".tui-filterbar .tui-chip")).toHaveCount(0);
  await expectNumber(grid, qtyCol, 0, await queryOrders("sum(quantity)"));
});
