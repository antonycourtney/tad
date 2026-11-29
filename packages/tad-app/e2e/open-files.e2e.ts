/*
 * Opening files Tad used to trip over: names that are SQL keywords (#260),
 * SQLite databases (#277), dataset folders (#261), and columns named like
 * Tad's own (#292).
 */
import * as fs from "fs";
import * as path from "path";
import { DuckDBInstance } from "@duckdb/node-api";
import { Page } from "@playwright/test";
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
