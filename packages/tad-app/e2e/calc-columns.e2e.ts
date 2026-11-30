/*
 * Calculated columns (doc/direct-plan.md, phase 3): a new column from a
 * template, the formula bar's check, preview and fix, and saved columns that
 * open again, are edited, renamed and deleted.
 */
import * as fs from "fs";
import { Page } from "@playwright/test";
import { NewUIControls, openNewColumn } from "./new-ui-controls";
import { expect, test } from "./fixtures";
import { COLUMNS, countOrders, PARQUET_FILE, tadFile, testFile } from "./test-data";

const header = (page: Page, column: string) =>
  page.locator(`.tad-grid-header-cell[data-col-id="${column}"]`);

const bar = (page: Page) => page.locator(".tui-fxbar");
const status = (page: Page) => bar(page).getByRole("status");
const expr = (page: Page) => page.locator("#tad-fx");


const num = (s: string | null) => Number((s ?? "").replace(/,/g, ""));

test("a template makes a column after its source, previewed until it's added", async ({ openInTad }) => {
  const { page, grid } = await openInTad(testFile(PARQUET_FILE));
  const sub = await openNewColumn(page, "note");
  await expect(sub).toContainText("From note");
  await sub.getByRole("menuitem", { name: /^First word/ }).click();
  await expect(page.locator("#tad-fx-name")).toHaveValue("note_first_word");
  await expect(expr(page)).toHaveText("split_part(note, ' ', 1)");
  // Checked, and previewed:
  await expect(status(page)).toContainText("VARCHAR · 1 value, like Order");
  await expect(header(page, "__fx")).toHaveClass(/tad-grid-header-preview/);
  await expect(header(page, "__fx")).toContainText("note_first_word");
  await bar(page).getByRole("button", { name: "Add column" }).click();
  await expect(bar(page)).toHaveCount(0);
  const ids = await grid.columnIds();
  expect(ids.indexOf("note_first_word")).toBe(ids.indexOf("note") + 1);
  await expect(header(page, "note_first_word")).not.toHaveClass(/tad-grid-header-preview/);
  await expect(header(page, "note_first_word").locator(".tad-grid-fxtag")).toHaveCount(1);
  await grid.expectCellText(await grid.columnIndex("note_first_word"), 0, "Order");
});

test("an error, with its fix; Enter adds the column", async ({ openInTad }) => {
  const { page, grid, controls } = await openInTad(testFile(PARQUET_FILE));
  await (controls as NewUIControls).openViewSettings();
  await page.getByRole("button", { name: "New column", exact: true }).click();
  await expect(page.locator("#tad-fx-name")).toBeFocused();
  await page.keyboard.type("price_each");
  await page.keyboard.press("Enter");
  await expect(expr(page)).toBeFocused();
  await page.keyboard.type("revenue / quantty");
  await expect(status(page)).toContainText("There’s no column called “quantty”.");
  await expect(bar(page).getByRole("button", { name: "Add column" })).toBeDisabled();
  await bar(page).getByRole("button", { name: "Use quantity" }).click();
  await expect(expr(page)).toHaveText("revenue / quantity");
  await expect(status(page)).toContainText(/^DOUBLE · from /);
  await expect(header(page, "__fx")).toContainText("price_each");
  await expr(page).press("Enter");
  await expect(bar(page)).toHaveCount(0);
  const price = await grid.cellText(await grid.columnIndex("unit_price"), 0);
  // (The new column's values come a moment after the column: wait for them.)
  const eachCol = await grid.columnIndex("price_each");
  await expect.poll(async () => (await grid.cellText(eachCol, 0)) || null).not.toBeNull();
  expect(num(await grid.cellText(eachCol, 0))).toBeCloseTo(num(price), 1);
});

test("suggestions follow the caret, and insert", async ({ openInTad }) => {
  const { page } = await openInTad(testFile(PARQUET_FILE));
  const sub = await openNewColumn(page, "revenue");
  await sub.getByRole("menuitem", { name: "Custom expression…" }).click();
  await expect(expr(page)).toBeFocused();
  await page.keyboard.type("round(");
  await expect(status(page)).toContainText("round(number, digits)");
  await page.keyboard.type("quan");
  const list = page.getByRole("listbox", { name: "Suggestions" });
  await expect(list.getByRole("option").first()).toContainText("quantity");
  await page.keyboard.press("Tab");
  await expect(expr(page)).toHaveText("revenue round(quantity");
  await expect(list).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(bar(page)).toHaveCount(0);
});

const writeTad = (name: string, viewParams: object): string => {
  const file = testFile(name);
  const json = JSON.parse(tadFile(testFile(PARQUET_FILE), viewParams));
  json.tadFileFormatVersion = 5;
  fs.writeFileSync(file, JSON.stringify(json, null, 2));
  return file;
};

test("saved columns open again; one that doesn't work is listed, to be fixed", async ({ openInTad }) => {
  const file = writeTad("calc-columns.tad", {
    displayColumns: [...COLUMNS, "rev2", "rev4", "bad"],
    calcColumns: [
      { id: "rev2", sql: "revenue * 2", type: "DOUBLE" },
      { id: "rev4", sql: "rev2 * 2", type: "DOUBLE" },
      { id: "bad", sql: "nope + 1", type: "INTEGER" },
    ],
  });
  const { page, grid, controls } = await openInTad(file);
  // (Once the columns are checked and the view has them:)
  await expect
    .poll(async () => {
      const revenue = num(await grid.cellText(await grid.columnIndex("revenue"), 0));
      const rev4 = num(await grid.cellText(await grid.columnIndex("rev4"), 0));
      return revenue > 0 && Math.abs(rev4 - revenue * 4) < 0.05;
    })
    .toBe(true);
  await expect(header(page, "bad")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "The calculated column bad doesn’t work" })).toHaveCount(1);

  await (controls as NewUIControls).openViewSettings();
  const sidebar = page.getByRole("complementary", { name: "View settings" });
  const fxb = (c: string) => sidebar.getByRole("button", { name: `Edit the calculation for ${c}` });
  await expect(fxb("bad")).toHaveClass(/tui-bad/);
  await expect(fxb("bad")).toHaveAttribute("title", /no column called “nope”/);

  // Fix it:
  await fxb("bad").click();
  await expect(bar(page)).toHaveAttribute("aria-label", "Edit bad");
  await expect(status(page)).toContainText("There’s no column called “nope”.");
  await expr(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("quantity + 1");
  await expect(status(page)).toContainText(/^INTEGER · from 2 to 21/);
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(header(page, "bad")).toHaveCount(1);
  await expect(fxb("bad")).not.toHaveClass(/tui-bad/);

  // Rename rev2: rev4 follows.
  await fxb("rev2").click();
  await page.locator("#tad-fx-name").fill("double_rev");
  await bar(page).getByRole("button", { name: "Save" }).click();
  await expect(header(page, "rev2")).toHaveCount(0);
  await expect(header(page, "double_rev")).toHaveCount(1);
  await fxb("rev4").hover();
  await expect(fxb("rev4")).toHaveAttribute("title", "= double_rev * 2 (click to edit)");
  const revenue = num(await grid.cellText(await grid.columnIndex("revenue"), 0));
  await expect
    .poll(async () => num(await grid.cellText(await grid.columnIndex("rev4"), 0)))
    .toBeCloseTo(revenue * 4, 1);

  // Delete it: rev4 stops working, until ⌘Z.
  await header(page, "double_rev").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete column" }).click();
  await expect(header(page, "double_rev")).toHaveCount(0);
  await expect(header(page, "rev4")).toHaveCount(0);
  await expect(fxb("rev4")).toHaveClass(/tui-bad/);
  await expect(
    page.getByRole("status").filter({ hasText: "Deleted double_rev. rev4 used it, so it doesn’t work now." })
  ).toHaveCount(1);
  await page.locator(".tad-grid").click({ position: { x: 5, y: 60 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(header(page, "double_rev")).toHaveCount(1);
  await expect(header(page, "rev4")).toHaveCount(1);
  await expect(fxb("rev4")).not.toHaveClass(/tui-bad/);
});

test("histograms of calculated columns, one using another", async ({ openInTad }) => {
  const file = writeTad("calc-histograms.tad", {
    displayColumns: ["order_id", "revenue", "rev2", "rev4"],
    calcColumns: [
      { id: "rev2", sql: "revenue * 2", type: "DOUBLE" },
      { id: "rev4", sql: "rev2 * 2", type: "DOUBLE" },
    ],
    showColumnHistograms: true,
  });
  const { page } = await openInTad(file);
  for (const c of ["revenue", "rev2", "rev4"]) {
    await expect(page.locator(`.tad-grid-histogram-cell[data-col-id="${c}"] svg`).first()).toBeVisible({ timeout: 30_000 });
  }
});

test("deleting a calculated column that's filtered, coloured, selected and in the histograms", async ({
  openInTad,
}) => {
  const file = writeTad("calc-delete.tad", {
    displayColumns: ["order_id", "revenue", "rev2", "rev3"],
    calcColumns: [
      { id: "rev2", sql: "revenue * 2", type: "DOUBLE" },
      { id: "rev3", sql: "revenue * 3", type: "DOUBLE" },
    ],
    columnColors: { rev2: { palette: "blues" } },
    showColumnHistograms: true,
  });
  const { page, grid, controls } = await openInTad(file);
  const nc = controls as NewUIControls;
  // (Deleting rev2 crashed the window: the filter bar drew its chip after its
  // column had gone. Undoing it did too: the histograms came back before the
  // rows.)
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const all = await countOrders("true");
  const filtered = await countOrders("revenue * 2 > 1000");
  await expect(page.locator(`.tad-grid-histogram-cell[data-col-id="rev2"] svg`).first()).toBeVisible({ timeout: 30_000 });
  await nc.setFilter("all", [{ column: "rev2", op: "GT", value: 1000 }]);
  await grid.expectRowCount(filtered);
  // A chip for rev3, added but not yet a condition:
  const filterBar = page.getByRole("toolbar", { name: "Filter" });
  const chip = (c: string) => filterBar.locator(`.tui-chip[data-column="${c}"]`);
  await filterBar.locator(".tui-addbtn").click();
  await page.locator(`.tui-narrow .tui-mi[data-column="rev3"]`).click();
  await page.locator(".tui-pop:not(.tui-narrow)").getByRole("button", { name: "Close" }).click();
  await expect(chip("rev3")).toHaveCount(1);
  // rev2 selected, with its card open:
  await nc.openViewSettings();
  const sidebar = page.getByRole("complementary", { name: "View settings" });
  await sidebar.locator('.tui-mrow[data-column="rev2"] .tui-mname').click();
  await expect(sidebar).toContainText("1 selected");

  const deleteColumn = async (c: string) => {
    await header(page, c).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete column" }).click();
    await expect(header(page, c)).toHaveCount(0);
  };
  // rev3, whose chip isn't in the view's filter; then rev2, whose is:
  await deleteColumn("rev3");
  await expect(chip("rev3")).toHaveCount(0);
  await expect(chip("rev2")).toHaveCount(1);
  await grid.expectRowCount(filtered);
  await deleteColumn("rev2");
  await expect(chip("rev2")).toHaveCount(0);
  await grid.expectRowCount(all);
  await expect(sidebar).not.toContainText("selected");
  await expect(header(page, "revenue")).toHaveCount(1);

  // ⌘Z twice: rev2 back with its filter, then rev3. (Focus the grid in its
  // rows: a click higher up is in the histograms, and would brush a filter.)
  await page.locator(".tad-grid").click({ position: { x: 5, y: 300 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(header(page, "rev2")).toHaveCount(1);
  await expect(chip("rev2")).toHaveCount(1);
  await grid.expectRowCount(filtered);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(header(page, "rev3")).toHaveCount(1);
  await expect(page.locator(`.tad-grid-histogram-cell[data-col-id="rev3"] svg`).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("a filter on a calculated column, and its export", async ({ openInTad }, testInfo) => {
  const file = writeTad("calc-filter.tad", {
    displayColumns: [...COLUMNS, "rev2"],
    calcColumns: [{ id: "rev2", sql: "revenue * 2", type: "DOUBLE" }],
    filterExp: {
      expType: "FilterExp",
      op: "AND",
      opArgs: [
        { expType: "BinRelExp", op: "GT", lhs: { expType: "ColRef", colName: "rev2" }, rhs: { expType: "ConstVal", val: 1000 } },
      ],
    },
  });
  const { app, page, grid } = await openInTad(file);
  const rows = await countOrders("revenue * 2 > 1000");
  await grid.expectRowCount(rows);

  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send("open-export-begin-dialog", { openState: true });
    }
  });
  const dialog = page.getByRole("dialog");
  const rowsText = rows.toLocaleString("en-US");
  await expect(dialog).toContainText(`Export ${rowsText} rows`);
  await dialog.getByRole("button", { name: "CSV", exact: true }).click();
  const out = testInfo.outputPath("rev2.csv");
  await dialog.getByRole("textbox", { name: /export to file/i }).fill(out);
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  const done = page.getByRole("dialog").filter({ hasText: `Exported ${rowsText} rows` });
  await expect(done).toBeVisible({ timeout: 30_000 });
  await done.getByRole("button", { name: "OK" }).click();
  const lines = fs.readFileSync(out, "utf8").trim().split("\n");
  expect(lines).toHaveLength(rows + 1);
  const head = lines[0].split(",");
  expect(head).toContain("rev2");
  const [revenue, rev2] = [head.indexOf("revenue"), head.indexOf("rev2")];
  const first = lines[1].split(",");
  expect(Number(first[rev2])).toBeCloseTo(Number(first[revenue]) * 2, 1);
});

test("times this row appears: a count of each row's copies, to filter or pivot by (phase 6)", async ({ openInTad }, testInfo) => {
  // Three rows twice, one three times, and four once:
  const rows = ["a,1,x", "b,2,y", "c,3,z", "a,1,x", "d,4,w", "b,2,y", "e,5,v", "c,3,z", "a,1,x", "f,6,u"];
  const file = testInfo.outputPath("repeats.csv");
  fs.mkdirSync(testInfo.outputPath(), { recursive: true });
  fs.writeFileSync(file, ["k,n,s", ...rows].join("\n") + "\n");
  const { page, grid, controls } = await openInTad(file);
  const sub = await openNewColumn(page, "n");
  await sub.getByRole("menuitem", { name: /^Times this row appears/ }).click();
  await expect(page.locator("#tad-fx-name")).toHaveValue("copies");
  await expect(expr(page)).toHaveText("count(*) OVER (PARTITION BY k, n, s)");
  await expect(status(page)).toContainText("BIGINT");
  await bar(page).getByRole("button", { name: "Add column" }).click();
  await expect(bar(page)).toHaveCount(0);

  const copies = await grid.columnIndex("copies");
  const count = (k: string) => rows.filter((r) => r.startsWith(k + ",")).length;
  for (let i = 0; i < rows.length; i++) {
    const k = (await grid.cellText(0, i))!;
    await grid.expectCellText(copies, i, String(count(k)));
  }

  // Filtered to the repeats, the counts are still the whole table's:
  await controls.setFilter("all", [{ column: "copies", op: "GT", value: 1 }]);
  await grid.expectRowCount(rows.filter((r) => count(r[0]) > 1).length);
  // ...and filtering another column too doesn't change them:
  await controls.setFilter("all", [
    { column: "copies", op: "GT", value: 1 },
    { column: "k", op: "EQ", value: "a" },
  ]);
  await grid.expectRowCount(3);
  await grid.expectCellText(copies, 0, "3");
});
