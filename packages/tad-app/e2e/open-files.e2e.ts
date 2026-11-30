/*
 * Opening files Tad used to trip over: names that are SQL keywords (#260),
 * SQLite databases (#277), dataset folders (#261), columns named like Tad's
 * own (#292), files that aren't UTF-8, and files that don't open (#265).
 */
import * as fs from "fs";
import * as path from "path";
import { DuckDBInstance } from "@duckdb/node-api";
import { ElectronApplication, Page } from "@playwright/test";
import { DomGrid } from "./dom-grid";
import { expect, test } from "./fixtures";
import { N_ROWS, PARQUET_FILE, REC_COLUMN, tadFile, testFile } from "./test-data";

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

test("options meant for Electron, such as --no-sandbox, don't stop the file opening", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("switches.csv");
  fs.writeFileSync(file, "a,b\n1,x\n2,y\n");
  const { app, grid } = await openInTad(file, { extraArgs: ["--no-sandbox", "--ozone-platform-hint=auto"] });
  await grid.expectRowCount(2);
  expect(await errorDialogs(app)).toEqual([]);
});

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

test("a table's own Rec, Rows and Row count columns are its own, and the rows are still counted (#9)", async ({ openInTad }, testInfo) => {
  const file = testInfo.outputPath("rec.csv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "Rec,Rows,Row count,kind\n5,50,500,a\n6,60,600,b\n7,70,700,a\n");
  const { grid, controls } = await openInTad(file);
  // Tad's own row count column is hidden when a table opens:
  expect(await grid.columnIds()).toEqual(["Rec", "Rows", "Row count", "kind"]);
  await grid.expectCellText(0, 1, "6");
  await controls.setPivot(["kind"]);
  await grid.expectRowCount(2);
  // a's sums of its own columns, and its count of rows beside its label:
  await grid.expectCellText(await grid.columnIndex("Rec"), 0, "12");
  await grid.expectCellText(await grid.columnIndex("Rows"), 0, "120");
  await grid.expectCellText(await grid.columnIndex("Row count"), 0, "1,200");
  await expect.poll(() => (grid as DomGrid).pivotCount(0)).toBe("2");
});

test("a view saved before 1.0 that shows and sorts by Rec has the row count there (#9)", async ({ openInTad }, testInfo) => {
  const csv = testInfo.outputPath("kinds.csv");
  fs.mkdirSync(path.dirname(csv), { recursive: true });
  fs.writeFileSync(csv, "kind,v\na,1\nb,2\nc,3\na,4\nc,5\na,6\n");
  // (A .tad file of format version 2, as Tad 0.14 and earlier wrote them.)
  const view = testInfo.outputPath("kinds.tad");
  fs.writeFileSync(
    view,
    tadFile(csv, {
      displayColumns: ["kind", "v", "Rec"],
      vpivots: ["kind"],
      sortKey: [["Rec", false]],
      aggMap: { Rec: "sum" },
    })
  );
  const { grid } = await openInTad(view);
  const dom = grid as DomGrid;
  await grid.expectRowCount(3);
  expect(await grid.columnIds()).toContain(REC_COLUMN);
  expect(await dom.headerTitles()).toContain("Row count");
  // Sorted by the row count, most first: a (3), c (2), b (1).
  const col = await grid.columnIndex(REC_COLUMN);
  await grid.expectCellText(col, 0, "3");
  await grid.expectCellText(col, 1, "2");
  await grid.expectCellText(col, 2, "1");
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

// On Windows, a file a program holds open can be locked against others.
// Tad copies a CSV into DuckDB when it opens it, and DuckDB opens a Parquet
// file for each query, so neither should stay locked while Tad shows it.
for (const kind of ["CSV", "Parquet"]) {
  test(`another program can overwrite, rename and delete a ${kind} file Tad shows (#212)`, async ({ openInTad }, testInfo) => {
    const file = testInfo.outputPath(kind === "CSV" ? "shown.csv" : "shown.parquet");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (kind === "CSV") {
      fs.writeFileSync(file, "n,s\n1,a\n2,b\n");
    } else {
      fs.copyFileSync(testFile(PARQUET_FILE), file);
    }
    const { grid } = await openInTad(file);
    await grid.expectRowCount(kind === "CSV" ? 2 : N_ROWS);

    const renamed = file + ".renamed";
    fs.renameSync(file, renamed);
    fs.renameSync(renamed, file);
    fs.writeFileSync(file, "overwritten");
    fs.unlinkSync(file);
    expect(fs.existsSync(file)).toBe(false);
    // Tad still shows what it read:
    await grid.expectRowCount(kind === "CSV" ? 2 : N_ROWS);
  });
}

// Views saved by Tad before 0.12 (file format 1) named their file by
// `targetPath`. csv/ keeps one: pivoted by country and director, by gross.
test("a view saved in the first file format opens, with its pivot and sort", async ({ openInTad }, testInfo) => {
  const saved = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "csv", "movie-grossByCountryDirector.tad"), "utf8"));
  expect(saved.tadFileFormatVersion).toBe(1);
  saved.contents.targetPath = path.join(__dirname, "..", "examples", "movie_metadata.csv");
  const file = testInfo.outputPath("format-1.tad");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(saved));
  const { app, grid } = await openInTad(file);
  // The total row, then the countries, the largest gross first:
  await grid.expectCellText(0, 1, "USA");
  expect(await grid.columnIndex("gross")).toBeGreaterThan(0);
  expect(await errorDialogs(app)).toEqual([]);
});
