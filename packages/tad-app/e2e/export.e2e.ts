/*
 * Exporting the filtered rows, or the view as shown (#144). The tests open
 * the export dialog as the File menu's Export does, by a message from the
 * main process.
 */
import * as fs from "fs";
import { ElectronApplication, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { N_ROWS, PARQUET_FILE, queryOrders, REGIONS, tadFile, testFile } from "./test-data";

const openExportDialog = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send("open-export-begin-dialog", { openState: true });
    }
  });

test("exports the filtered rows to CSV", async ({ openInTad }, testInfo) => {
  const { app, page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.setFilter("all", [{ column: "region", op: "IN", value: ["North"] }]);
  const rows = N_ROWS / REGIONS.length;
  const rowsText = rows.toLocaleString("en-US");

  await openExportDialog(app);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`Export ${rowsText} rows`);
  await dialog.getByRole("button", { name: "CSV", exact: true }).click();
  await expect(dialog.getByRole("combobox")).toHaveCount(0); // (Parquet's compression)
  const out = testInfo.outputPath("north.csv");
  await dialog.getByRole("textbox", { name: /export to file/i }).fill(out);
  await dialog.getByRole("button", { name: "Export", exact: true }).click();

  const done = page.getByRole("dialog").filter({ hasText: `Exported ${rowsText} rows` });
  await expect(done).toBeVisible({ timeout: 30_000 });
  await done.getByRole("button", { name: "OK" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const lines = fs.readFileSync(out, "utf8").trim().split("\n");
  expect(lines).toHaveLength(rows + 1);
  expect(lines[0]).toContain("region");
});

/** Export the view as shown to a CSV file, and read its lines. */
const exportView = async (app: ElectronApplication, page: Page, rows: number, out: string) => {
  await openExportDialog(app);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "The view as shown" }).click();
  await expect(dialog).toContainText(`Export ${rows} rows`);
  await dialog.getByRole("button", { name: "CSV", exact: true }).click();
  await dialog.getByRole("textbox", { name: /export to file/i }).fill(out);
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  const done = page.getByRole("dialog").filter({ hasText: `Exported ${rows} rows` });
  await expect(done).toBeVisible({ timeout: 30_000 });
  await done.getByRole("button", { name: "OK" }).click();
  return fs.readFileSync(out, "utf8").trim().split("\n");
};

test("exports the view as shown: a pivot's rows, the shown columns (#144)", async ({ openInTad }, testInfo) => {
  const { app, page, grid, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.setPivot(["region"]);
  await controls.setAllShown(false);
  await controls.setShown("quantity", true);
  await controls.setShowTotalsRow(true);
  await expect.poll(() => grid.rowCount()).toBe(REGIONS.length + 1);
  const rows = await grid.rowCount();

  const lines = await exportView(app, page, rows, testInfo.outputPath("view.csv"));
  // The pivot's column, its count of rows, then the shown columns:
  expect(lines[0]).toBe("region,Row count,quantity");
  expect(lines).toHaveLength(rows + 1);
  const sum = (where: string) => queryOrders("sum(quantity)", where);
  expect(lines).toContain(`North,${N_ROWS / REGIONS.length},${await sum("region = 'North'")}`);
  // The totals row has no region:
  expect(lines).toContain(`,${N_ROWS},${await sum("true")}`);
});

test("exports a column pivot as shown, its columns named as in the header (#144)", async ({ openInTad }, testInfo) => {
  const file = testFile("export-colpivot.tad");
  fs.writeFileSync(
    file,
    tadFile(testFile(PARQUET_FILE), {
      vpivots: ["region"],
      colPivot: ["country"],
      values: ["quantity"],
      displayColumns: ["quantity"],
      filterExp: {
        expType: "FilterExp",
        op: "AND",
        opArgs: [{ expType: "BinRelExp", op: "IN", lhs: { expType: "ColRef", colName: "country" }, rhs: { expType: "ConstVal", val: ["Country 00", "Country 01"] } }],
      },
    })
  );
  const { app, page, grid } = await openInTad(file);
  await expect.poll(() => grid.rowCount()).toBe(REGIONS.length);
  const lines = await exportView(app, page, REGIONS.length, testInfo.outputPath("colpivot.csv"));
  expect(lines[0]).toBe("region,Row count,quantity in Country 00,quantity in Country 01,\"quantity, the total\"");
  const sum = (where: string) => queryOrders("sum(quantity)", where);
  const north = "region = 'North'";
  const p0 = await sum(`${north} AND country = 'Country 00'`);
  const p1 = await sum(`${north} AND country = 'Country 01'`);
  const n = await queryOrders("count(*)", `${north} AND country IN ('Country 00', 'Country 01')`);
  expect(lines).toContain(`North,${n},${p0},${p1},${p0 + p1}`);
});
