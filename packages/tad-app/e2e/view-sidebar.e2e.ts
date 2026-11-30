/*
 * The new UI's view settings sidebar (TAD_UI=new; the Direct design, see
 * doc/direct-plan.md): the shelves, the column list, its settings cards and
 * dragging by mouse. Keyboard dragging, and the settings themselves, are
 * covered by view-controls.e2e.ts through the driver; selecting columns and
 * changing several at once by journeys.e2e.ts.
 */
import { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { ensureWideTable, PARQUET_FILE, REC_COLUMN, testFile, WIDE_PARQUET_FILE } from "./test-data";

const sidebar = (page: Page) => page.getByRole("complementary", { name: "View settings" });

const shelf = (page: Page, name: "Rows" | "Sort") =>
  sidebar(page).getByRole("group", { name, exact: true });

const shelfOrder = (page: Page, name: "Rows" | "Sort") =>
  shelf(page, name)
    .locator(".tui-shelfchip")
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.column));

/** The column list's order (shown and hidden columns). */
const listOrder = (page: Page) =>
  sidebar(page)
    .getByRole("list", { name: "Columns" })
    .locator(".tui-mrow[data-column]")
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.column));

const row = (page: Page, c: string) => sidebar(page).locator(`.tui-mrow[data-column="${c}"]`);

/** Check the pivot column's title. */
const expectPivotTitle = async (page: Page, text: string) => {
  await expect(page.locator('.tad-grid-header-cell[data-col-id="_tad_pivot"]')).toContainText(text);
};

/** Drag one element onto another with the mouse, in small steps (as dnd-kit needs). */
const drag = async (page: Page, from: Locator, to: Locator) => {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(
      a.x + a.width / 2 + ((b.x - a.x) * i) / steps,
      a.y + a.height / 2 + ((b.y - a.y) * i) / steps
    );
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  // dnd-kit swallows clicks for 50ms after a drop:
  await page.waitForTimeout(100);
};

test("the shelves: remove, flip the sort, drag to reorder", async ({ openInTad }) => {
  const { page, controls, grid } = await openInTad(testFile(PARQUET_FILE));
  await controls.setPivot(["region", "country"]);
  await controls.setSort([["quantity", "desc"]]);

  // The column list's boxes show each column's place in the pivot, and the
  // shelves join their chips with "›" and "then":
  await expect(sidebar(page).getByRole("button", { name: "Pivot by country" })).toHaveText("2");
  await expect(shelf(page, "Rows")).toContainText("region›country");
  await expect(shelf(page, "Sort").getByRole("button", { name: /^Sort quantity/ })).toHaveText(
    "desc"
  );

  // The sort arrow flips the direction:
  await shelf(page, "Sort").getByRole("button", { name: "Sort quantity ascending" }).click();
  await expect(
    shelf(page, "Sort").getByRole("button", { name: "Sort quantity descending" })
  ).toBeVisible();

  // Drag country before region:
  await drag(
    page,
    shelf(page, "Rows").locator('[data-column="country"] .tui-shelfchip-name'),
    shelf(page, "Rows").locator('[data-column="region"] .tui-shelfchip-name')
  );
  await expect.poll(() => shelfOrder(page, "Rows")).toEqual(["country", "region"]);
  await expectPivotTitle(page, "country › region");

  // × removes:
  // × removes (and shows the column again, as pivoting hid it):
  await expect(sidebar(page).getByRole("button", { name: "Show country" })).toHaveAttribute("aria-pressed", "false");
  await shelf(page, "Rows").getByRole("button", { name: "Remove country from the rows" }).click();
  await expect.poll(() => shelfOrder(page, "Rows")).toEqual(["region"]);
  await expect(sidebar(page).getByRole("button", { name: "Show country" })).toHaveAttribute("aria-pressed", "true");
  await shelf(page, "Sort").getByRole("button", { name: "Remove quantity from the sort" }).click();
  await expect(shelf(page, "Sort")).toContainText("Drag columns here");
  await expect.poll(() => grid.rowCount()).toBe(5);
});

test("the column list: drag to reorder, show all, search", async ({ openInTad }) => {
  const { page, controls, grid } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const before = (await listOrder(page)) as string[];

  // Drag quantity (by its grip) above region:
  await row(page, "quantity").hover();
  await drag(page, row(page, "quantity").locator(".tui-grip"), row(page, "region"));
  const moved = before.filter((c) => c !== "quantity");
  moved.splice(moved.indexOf("region"), 0, "quantity");
  await expect.poll(() => listOrder(page)).toEqual(moved);
  // (The record count column, Row count, is listed but hidden: #9.)
  await expect.poll(() => grid.columnIds()).toEqual(moved.filter((c) => c !== REC_COLUMN));

  // With one column hidden, "all" is mixed; a click shows every column but Row count:
  const all = sidebar(page).getByRole("button", { name: "Show all columns" });
  await controls.setShown("note", false);
  await expect(all).toHaveAttribute("aria-pressed", "mixed");
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => grid.columnIds()).toContain("note");
  expect(await grid.columnIds()).not.toContain(REC_COLUMN);

  // Search narrows the list:
  const search = sidebar(page).getByRole("textbox", { name: "Find a column" });
  await search.fill("ord");
  await expect.poll(() => listOrder(page)).toEqual(["order_id", "order_url"]);
  await search.fill("zzz");
  await expect(sidebar(page)).toContainText("No columns match");
});

test("drag a column onto a shelf", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const search = sidebar(page).getByRole("textbox", { name: "Find a column" });

  // Onto the empty Rows shelf, from a search:
  await search.fill("coun");
  await drag(page, row(page, "country").locator(".tui-grip"), shelf(page, "Rows"));
  await expect.poll(() => shelfOrder(page, "Rows")).toEqual(["country"]);
  await expectPivotTitle(page, "country");
  await search.fill("");

  // Onto a chip, which puts it before that chip:
  await drag(
    page,
    row(page, "region").locator(".tui-grip"),
    shelf(page, "Rows").locator('[data-column="country"]')
  );
  await expect.poll(() => shelfOrder(page, "Rows")).toEqual(["region", "country"]);
  await expectPivotTitle(page, "region › country");

  // Onto the Sort shelf, ascending:
  await drag(page, row(page, "quantity").locator(".tui-grip"), shelf(page, "Sort"));
  await expect.poll(() => shelfOrder(page, "Sort")).toEqual(["quantity"]);
  await expect(sidebar(page).getByRole("button", { name: "Sort by quantity" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
});

test("the settings card marks a column's own settings, and its row shows them", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const tags = row(page, "quantity").locator(".tui-tag");
  await expect(tags).toHaveCount(0);

  // A click on a column's name selects it and opens its card under its row:
  await row(page, "quantity").locator(".tui-mname").click();
  const card = sidebar(page).getByRole("group", { name: "Settings for quantity" });
  await expect(card).toBeVisible();
  await expect(row(page, "quantity")).toHaveClass(/tui-picked/);
  await expect(sidebar(page).locator(".tui-sellbl")).toHaveText(/1 selected/);
  const agg = card.getByRole("combobox", { name: "Aggregate" });
  await expect(agg).toHaveValue("sum");
  await expect(agg).not.toHaveClass(/tui-own/);
  await agg.selectOption("max");
  // Blue: set here. The row's tag says so too:
  await expect(agg).toHaveClass(/tui-own/);
  await expect(tags).toHaveText(["Max"]);
  // ↺ goes back to the type default:
  await card.getByRole("button", { name: /^Use the Integer default/ }).click();
  await expect(agg).toHaveValue("sum");
  await expect(tags).toHaveCount(0);

  // A format of its own is a tag too:
  await controls.setColumnNumberFormat("revenue", { method: "custom", decimals: 1 });
  await expect(row(page, "revenue").locator(".tui-tag")).toHaveCount(1);

  // A second click on the name closes the card:
  await row(page, "quantity").locator(".tui-mname").click();
  await expect(card).toBeVisible();
  await row(page, "quantity").locator(".tui-mname").click();
  await expect(card).toHaveCount(0);

  // The Real default's card says which columns use it; its link goes back:
  await sidebar(page).locator('.tui-defchip[data-kind="real"]').click();
  const def = sidebar(page).getByRole("group", { name: "Settings for Real columns" });
  await expect(def).toContainText("The 2 real columns here start with these");
  await expect(row(page, "unit_price")).toHaveClass(/tui-oftype/);
  await page.keyboard.press("Escape");
  await expect(def).toHaveCount(0);
});

test("leaf row labels are for pivoted views, under the shelves", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const leaf = sidebar(page).getByRole("button", { name: "Label leaf rows with", exact: true });
  await expect(leaf).toHaveCount(0);
  await controls.setPivot(["region"]);
  await expect(leaf).toBeVisible();
  const box = async (l: Locator) => (await l.boundingBox())!;
  const [pivot, label, sort] = [
    await box(shelf(page, "Rows")),
    await box(leaf),
    await box(shelf(page, "Sort")),
  ];
  // (as on the mock-up's Direct boards):
  expect(sort.y).toBeGreaterThan(pivot.y + pivot.height);
  expect(label.y).toBeGreaterThan(sort.y + sort.height);

  // It's the column list the filter bar has (a search, type marks, a tick
  // for the choice), with Nothing first:
  await expect(leaf).toHaveText("Nothing");
  await leaf.click();
  const list = page.getByRole("dialog", { name: "Label leaf rows with" });
  await expect(list.getByRole("menuitemradio").first()).toHaveText("Nothing");
  await expect(list.getByRole("menuitemradio", { name: "Nothing" })).toHaveAttribute("aria-checked", "true");
  await list.getByRole("textbox", { name: "Find a column to label leaf rows with" }).fill("not");
  await expect(list.getByRole("menuitemradio")).toHaveCount(1);
  await expect(list.getByRole("menuitemradio", { name: "note", exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(leaf).toHaveText("note");
  await leaf.click();
  await expect(list.getByRole("menuitemradio", { name: "note" })).toHaveAttribute("aria-checked", "true");
  await list.getByRole("menuitemradio", { name: "Nothing" }).click();
  await expect(leaf).toHaveText("Nothing");

  await controls.setPivot([]);
  await expect(leaf).toHaveCount(0);
});

test("a search clears with its ×, or Esc (which then leaves its popover open)", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const all = ((await listOrder(page)) as string[]).length;
  const search = sidebar(page).getByRole("textbox", { name: "Find a column" });
  const clear = sidebar(page).getByRole("button", { name: "Clear the search" });
  await expect(clear).toHaveCount(0);
  await search.fill("ord");
  await expect.poll(async () => (await listOrder(page)).length).toBe(2);
  await clear.click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(clear).toHaveCount(0);
  await expect.poll(async () => (await listOrder(page)).length).toBe(all);
  await search.fill("ord");
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");

  // In the filter bar's column list, the first Esc clears, and the second closes:
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  const pop = page.getByRole("dialog", { name: "Filter by column" });
  const find = pop.getByRole("textbox", { name: "Find a column to filter" });
  await find.fill("reg");
  await expect(pop.getByRole("menuitem")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(find).toHaveValue("");
  await expect(pop).toBeVisible();
  await expect(pop.getByRole("menuitem")).toHaveCount(all);
  await find.fill("reg");
  await pop.getByRole("button", { name: "Clear the search" }).click();
  await expect(find).toHaveValue("");
  await expect(find).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
});

test("only the shown columns, next to each other, to put them in order", async ({ openInTad }) => {
  const { page, controls, grid } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const all = (await listOrder(page)) as string[];
  // Three of the table's columns far apart in the list (the first, one in the
  // middle, the last). (Not the row count: its buttons have its name, not its id.)
  const own = all.filter((c) => c !== REC_COLUMN);
  const three = [own[0], own[Math.floor(own.length / 2)], own[own.length - 1]];
  await sidebar(page).getByRole("button", { name: "Show all columns" }).click();
  await expect.poll(() => grid.columnIds()).toEqual([]);
  for (const c of three) {
    await controls.setShown(c, true);
  }
  await expect.poll(() => grid.columnIds()).toEqual(three);

  const eye = sidebar(page).getByRole("button", { name: "Only shown columns" });
  await expect(eye).toHaveAttribute("aria-pressed", "false");
  await eye.click();
  await expect(eye).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => listOrder(page)).toEqual(three);
  await expect(sidebar(page).getByRole("textbox", { name: "Find a column" })).toHaveAttribute(
    "placeholder",
    "Find among 3 shown columns"
  );
  await expect(sidebar(page).locator(".tui-allrow .tui-sellbl")).toHaveText("All 3 shown");

  // Drag the last above the first: the grid's order follows.
  const last = row(page, three[2]);
  await last.hover();
  await drag(page, last.locator(".tui-grip"), row(page, three[0]));
  const moved = [three[2], three[0], three[1]];
  await expect.poll(() => listOrder(page)).toEqual(moved);
  await expect.poll(() => grid.columnIds()).toEqual(moved);

  // Hiding one keeps its row (to show it again), until the list is next filtered:
  await controls.setShown(three[1], false);
  await expect.poll(() => grid.columnIds()).toEqual([three[2], three[0]]);
  await expect.poll(() => listOrder(page)).toEqual(moved);
  await eye.click();
  await expect.poll(() => listOrder(page)).toHaveLength(all.length);
  await eye.click();
  await expect.poll(() => listOrder(page)).toEqual([three[2], three[0]]);
  await eye.click();

  // The All menu selects the shown columns:
  await sidebar(page).locator(".tui-allrow .tui-sellbl").click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Shown 2" }).click();
  await expect(sidebar(page).locator(".tui-allrow .tui-sellbl")).toHaveText("2 selected");
});

test("the column lists can be A to Z", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const listed = () =>
    sidebar(page)
      .getByRole("list", { name: "Columns" })
      .locator(".tui-mrow[data-column]")
      .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.column));
  const tableOrder = (await listed()) as string[];
  // (By name: the record count column's is "Row count".)
  const nameOf = (c: string) => (c === REC_COLUMN ? "Row count" : c);
  const az = [...tableOrder].sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: "base" }));
  expect(tableOrder).not.toEqual(az);

  const toggle = sidebar(page).getByRole("button", { name: "List columns A to Z" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect.poll(listed).toEqual(az);
  // A to Z, rows go onto the shelves but don't reorder the grid's columns:
  await expect(
    sidebar(page).getByRole("button", { name: "Drag quantity onto a shelf" })
  ).toBeVisible();
  // Searching keeps the order:
  await sidebar(page).getByRole("textbox", { name: "Find a column" }).fill("r");
  await expect.poll(listed).toEqual(az.filter((c) => nameOf(c).toLowerCase().includes("r")));
  await sidebar(page).getByRole("textbox", { name: "Find a column" }).fill("");

  // "Filter by column" lists the columns the same way, and can switch back:
  await page.locator(".tui-filterbar .tui-addbtn").click();
  const pop = page.getByRole("dialog", { name: "Filter by column" });
  // (After "Any column", the table's own columns: not Row count, which counts the rows.)
  const offered = () =>
    pop
      .getByRole("menuitem")
      .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.column).filter((c) => c !== undefined));
  const own = (cs: string[]) => cs.filter((c) => c !== REC_COLUMN);
  await expect.poll(offered).toEqual(own(az));
  await pop.getByRole("button", { name: "List columns A to Z" }).click();
  await expect.poll(offered).toEqual(own(tableOrder));
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect.poll(listed).toEqual(tableOrder);
});

test("the sidebar's width: drag its edge, or use the keyboard", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const width = async () => Math.round((await sidebar(page).boundingBox())!.width);
  // (once it has finished opening)
  await expect.poll(width).toBe(336);
  const sash = sidebar(page).getByRole("separator", { name: "Sidebar width" });
  const dragBy = async (dx: number, then?: () => Promise<void>) => {
    const b = (await sash.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 200);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + 200, { steps: 5 });
    await then?.();
    await page.mouse.up();
  };

  await dragBy(60);
  await expect.poll(width).toBe(396);
  await expect(sash).toHaveAttribute("aria-valuenow", "396");
  // Escape puts a drag back:
  await dragBy(80, () => page.keyboard.press("Escape"));
  await expect.poll(width).toBe(396);
  // No narrower than 280:
  await dragBy(-300);
  await expect.poll(width).toBe(280);

  // The Data sources panel has the same width:
  await page.getByRole("button", { name: "Data sources" }).click();
  const panel = page.getByRole("complementary", { name: "Data sources" });
  await expect.poll(async () => Math.round((await panel.boundingBox())!.width)).toBe(280);
  await controls.openViewSettings();

  // The keyboard: the arrow keys, Home and End; a double-click for the default:
  await sash.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(width).toBe(296);
  await page.keyboard.press("End");
  await expect.poll(width).toBeGreaterThan(500);
  await sash.dblclick();
  await expect.poll(width).toBe(336);
});

test("the loading overlay leaves the sidebar usable", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  // The overlay shows only while a query takes over half a second; add it as
  // the app does, and check it covers the grid but not the sidebar:
  const covers = await page.evaluate(() => {
    const pane = document.querySelector(".center-app-pane") as HTMLElement;
    const overlay = document.createElement("div");
    overlay.className = "tad-ui tui-loading";
    pane.prepend(overlay);
    const o = overlay.getBoundingClientRect();
    const p = pane.getBoundingClientRect();
    overlay.remove();
    return [o.left - p.left, o.top - p.top, o.width - p.width, o.height - p.height];
  });
  expect(covers).toEqual([0, 0, 0, 0]);
});

test("the column list stays in line with its header when it scrolls", async ({ openInTad }) => {
  // Enough columns for the list to scroll (with a scroll bar that takes
  // space, where the system shows those):
  await ensureWideTable();
  const { page, controls } = await openInTad(testFile(WIDE_PARQUET_FILE));
  await controls.openViewSettings();
  const list = sidebar(page).locator(".tui-vs-scroll");
  await expect(list.locator(".tui-mrow").first()).toBeVisible();
  const centers = (selector: string) =>
    sidebar(page)
      .locator(selector)
      .evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return Math.round(r.left + r.width / 2);
        })
      );

  // Show, Pivot and Sort, the All row's Show box, and a row's boxes:
  const head = await centers(".tui-mhead .tui-tgc");
  expect(head).toHaveLength(3);
  expect(await centers(".tui-allrow .tui-tgc .tui-tg")).toEqual([head[0]]);
  expect(await centers(".tui-vs-scroll .tui-mrow >> nth=0 >> .tui-tgc")).toEqual(head);
  // The selection boxes too:
  const selb = await centers(".tui-allrow .tui-tg >> nth=0");
  expect(await centers(".tui-vs-scroll .tui-mrow >> nth=0 >> .tui-selb")).toEqual(selb);
});

test("the summary row's chevron opens the selection's own card, under that row", async ({ openInTad }) => {
  const { page, controls } = await openInTad(testFile(PARQUET_FILE));
  await controls.openViewSettings();
  const all = (await listOrder(page)) as string[];
  const chev = sidebar(page).locator(".tui-allrow .tui-chev");
  const list = sidebar(page).getByRole("list", { name: "Columns" });

  // With nothing selected: the card for every listed column, which it selects.
  await expect(chev).toHaveAttribute("title", `Settings for all ${all.length}`);
  await chev.click();
  await expect(chev).toHaveAttribute("aria-expanded", "true");
  const card = sidebar(page).locator(".tui-dcard");
  await expect(card.locator(".tui-ititle")).toHaveText(`All ${all.length}`);
  // It's the first thing in the list, above the first row:
  await expect(list.locator(":scope > *").first()).toHaveClass(/tui-cardwrap/);
  for (const c of all) {
    await expect(row(page, c)).toHaveClass(/tui-picked/);
  }
  // The chevron closes it, and clears the selection:
  await chev.click();
  await expect(card).toHaveCount(0);
  await expect(row(page, all[0])).not.toHaveClass(/tui-picked/);

  // Two selected: the card for the two, under the summary row (not under either's row).
  await row(page, "quantity").locator(".tui-mname").click();
  await row(page, "revenue").locator(".tui-mname").click({ modifiers: ["ControlOrMeta"] });
  await expect(card).toHaveAttribute("aria-label", "Settings for 2 columns");
  await expect(list.locator(":scope > *").first()).not.toHaveClass(/tui-cardwrap/);
  await expect(chev).toHaveAttribute("title", "Settings for the 2 selected");
  await chev.click();
  await expect(card.locator(".tui-ititle")).toHaveText("2 selected");
  await expect(list.locator(":scope > *").first()).toHaveClass(/tui-cardwrap/);
  // It stays there as the selection changes:
  await row(page, "unit_price").locator(".tui-mname").click({ modifiers: ["ControlOrMeta"] });
  await expect(card.locator(".tui-ititle")).toHaveText("3 selected");
  await expect(list.locator(":scope > *").first()).toHaveClass(/tui-cardwrap/);
  // A change in it is for all three:
  await card.getByRole("combobox", { name: "Aggregate" }).selectOption("max");
  for (const c of ["quantity", "revenue", "unit_price"]) {
    await expect(row(page, c).locator(".tui-tag")).not.toHaveCount(0);
  }
});
