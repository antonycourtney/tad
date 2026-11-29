/*
 * The Quick Start's screenshots (html/userdocs/images/qs-*.png), from the
 * example movie_metadata.csv, and the website's picture
 * (doc/site/images/tad-site-screenshot.png). Not part of the normal test run:
 * set QUICKSTART_SHOTS=1 to take them again after the UI changes, then run
 * tools/copyQuickStart.js.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { NewUIControls } from "./new-ui-controls";
import { DomGrid } from "./dom-grid";

test.skip(!process.env.QUICKSTART_SHOTS, "set QUICKSTART_SHOTS=1 to take the Quick Start's screenshots");

const MOVIES = path.resolve(__dirname, "..", "examples", "movie_metadata.csv");
const OUT = path.resolve(__dirname, "..", "html", "userdocs", "images");
const windowSize = { width: 880, height: 600 };
const shot = (page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) =>
  page.screenshot({ path: path.join(OUT, `${name}.png`), clip });
const header = (page: Page, column: string) => page.locator(`.tad-grid-header-cell[data-col-id="${column}"]`);

test("the grid, and a column's menu", async ({ openInTad }) => {
  const { page, grid } = await openInTad(MOVIES, { windowSize });
  await page.mouse.move(windowSize.width - 5, windowSize.height - 60);
  await shot(page, "qs-open");
  await (grid as DomGrid).revealColumn(await grid.columnIndex("genres"));
  await header(page, "gross").click({ button: "right" });
  const menu = page.getByRole("menu").first();
  await expect(menu).toBeVisible();
  const b = (await menu.boundingBox())!;
  await shot(page, "qs-header-menu", { x: Math.max(0, b.x - 220), y: 0, width: b.width + 440, height: Math.min(windowSize.height, b.y + b.height + 20) });
});

test("view settings, and a filter", async ({ openInTad }) => {
  const { page, controls } = await openInTad(MOVIES, { windowSize });
  await (controls as NewUIControls).openViewSettings();
  await page.mouse.move(windowSize.width - 5, windowSize.height - 60);
  await page.waitForTimeout(300);
  await shot(page, "qs-sidebar");
  await page.getByRole("button", { name: "View settings" }).click();
  await page.locator(".tui-filterbar .tui-addbtn").click();
  await page.locator('.tui-narrow .tui-mi[data-column="country"]').click();
  const pop = page.locator(".tui-pop:not(.tui-narrow)");
  await expect(pop.locator('.tui-vrow[data-value="USA"]')).toBeVisible();
  await pop.locator('.tui-vrow[data-value="USA"] .tui-vcount').waitFor();
  await page.waitForTimeout(300);
  const b = (await pop.boundingBox())!;
  await shot(page, "qs-filter", { x: 0, y: Math.max(0, b.y - 40), width: Math.min(windowSize.width, b.x + b.width + 360), height: windowSize.height - Math.max(0, b.y - 40) });
});

test("top-grossing movies by country and director", async ({ openInTad }) => {
  const { page, grid, controls } = await openInTad(MOVIES, { windowSize });
  const c = controls as NewUIControls;
  await c.setFilter("all", [{ column: "gross", op: "NOTNULL" }]);
  await c.setPivot(["country", "director_name"]);
  await c.setLeafColumn("movie_title");
  await c.setSort([["gross", "desc"]]);
  await c.moveColumnBefore("gross", "color");
  await page.getByRole("button", { name: "View settings" }).click();
  // Wide enough for the totals:
  await grid.resizeColumn(await grid.columnIndex("gross"), 90);
  // Open the first country, and its first director:
  await grid.clickCell(0, 0);
  await expect.poll(() => grid.rowCount()).toBeGreaterThan(70);
  await grid.clickCell(0, 1);
  await page.keyboard.press("Escape");
  await page.mouse.move(windowSize.width - 5, windowSize.height - 60);
  await page.waitForTimeout(500);
  await shot(page, "qs-pivot");
});

test("data sources: a folder", async ({ openInTad }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-qs-"));
  const folder = path.join(dir, "movies");
  fs.mkdirSync(path.join(folder, "by-decade"), { recursive: true });
  const csv = fs.readFileSync(MOVIES, "utf8");
  fs.writeFileSync(path.join(folder, "movie_metadata.csv"), csv);
  for (const d of ["1990s", "2000s", "2010s"]) {
    fs.writeFileSync(path.join(folder, "by-decade", `movies-${d}.csv`), csv.split("\n").slice(0, 50).join("\n"));
  }
  const { page } = await openInTad(folder, { windowSize, waitForData: false });
  const sources = page.getByRole("button", { name: "Data sources" });
  if ((await sources.getAttribute("aria-pressed")) !== "true") {
    await sources.click();
  }
  await page.getByText("by-decade").first().click();
  await page.getByText("movie_metadata.csv").first().click();
  await expect(page.locator(".tad-grid-header-cell").first()).toBeVisible();
  // (Not the temporary folder's path.)
  await page.addStyleTag({ content: ".tui-dsnote { visibility: hidden; }" });
  await page.mouse.move(windowSize.width - 5, windowSize.height - 60);
  await page.waitForTimeout(500);
  await shot(page, "qs-data-sources");
});

test("the website's picture", async ({ openInTad }) => {
  const size = { width: 1100, height: 540 };
  const { page, grid, controls } = await openInTad(MOVIES, { windowSize: size });
  const c = controls as NewUIControls;
  await c.setFilter("all", [{ column: "gross", op: "NOTNULL" }]);
  await c.setPivot(["country", "director_name"]);
  await c.setLeafColumn("movie_title");
  await c.setSort([["gross", "desc"]]);
  await c.moveColumnBefore("gross", "color");
  await grid.resizeColumn(await grid.columnIndex("gross"), 90);
  await grid.clickCell(0, 0);
  await expect.poll(() => grid.rowCount()).toBeGreaterThan(70);
  await grid.clickCell(0, 1);
  await page.keyboard.press("Escape");
  await c.openViewSettings();
  await page.mouse.move(size.width - 5, size.height - 60);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.resolve(__dirname, "..", "..", "..", "doc", "site", "images", "tad-site-screenshot.png") });
});
