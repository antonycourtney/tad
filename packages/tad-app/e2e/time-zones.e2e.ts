/*
 * Times with a time zone, and a month's label in pivot rows: the cells, the
 * labels and the groups agree.
 */
import * as fs from "fs";
import { DuckDBInstance } from "@duckdb/node-api";
import { expect, test } from "./fixtures";
import { tadFile, testFile } from "./test-data";

const env = { TZ: "America/Los_Angeles" };

/** A view of three times: one is in June in California, but in July in UTC. */
const writeView = async (name: string, viewParams: object): Promise<string> => {
  const parquet = testFile("times.parquet");
  if (!fs.existsSync(parquet)) {
    const db = await DuckDBInstance.create(":memory:");
    const conn = await db.connect();
    await conn.run(`COPY (SELECT * FROM (VALUES
      (1, TIMESTAMPTZ '2024-07-01 02:00:00+00', DATE '2024-04-05'),
      (2, TIMESTAMPTZ '2024-07-15 12:00:00+00', DATE '2024-04-20'),
      (3, TIMESTAMPTZ '2024-07-20 12:00:00+00', DATE '2024-05-01')) t(id, seen, day))
      TO '${parquet.replace(/'/g, "''")}' (FORMAT parquet)`);
    conn.closeSync();
    db.closeSync();
  }
  const file = testFile(name);
  fs.writeFileSync(file, tadFile(parquet, { displayColumns: ["id", "seen", "day"], sortKey: [["id", true]], ...viewParams }));
  return file;
};

test("a time with a time zone shows in this computer's, or in UTC", async ({ openInTad }) => {
  const { page, grid } = await openInTad(await writeView("times.tad", {}), { env });
  const at = await grid.columnIndex("seen");
  await grid.expectCellText(at, 0, "2024-06-30T19:00:00.000-07:00");
  await page.getByRole("columnheader", { name: /seen/ }).hover();
  await page.getByRole("button", { name: "seen column menu" }).click();
  await page.getByRole("menuitem", { name: /Format/ }).click();
  await page.getByRole("button", { name: "UTC", exact: true }).click();
  await grid.expectCellText(at, 0, "2024-07-01T02:00:00.000Z");
  await page.keyboard.press("Escape");
});

const month = (sql: string) => ({
  calcColumns: [{ id: "m", sql, type: /timezone|day/.test(sql) ? "TIMESTAMP" : "TIMESTAMP WITH TIME ZONE" }],
  displayColumns: ["id", "m"],
  vpivots: ["m"],
  sortKey: [["m", true]],
});
const labels = async (grid: any): Promise<(string | null)[]> => {
  const n = await grid.rowCount();
  return Promise.all(Array.from({ length: n }, (_, i) => grid.cellText(0, i)));
};

for (const [what, sql, expected] of [
  ["a date's month", "date_trunc('month', day)", ["2024-04", "2024-05"]],
  ["a time's month, in this computer's time zone", "date_trunc('month', seen)", ["2024-06", "2024-07"]],
  ["a time's month, in UTC", "date_trunc('month', timezone('UTC', seen))", ["2024-07"]],
] as [string, string, string[]][]) {
  test(`pivot rows are labelled like the cells: ${what}`, async ({ openInTad }) => {
    const { grid } = await openInTad(await writeView("months.tad", month(sql)), { env });
    await grid.expectRowCount(expected.length);
    await expect.poll(() => labels(grid)).toEqual(expected);
  });
}
