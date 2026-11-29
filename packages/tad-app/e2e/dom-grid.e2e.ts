/*
 * Tests specific to the DOM grid (TAD_GRID=dom): keyboard navigation,
 * selection, NULL display, and scrolling a table taller than the browser's
 * maximum element height.
 */
import * as fs from "fs";
import { DomGrid, ROW_HEIGHT } from "./dom-grid";
import { expect, test } from "./fixtures";
import { digits } from "./grid-driver";
import {
  BIG_ROWS,
  ensureBigTable,
  ensureWideTable,
  N_ROWS,
  PARQUET_FILE,
  PIVOT_TAD_FILE,
  SORTED_TAD_FILE,
  tadFile,
  testFile,
} from "./test-data";

test.describe("keyboard and selection", () => {
  test("arrow keys move the focus, shift extends the selection", async ({
    openInTad,
  }) => {
    const { grid, page } = await openInTad(testFile(SORTED_TAD_FILE));
    const dom = grid as DomGrid;
    await dom.expectCellText(0, 0, "0");

    await dom.clickCell(0, 0);
    expect(await dom.focusedCell()).toEqual({ row: 0, col: 0 });

    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowRight");
    expect(await dom.focusedCell()).toEqual({ row: 2, col: 1 });

    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowRight");
    expect(await dom.copySelection()).toBe("East\tCountry 00\nWest\tCountry 00");
    // With the columns' titles (#232):
    expect(await dom.copySelectionWithHeaders()).toBe("region\tcountry\nEast\tCountry 00\nWest\tCountry 00");
  });

  test("Cmd/Ctrl+Down jumps to the last row", async ({ openInTad }) => {
    const { grid, page } = await openInTad(testFile(SORTED_TAD_FILE));
    const dom = grid as DomGrid;
    await dom.expectCellText(0, 0, "0");

    await dom.clickCell(0, 0);
    await page.keyboard.press("ControlOrMeta+ArrowDown");
    expect(await dom.focusedCell()).toEqual({ row: N_ROWS - 1, col: 0 });
    await expect
      .poll(async () => digits((await dom.cellText(0, N_ROWS - 1)) ?? ""))
      .toBe(String(N_ROWS - 1));
  });
});

test("small wheel steps move the rows smoothly, and back to the top", async ({
  openInTad,
}) => {
  // A mouse wheel scrolls a few pixels at a time. The rows must follow each
  // step (not only when a new row comes into view), and end exactly at the
  // top after scrolling back up (they used to be left a step too high).
  const { grid, page } = await openInTad(testFile(SORTED_TAD_FILE));
  const dom = grid as DomGrid;
  await dom.expectCellText(0, 0, "0");
  const b = await dom.bounds(1, 3);
  await page.mouse.move(b.x + 5, b.y + 5);

  await page.mouse.wheel(0, 4);
  await expect.poll(() => dom.rowOffset(0)).toBe(-4);

  for (let i = 0; i < 100; i++) {
    await page.mouse.wheel(0, 4);
  }
  await expect.poll(() => dom.rowOffset(20)).toBe(20 * ROW_HEIGHT - 404);
  for (let i = 0; i < 110; i++) {
    await page.mouse.wheel(0, -4);
  }
  await expect.poll(() => dom.rowOffset(0)).toBe(0);
});

test("a NULL in a leaf row is a blank cell, shaded", async ({ openInTad }) => {
  const { grid } = await openInTad(testFile(PARQUET_FILE));
  const dom = grid as DomGrid;
  const urlCol = await dom.columnIndex("order_url");
  // order_url is set for every fourth order:
  await dom.expectCellText(urlCol, 0, "https://example.com/orders/0");
  await expect(dom.cell(urlCol, 0)).not.toHaveClass(/tad-grid-null/);
  await dom.expectCellText(urlCol, 1, "");
  await expect(dom.cell(urlCol, 1)).toHaveClass(/tad-grid-null/);
});

test.describe("10 million rows", () => {
  test.setTimeout(180_000);

  test("scrolls to the end, and the wheel moves 1:1", async ({ openInTad }) => {
    const file = await ensureBigTable();
    const { grid, page } = await openInTad(file);
    const dom = grid as DomGrid;
    await dom.expectRowCount(BIG_ROWS);

    // The scroll area is capped, not 280M pixels tall:
    const scrollHeight = await dom.root
      .locator(".tad-grid-scroller")
      .evaluate((el) => el.scrollHeight);
    expect(scrollHeight).toBeLessThan(11_000_000);

    // Scrollbar to the middle and to the end:
    const idCol = await dom.columnIndex("id");
    for (const target of [BIG_ROWS / 2, BIG_ROWS - 1]) {
      await dom.scrollTo(0, target);
      await expect
        .poll(async () => digits((await dom.cellText(idCol, target)) ?? ""), {
          timeout: 30_000,
        })
        .toBe(String(target));
    }

    // The wheel moves the rows by the pixels scrolled (not ~28x that, as
    // native scrolling over the scaled scroll area would):
    await dom.scrollTo(0, BIG_ROWS / 2);
    await expect
      .poll(async () => digits((await dom.cellText(idCol, BIG_ROWS / 2)) ?? ""))
      .toBe(String(BIG_ROWS / 2));
    const before = await dom.firstVisibleRow();
    const b = await dom.bounds(idCol, before);
    await page.mouse.move(b.x + 5, b.y + 5);
    await page.mouse.wheel(0, 10 * ROW_HEIGHT);
    await expect.poll(() => dom.firstVisibleRow()).toBe(before + 10);
    await page.mouse.wheel(0, -3 * ROW_HEIGHT);
    await expect.poll(() => dom.firstVisibleRow()).toBe(before + 7);
  });
});

test.describe("fonts and column widths", () => {
  test("uses the bundled Inter font, with tabular digits", async ({ openInTad }) => {
    const { grid } = await openInTad(testFile(SORTED_TAD_FILE));
    const dom = grid as DomGrid;
    await dom.expectCellText(0, 0, "0");
    await expect.poll(() => dom.root.evaluate(() => document.fonts.check("12px TadInter"))).toBe(true);
    const widths = await dom.root.evaluate((root) => {
      const cell = root.querySelector('[role="gridcell"]') as HTMLElement;
      const width = (text: string) => {
        const s = document.createElement("span");
        s.textContent = text;
        cell.appendChild(s);
        const w = s.getBoundingClientRect().width;
        s.remove();
        return w;
      };
      return [width("1111111111"), width("0000000000")];
    });
    expect(widths[0]).toBe(widths[1]);
  });

  test("columns are wide enough for their headers and cells", async ({ openInTad }) => {
    const { grid, page } = await openInTad(testFile(SORTED_TAD_FILE));
    const dom = grid as DomGrid;
    await dom.expectCellText(0, 0, "0");
    await page.waitForTimeout(300); // (widths are measured again once fonts load)
    expect(await dom.clippedText()).toEqual([]);
  });

  test("pivot columns are wide enough, including after expanding", async ({
    openInTad,
  }) => {
    const { grid, page } = await openInTad(testFile(PIVOT_TAD_FILE));
    const dom = grid as DomGrid;
    await dom.expectRowCount(6);
    await page.waitForTimeout(300);
    expect(await dom.clippedText()).toEqual([]);
    // Expanding shows leaf rows, with values in columns that were blank:
    await dom.clickCell(0, 2);
    await dom.expectRowCount(26);
    await dom.clickCell(0, 3);
    await expect.poll(() => dom.rowCount()).toBeGreaterThan(26);
    await expect.poll(() => dom.clippedText()).toEqual([]);
  });

  test("a column measured on single rows widens for a pivot's totals", async ({ openInTad }) => {
    // Each amount is 999,999; their sums, 4,999,995,000, are twice as long:
    const file = test.info().outputPath("totals-width.csv");
    const rows = Array.from({ length: 10_000 }, (_, i) => `${i % 2 ? "B" : "A"},999999`);
    fs.writeFileSync(file, ["grp,amount", ...rows].join("\n") + "\n");
    const { grid, page, controls } = await openInTad(file);
    const dom = grid as DomGrid;
    const amount = await dom.columnIndex("amount");
    await dom.expectCellText(amount, 0, "999,999");
    await page.waitForTimeout(300); // (widths are measured again once fonts load)
    await controls.setPivot(["grp"]);
    await dom.expectCellText(amount, 0, "4,999,995,000");
    await expect.poll(() => dom.clippedText()).toEqual([]);
  });
});

test.describe("drag-selecting past an edge scrolls", () => {
  test("down, below the grid", async ({ openInTad }) => {
    const { grid, page } = await openInTad(testFile(SORTED_TAD_FILE));
    const dom = grid as DomGrid;
    await dom.expectCellText(0, 0, "0");
    const start = await dom.bounds(1, 2);
    const body = (await dom.root.locator(".tad-grid-body").boundingBox())!;
    const visibleRows = Math.floor(body.height / ROW_HEIGHT);
    await page.mouse.move(start.x + 5, start.y + 5);
    await page.mouse.down();
    await page.mouse.move(start.x + 5, body.y + body.height + 40, { steps: 5 });
    await expect.poll(() => dom.firstVisibleRow()).toBeGreaterThan(20);
    await page.mouse.up();
    const focus = (await dom.focusedCell())!;
    expect(focus.col).toBe(1);
    expect(focus.row).toBeGreaterThan(visibleRows + 20);
    // The selection runs from the start of the drag to the focused cell:
    const copied = await dom.copySelection();
    expect(copied.split("\n").length).toBe(focus.row - 2 + 1);
  });

  test("right, past the last visible column", async ({ openInTad }) => {
    const { grid, page } = await openInTad(await ensureWideTable());
    const dom = grid as DomGrid;
    await dom.expectCellText(0, 0, "0");
    const start = await dom.bounds(1, 1);
    const scroller = dom.root.locator(".tad-grid-scroller");
    const box = (await scroller.boundingBox())!;
    await page.mouse.move(start.x + 5, start.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 40, start.y + 5, { steps: 5 });
    await expect
      .poll(() => scroller.evaluate((el) => el.scrollLeft))
      .toBeGreaterThan(500);
    await page.mouse.up();
    const focus = (await dom.focusedCell())!;
    expect(focus.row).toBe(1);
    expect(focus.col).toBeGreaterThan(8);
  });
});

test("clicking a link in a cell opens it", async ({ openInTad }) => {
  const { grid, page } = await openInTad(testFile(PARQUET_FILE));
  const dom = grid as DomGrid;
  const urlCol = await dom.columnIndex("order_url");
  await dom.expectCellText(urlCol, 0, "https://example.com/orders/0");
  // Record the URLs Tad asks the system to open, instead of opening them:
  const stubbed = await page.evaluate(() => {
    const { shell } = (window as any).require("electron");
    const opened: string[] = [];
    (window as any).__openedURLs = opened;
    const stub = async (url: string) => {
      opened.push(url);
    };
    shell.openExternal = stub;
    return shell.openExternal === stub;
  });
  expect(stubbed).toBe(true);
  await dom.cell(urlCol, 0).locator("a").click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__openedURLs))
    .toEqual(["https://example.com/orders/0"]);
});

/** Record the URLs Tad asks the system to open, instead of opening them. */
const stubOpenExternal = async (page: import("@playwright/test").Page) => {
  const stubbed = await page.evaluate(() => {
    const { shell } = (window as any).require("electron");
    const opened: string[] = [];
    (window as any).__openedURLs = opened;
    const stub = async (url: string) => {
      opened.push(url);
    };
    shell.openExternal = stub;
    return shell.openExternal === stub;
  });
  expect(stubbed).toBe(true);
};

/** A small file whose values and column names hold markup (bold and italic tags only). */
const markupFile = (): string => {
  const csv = testFile("markup-cells.csv");
  fs.writeFileSync(
    csv,
    [
      "n,name,<i>title</i>,link",
      "1,<b>plain</b>,a &amp; b,http://example.com/<b>x</b>",
      '2,plain,"it\'s ""quoted""",file:///tmp/x.csv',
      "3,more,x,https://example.com/ok",
    ].join("\n") + "\n"
  );
  return csv;
};

test("values and column names show as written, markup included", async ({ openInTad }) => {
  const { grid } = await openInTad(markupFile());
  const dom = grid as DomGrid;
  const titles = await dom.headerTitles();
  const name = titles.indexOf("name");
  const title = titles.indexOf("<i>title</i>");
  const link = titles.indexOf("link");
  expect([name, title, link].every((i) => i >= 0)).toBe(true);
  await dom.expectCellText(name, 0, "<b>plain</b>");
  await dom.expectCellText(title, 0, "a &amp; b");
  await dom.expectCellText(title, 1, `it's "quoted"`);
  await dom.expectCellText(link, 0, "http://example.com/<b>x</b>");
  // Nothing from the file became an element: the only one in a cell is a link's <a>.
  expect(await dom.root.locator("b, i").count()).toBe(0);
  for (const col of [name, title]) {
    expect(await dom.cell(col, 0).locator("*").count()).toBe(0);
  }
  const a = dom.cell(link, 0).locator("a");
  await expect(a).toHaveCount(1);
  expect(await a.locator("*").count()).toBe(0);
  expect(await a.getAttribute("href")).toBe("http://example.com/%3Cb%3Ex%3C/b%3E");
  // A file: address isn't a link:
  await dom.expectCellText(link, 1, "file:///tmp/x.csv");
  await expect(dom.cell(link, 1).locator("a")).toHaveCount(0);
});

test("lists and structs show as JSON text", async ({ openInTad }) => {
  const file = testFile("markup-nested.json");
  fs.writeFileSync(file, JSON.stringify([{ n: 1, tags: ["<b>y</b>", "z"], s: { k: "<b>z</b>" } }]));
  const { grid } = await openInTad(file);
  const dom = grid as DomGrid;
  const titles = await dom.headerTitles();
  await dom.expectCellText(titles.indexOf("tags"), 0, '["<b>y</b>","z"]');
  await dom.expectCellText(titles.indexOf("s"), 0, '{"k":"<b>z</b>"}');
  expect(await dom.root.locator("b").count()).toBe(0);
});

test("only web addresses open, and windows stay on Tad's page", async ({ openInTad }) => {
  const { grid, page } = await openInTad(markupFile());
  const dom = grid as DomGrid;
  await stubOpenExternal(page);
  const link = (await dom.headerTitles()).indexOf("link");
  await dom.expectCellText(link, 1, "file:///tmp/x.csv");
  await dom.clickCell(link, 1);
  await dom.cell(link, 2).locator("a").click();
  await dom.cell(link, 0).locator("a").click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__openedURLs))
    .toEqual(["https://example.com/ok", "http://example.com/%3Cb%3Ex%3C/b%3E"]);

  // The page's policy allows only its own scripts:
  const ran = await page.evaluate(() => {
    const s = document.createElement("script");
    s.textContent = "window.__inlineRan = true";
    document.body.appendChild(s);
    return (window as any).__inlineRan === true;
  });
  expect(ran).toBe(false);
  // The window doesn't open others, or leave Tad's page:
  expect(await page.evaluate(() => window.open("file:///tmp/") === null)).toBe(true);
  const url = page.url();
  const other = testFile("other-page.html");
  fs.writeFileSync(other, "<!DOCTYPE html><p>Another page</p>");
  await page.evaluate((u) => {
    location.href = u;
  }, "file://" + other);
  await page.waitForTimeout(1000);
  expect(page.url()).toBe(url);
  await dom.expectCellText(link, 2, "https://example.com/ok");
});

test("brushing a column histogram filters the rows", async ({ openInTad }) => {
  const file = testFile("orders-histograms.tad");
  fs.writeFileSync(
    file,
    tadFile(testFile(PARQUET_FILE), {
      showColumnHistograms: true,
      sortKey: [["order_id", true]],
    })
  );
  const { grid, page } = await openInTad(file);
  const dom = grid as DomGrid;
  await dom.expectRowCount(N_ROWS);
  const qtyCol = await dom.columnIndex("quantity");
  const histo = dom.root.locator(".tad-grid-histogram-cell").nth(qtyCol).locator("svg").first();
  await expect(histo).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => dom.clippedText()).toEqual([]);
  const b = (await histo.boundingBox())!;
  // Drag across part of the plot (inside the chart's padding):
  const y = b.y + b.height * 0.55;
  await page.mouse.move(b.x + b.width * 0.35, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.55, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => dom.rowCount(), { timeout: 30_000 }).toBeLessThan(N_ROWS);
  expect(await dom.rowCount()).toBeGreaterThan(0);
});
