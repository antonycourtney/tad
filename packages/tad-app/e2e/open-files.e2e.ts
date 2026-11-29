/*
 * Opening files Tad used to trip over: names that are SQL keywords (#260),
 * SQLite databases (#277), dataset folders (#261), columns named like Tad's
 * own (#292), files that aren't UTF-8, and files that don't open (#265).
 */
import * as fs from "fs";
import * as path from "path";
import { DuckDBInstance } from "@duckdb/node-api";
import { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const sqlString = (s: string) => "'" + s.replace(/'/g, "''") + "'";

async function runDuckDB(sql: string): Promise<void> {
  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  try {
    await conn.run(sql);
  } finally {
    conn.closeSync();
  }
}

const panel = (page: Page) => page.getByRole("complementary", { name: "Data sources" });

/** Error dialogs Tad has shown from the main process (recorded, with TAD_TEST_HOOKS=1). */
const errorDialogs = (app: ElectronApplication) => app.evaluate(() => (global as any).__tadErrorDialogs ?? []);

test("a file named all.csv, with an apostrophe in its folder", async ({ openInTad }, testInfo) => {
  const dir = testInfo.outputPath("it's here");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "all.csv");
  fs.writeFileSync(file, "a,b\n1,x\n2,y\n3,z\n");
  const { grid } = await openInTad(file);
  await grid.expectRowCount(3);
});

test("a Spark-style folder of Parquet files is one table", async ({ openInTad }, testInfo) => {
  const dir = testInfo.outputPath("events.parquet");
  fs.mkdirSync(dir, { recursive: true });
  await runDuckDB(
    `COPY (SELECT range AS i FROM range(3)) TO ${sqlString(path.join(dir, "part-0.parquet"))} (FORMAT parquet);
     COPY (SELECT range AS i FROM range(4)) TO ${sqlString(path.join(dir, "part-1.parquet"))} (FORMAT parquet)`
  );
  fs.writeFileSync(path.join(dir, "_SUCCESS"), "");
  const { grid } = await openInTad(dir);
  await grid.expectRowCount(7);
});

test("a SQLite file lists its tables, and opens them", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("shop.sqlite");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await runDuckDB(
    `ATTACH ${sqlString(file)} AS shop (TYPE sqlite);
     CREATE TABLE shop.people AS SELECT range AS id, 'p' || range AS name FROM range(5);
     CREATE TABLE shop."order" AS SELECT 1 AS x;
     DETACH shop`
  );
  const { page, grid } = await openInTad(file, { waitForData: false });
  const people = panel(page).getByRole("treeitem", { name: /people/ });
  await expect(people).toBeVisible();
  await expect(panel(page).getByRole("treeitem", { name: /order/ })).toBeVisible();
  await people.click();
  await grid.waitForData();
  await grid.expectRowCount(5);
});

test("columns named _id and _depth keep their values, and pivot (#292)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("mongo.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    "_id,_depth,kind\n66d6ac24d5ae08a3e5345804,7,a\n66d6ac24d5ae08a3e5345805,8,b\n66d6ac24d5ae08a3e5345806,9,a\n"
  );
  const { grid, controls } = await openInTad(file);
  await grid.expectCellText(await grid.columnIndex("_id"), 1, "66d6ac24d5ae08a3e5345805");
  await grid.expectCellText(await grid.columnIndex("_depth"), 1, "8");
  await controls.setPivot(["kind"]);
  await grid.expectRowCount(2); // a and b (the totals are in the footer)
  await grid.expectCellText(0, 0, "a");
});

test("a table's own Rec column is shown, and pivots (#9)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("rec.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "Rec,kind\n5,a\n6,b\n7,a\n");
  const { grid, controls } = await openInTad(file);
  expect(await grid.columnIds()).toEqual(["Rec", "kind"]);
  await grid.expectCellText(0, 1, "6");
  await controls.setPivot(["kind"]);
  await grid.expectRowCount(2);
  await grid.expectCellText(await grid.columnIndex("Rec"), 0, "12"); // a's sum
});

test("a CSV that isn't UTF-8 opens as Latin-1 (#265)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("latin1.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from("name,city\nJos\xe9,M\xfcnchen\nAnn,Paris\n", "latin1"));
  const { grid } = await openInTad(file);
  await grid.expectCellText(1, 0, "München");
});

test("a table that doesn't open from the panel says why, in the window (#265)", async ({ openInTad }, testInfo) => {
  const dir = testInfo.outputPath("mixed");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "good.csv"), "a\n1\n");
  fs.writeFileSync(path.join(dir, "broken.parquet"), "not parquet at all");
  const { page, grid } = await openInTad(dir, { waitForData: false });
  await panel(page).getByRole("treeitem", { name: /good/ }).click();
  await grid.waitForData();
  await panel(page).getByRole("treeitem", { name: /broken/ }).click();
  const dialog = page.getByRole("dialog", { name: "Couldn't open broken.parquet" });
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText("Parser options");
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(dialog).toHaveCount(0);
  await grid.expectCellText(0, 0, "1"); // the view is still good.csv's
});

test("a file that doesn't open at startup offers Retry or Close Window (#265)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("broken.parquet");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "not parquet at all");
  const { app } = await openInTad(file, { waitForData: false });
  await expect
    .poll(() => errorDialogs(app))
    .toEqual([expect.objectContaining({ title: "Couldn't open broken.parquet", fatal: true })]);
});

test("Reload reads a changed file again, and keeps the view (#212)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("live.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "n,s\n1,a\n2,b\n");
  const { app, grid, controls } = await openInTad(file);
  await controls.setSort([["n", "desc"]]);
  await grid.expectCellText(0, 0, "2");

  fs.writeFileSync(file, "n,s\n1,a\n2,b\n3,c\n");
  const later = new Date(Date.now() + 10_000);
  fs.utimesSync(file, later, later);
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send("reload-table");
    }
  });
  await grid.expectRowCount(3);
  await grid.expectCellText(0, 0, "3"); // still sorted, descending
});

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
