/*
 * Undo and redo of changes to the view (⌘Z and ⇧⌘Z; Ctrl on Windows and
 * Linux), outside text fields. See tadviewer's undo.ts.
 */
import { Page } from "@playwright/test";
import { expect, GRID_IMPL, test } from "./fixtures";
import { PARQUET_FILE, testFile } from "./test-data";
import { UI_IMPL } from "./view-controls";

test.skip(UI_IMPL !== "new" || GRID_IMPL !== "dom", "for the new UI, with the DOM grid");

const header = (page: Page, column: string) =>
  page.locator(`.tad-grid-header-cell[data-col-id="${column}"]`);

const choose = async (page: Page, column: string, item: string | RegExp) => {
  await header(page, column).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: item }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
};

const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
const redo = (page: Page) => page.keyboard.press("ControlOrMeta+Shift+z");

test("undoes and redoes changes, one at a time", async ({ openInTad }) => {
  const { page } = await openInTad(testFile(PARQUET_FILE));
  await choose(page, "quantity", "Sort descending");
  await expect(header(page, "quantity")).toHaveAttribute("aria-sort", "descending");
  await choose(page, "region", "Hide column");
  await expect(header(page, "region")).toHaveCount(0);

  await undo(page);
  await expect(header(page, "region")).toHaveCount(1);
  await expect(header(page, "quantity")).toHaveAttribute("aria-sort", "descending");
  await undo(page);
  await expect(header(page, "quantity")).not.toHaveAttribute("aria-sort", /.*/);
  // Nothing more to undo:
  await undo(page);
  await expect(header(page, "region")).toHaveCount(1);

  await redo(page);
  await expect(header(page, "quantity")).toHaveAttribute("aria-sort", "descending");
  await redo(page);
  await expect(header(page, "region")).toHaveCount(0);
});

test("in a text field, ⌘Z is the field's", async ({ openInTad }) => {
  const { page } = await openInTad(testFile(PARQUET_FILE));
  await choose(page, "quantity", "Sort descending");
  await page.getByRole("button", { name: "View settings" }).click();
  const search = page
    .getByRole("complementary", { name: "View settings" })
    .getByRole("textbox", { name: "Find a column" });
  await search.fill("reg");
  await search.focus();
  await undo(page);
  // The view's sort is still there:
  await expect(header(page, "quantity")).toHaveAttribute("aria-sort", "descending");
});
