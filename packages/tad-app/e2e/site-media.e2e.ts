/*
 * The website's video and pictures (doc/site/images/), from a generated
 * table of 2,000,000 store orders. Not part of the normal test run: set
 * SITE_MEDIA=1 to make them again after the UI changes, then run
 * tools/encodeSiteVideo.js for the video.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Locator, Page } from "@playwright/test";
import { DuckDBInstance } from "@duckdb/node-api";
import { expect, test } from "./fixtures";
import { NewUIControls, openNewColumn } from "./new-ui-controls";

test.skip(!process.env.SITE_MEDIA, "set SITE_MEDIA=1 to make the website's video and pictures");

const SITE_IMAGES = path.resolve(__dirname, "..", "..", "..", "doc", "site", "images");
const WORK = process.env.SITE_MEDIA_DIR ?? path.join(os.tmpdir(), "tad-site-media");

/** 2,000,000 orders over 2022–2025, the same each time. */
const ordersFile = async (): Promise<string> => {
  const file = path.join(WORK, "orders.parquet");
  if (fs.existsSync(file)) {
    return file;
  }
  fs.mkdirSync(WORK, { recursive: true });
  const db = await DuckDBInstance.create(":memory:", { threads: "1" });
  const con = await db.connect();
  await con.run("SELECT setseed(0.42)");
  await con.run(`
    CREATE TABLE r AS
    SELECT i, random() AS u1, random() AS u2, random() AS u3, random() AS u4,
           random() AS u5, random() AS u6, random() AS u7, random() AS u8,
           random() AS u9, random() AS u10
    FROM range(2000000) t(i)`);
  await con.run(`
    COPY (
      WITH o AS (
        SELECT i,
          DATE '2022-01-01' + CAST(floor(u1 * 1461) AS INTEGER) AS d,
          CASE WHEN u2 < 0.32 THEN 'West' WHEN u2 < 0.61 THEN 'East' WHEN u2 < 0.84 THEN 'Central' ELSE 'South' END AS region,
          CASE WHEN u3 < 0.60 THEN 'Office Supplies' WHEN u3 < 0.81 THEN 'Furniture' ELSE 'Technology' END AS category,
          CASE WHEN u4 < 0.52 THEN 'Consumer' WHEN u4 < 0.82 THEN 'Corporate' ELSE 'Home Office' END AS segment,
          1 + CAST(floor(u5 * u5 * 9) AS INTEGER) AS qty,
          exp(sqrt(-2 * ln(greatest(u6, 1e-9))) * cos(2 * pi() * u7) * 0.55) AS noise,
          sqrt(-2 * ln(greatest(u9, 1e-9))) * cos(2 * pi() * u10) AS z,
          u8
        FROM r
      ), s AS (
        SELECT *,
          year(d) AS y,
          (CASE category WHEN 'Technology' THEN 96 WHEN 'Furniture' THEN 82 ELSE 21 END)
          * qty * noise
          * (CASE region WHEN 'West' THEN 1.08 WHEN 'East' THEN 1.0 WHEN 'Central' THEN 0.93 ELSE 0.88 END)
          * (1 + (year(d) - 2022) * (CASE region WHEN 'South' THEN 0.03 WHEN 'West' THEN 0.11 ELSE 0.07 END)) AS sales
        FROM o
      )
      SELECT
        printf('O-%07d', i + 1) AS "Order ID",
        d AS "Order Date",
        CAST(y AS VARCHAR) AS "Year",
        region AS "Region",
        category AS "Category",
        segment AS "Segment",
        CAST(round(sales) AS INTEGER) AS "Sales",
        CAST(round(sales * ((CASE category WHEN 'Furniture' THEN 0.03 ELSE 0.17 END) + (u8 - 0.5) * 0.5)) AS INTEGER) AS "Profit",
        qty AS "Quantity",
        CAST(round(greatest(2, 11.5 + 3 * z), 2) AS DECIMAL(8, 2)) AS "Ship Cost"
      FROM s
      ORDER BY d, i
    ) TO '${file}' (FORMAT parquet)`);
  con.closeSync();
  return file;
};

const sidebar = (page: Page) => page.getByRole("complementary", { name: "View settings" });
const row = (page: Page, c: string) => sidebar(page).locator(`.tui-mrow[data-column="${c}"]`);
const shelf = (page: Page, name: string) => sidebar(page).getByRole("group", { name, exact: true });

const FPS = 30;
const FRAME_MS = 1000 / FPS;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const center = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** A pointer, drawn in the page (screenshots don't show the system's). */
const CURSOR = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="28" viewBox="0 0 20 28"><path d="M1.5 1.5 V22.5 L6.8 17.6 L10.4 25.8 L13.6 24.4 L10.1 16.4 H17.2 Z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

/**
 * The video, a frame at a time: the pointer moves on the video's clock, and
 * waits for the app run on the real one, so the app looks as fast as it is.
 */
class Film {
  frames: { file: string; n: number }[] = [];
  private count = 0;
  x = 0;
  y = 0;
  private down = false;
  constructor(private page: Page, private dir: string) {}

  async start(x: number, y: number) {
    await this.page.evaluate((svg) => {
      const d = document.createElement("div");
      d.id = "site-media-cursor";
      d.innerHTML = svg;
      Object.assign(d.style, {
        position: "fixed",
        left: "0px",
        top: "0px",
        zIndex: "2147483647",
        pointerEvents: "none",
        transformOrigin: "1px 1px",
        filter: "drop-shadow(0 1px 1.5px rgba(0,0,0,0.35))",
      });
      document.body.appendChild(d);
    }, CURSOR);
    await this.place(x, y);
  }

  private async place(x: number, y: number) {
    this.x = x;
    this.y = y;
    await this.page.mouse.move(x, y);
    await this.page.evaluate(
      ([x, y, down]) => {
        const d = document.getElementById("site-media-cursor")!;
        d.style.left = `${x - 1}px`;
        d.style.top = `${y - 1}px`;
        d.style.transform = down ? "scale(0.88)" : "none";
      },
      [x, y, this.down ? 1 : 0] as const
    );
  }

  async snap(n: number): Promise<number> {
    const file = `f${String(this.count++).padStart(4, "0")}.png`;
    await this.page.screenshot({ path: path.join(this.dir, file) });
    this.frames.push({ file, n });
    return this.frames.length - 1;
  }

  /** Move the pointer over `ms` of video, eased. */
  async move(x: number, y: number, ms: number) {
    const [x0, y0] = [this.x, this.y];
    const steps = Math.max(1, Math.round(ms / FRAME_MS));
    for (let i = 1; i <= steps; i++) {
      const t = ease(i / steps);
      await this.place(x0 + (x - x0) * t, y0 + (y - y0) * t);
      await this.snap(1);
    }
  }

  /** `ms` of the app as it is, in real time (each frame for as long as it lasted). */
  async hold(ms: number) {
    const t0 = performance.now();
    let prev: { i: number; t: number } | null = null;
    for (;;) {
      const t = performance.now() - t0;
      if (prev) {
        this.frames[prev.i].n = Math.round((Math.min(t, ms) - prev.t) / FRAME_MS);
      }
      if (t >= ms) {
        break;
      }
      prev = { i: await this.snap(1), t };
    }
    this.frames = this.frames.filter((f) => f.n > 0);
  }

  async press() {
    this.down = true;
    await this.page.mouse.down();
    await this.place(this.x, this.y);
    await this.snap(3);
  }

  async release() {
    this.down = false;
    await this.page.mouse.up();
    await this.place(this.x, this.y);
  }

  async click(l: Locator, ms = 700) {
    const c = await center(l);
    await this.move(c.x, c.y, ms);
    await this.snap(4);
    await this.press();
    await this.release();
  }

  /** Drag `from` onto `to` (its middle, or the end past its chips). */
  async drag(from: Locator, to: Locator, where: "middle" | "end" = "middle") {
    const a = await center(from);
    await this.move(a.x, a.y, 650);
    await this.snap(4);
    await this.press();
    // (dnd-kit starts a drag after a few pixels.)
    await this.move(a.x + 6, a.y + 2, 100);
    const b = (await to.boundingBox())!;
    const [x, y] = where === "end" ? [b.x + b.width - 10, b.y + b.height / 2] : [b.x + Math.min(70, b.width / 2), b.y + b.height / 2];
    await this.move(x, y, 800);
    await this.snap(5);
    await this.release();
  }
}

const drag = async (page: Page, from: Locator, to: Locator) => {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(a.x + a.width / 2 + ((b.x - a.x) * i) / steps, a.y + a.height / 2 + ((b.y - a.y) * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(100);
};

/** Drag onto the end of a shelf (past its chips). */
const dragToEnd = async (page: Page, from: Locator, to: Locator) => {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  const [x, y] = [b.x + b.width - 8, b.y + b.height / 2];
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(a.x + a.width / 2 + ((x - a.x - a.width / 2) * i) / steps, a.y + a.height / 2 + ((y - a.y - a.height / 2) * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(100);
};

const THEME: "light" | "dark" = process.env.SITE_MEDIA_THEME === "dark" ? "dark" : "light";

test("the website's video", async ({ openInTad }) => {
  const dir = path.join(WORK, `frames-${THEME}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const size = { width: 1280, height: 720 };
  const { page } = await openInTad(await ordersFile(), { windowSize: size });
  await page.emulateMedia({ colorScheme: THEME });
  await page.getByRole("button", { name: "View settings" }).click();
  await expect(sidebar(page)).toBeVisible();
  await page.waitForTimeout(800); // (the sidebar slides open)
  // (The notice that a pivoted column is hidden would cover the totals.)
  await page.addStyleTag({ content: ".tui-toast { visibility: hidden !important; }" });
  const film = new Film(page, dir);
  await film.start(size.width - 260, size.height - 150);
  await film.hold(1000);

  // Pivot the rows by Region, then Category, with their Pivot boxes:
  const pivotBox = (c: string) => sidebar(page).getByRole("button", { name: `Pivot by ${c}` });
  await film.click(pivotBox("Region"), 800);
  await expect(shelf(page, "Rows").locator(".tui-shelfchip")).toHaveCount(1);
  await film.hold(700);
  await film.click(pivotBox("Category"), 600);
  await expect(shelf(page, "Rows").locator('.tui-shelfchip[data-column="Category"]')).toBeVisible();
  await film.hold(700);
  // And the columns by Year, dragged onto the Columns shelf:
  await film.drag(row(page, "Year").locator(".tui-grip"), shelf(page, "Columns"));
  await expect(page.locator(".tad-grid-header-block")).toHaveCount(1);
  await film.hold(1100);

  // Open the first region:
  await film.click(page.locator(".tad-grid-toggle").first(), 700);
  await film.hold(900);

  // Colours, from the Sales header's menu:
  const block = page.locator(".tad-grid-header-block").first();
  const c = await center(block);
  await film.move(c.x - 40, c.y, 700);
  await film.snap(4);
  await page.mouse.click(c.x - 40, c.y, { button: "right" });
  const swatch = page.getByRole("menuitemradio", { name: /^Blues/ });
  await expect(swatch).toBeVisible();
  await film.hold(400);
  await film.click(swatch, 600);
  await film.hold(700);
  await page.keyboard.press("Escape");
  await film.move(size.width - 260, size.height - 150, 800);
  await film.hold(2200);

  fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify({ fps: FPS, frames: film.frames }, null, 1));
});

// --- The "What's new" pictures ---

const picture = async (page: Page, name: string) => {
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(WORK, `${name}.png`) });
};

/** Sales by region and category, across the years, in blues, the first region open. */
const salesPivot = async (page: Page, controls: NewUIControls) => {
  await controls.openViewSettings();
  await controls.setAllShown(false);
  await controls.setShown("Sales", true);
  await page.addStyleTag({ content: ".tui-toast { visibility: hidden !important; }" });
  await drag(page, row(page, "Region").locator(".tui-grip"), shelf(page, "Rows"));
  await expect(shelf(page, "Rows").locator(".tui-shelfchip")).toHaveCount(1);
  await dragToEnd(page, row(page, "Category").locator(".tui-grip"), shelf(page, "Rows"));
  await expect(shelf(page, "Rows").locator(".tui-shelfchip")).toHaveCount(2);
  await drag(page, row(page, "Year").locator(".tui-grip"), shelf(page, "Columns"));
  await expect(page.locator(".tad-grid-header-block")).toHaveCount(1);
  await page.locator(".tad-grid-header-block").first().click({ button: "right" });
  await page.getByRole("menuitemradio", { name: /^Blues/ }).click();
  await page.keyboard.press("Escape");
  // Open Central, and West (the last row):
  await page.locator(".tad-grid-toggle").first().click();
  await expect(page.locator(".tad-grid-toggle")).toHaveCount(7);
  await page.locator(".tad-grid-toggle").last().click();
  await expect(page.locator(".tad-grid-toggle")).toHaveCount(10);
  await page.locator(".tad-grid-header-cell").first().evaluate((el) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      e.scrollLeft = 0;
    }
  });
};

const PICTURE_SIZE = { width: 1040, height: 600 };

test("picture: a column pivot with colours", async ({ openInTad }) => {
  const { page, controls } = await openInTad(await ordersFile(), { windowSize: PICTURE_SIZE });
  await salesPivot(page, controls as NewUIControls);
  await page.getByRole("button", { name: "View settings" }).click();
  await picture(page, "whats-new-pivot");
});

test("picture: dark mode", async ({ openInTad }) => {
  const { page, controls } = await openInTad(await ordersFile(), { windowSize: PICTURE_SIZE });
  await page.emulateMedia({ colorScheme: "dark" });
  await salesPivot(page, controls as NewUIControls);
  await page.getByRole("button", { name: "View settings" }).click();
  await page.locator(".tad-grid-header-block").first().click({ button: "right" });
  await expect(page.getByRole("menuitemradio", { name: /^Blues/ })).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(WORK, "whats-new-dark.png") });
});

test("picture: the filter bar", async ({ openInTad }) => {
  const { page, controls } = await openInTad(await ordersFile(), { windowSize: PICTURE_SIZE });
  await controls.setFilter("all", [{ column: "Region", op: "IN", value: ["West"] }]);
  await expect(page.locator(".tui-filterbar")).toContainText("West");
  await page.locator(".tui-filterbar .tui-addbtn").click();
  await page.locator('.tui-narrow .tui-mi[data-column="Ship Cost"]').click();
  const pop = page.locator(".tui-pop:not(.tui-narrow)");
  await expect(pop.locator(".tui-hbar").first()).toBeVisible();
  await pop.getByLabel("Min", { exact: true }).fill("9");
  await pop.getByLabel("Max", { exact: true }).fill("16");
  await pop.getByText("Keep rows where it").click();
  await page.waitForTimeout(800);
  await picture(page, "whats-new-filter");
});

test("picture: a calculated column", async ({ openInTad }) => {
  const { page } = await openInTad(await ordersFile(), { windowSize: PICTURE_SIZE });
  const sub = await openNewColumn(page, "Profit");
  await sub.getByRole("menuitem", { name: "Custom expression…" }).click();
  // (It starts as the column's name.)
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("round(100 * Profit / Sales, 1)");
  await page.locator("#tad-fx-name").fill("Margin");
  await expect(page.locator(".tad-grid-header-cell[data-col-id='__fx']")).toContainText("Margin");
  await page.locator(".tui-fxbar [contenteditable], .tui-fxbar textarea").first().click();
  await page.keyboard.press("End");
  await page.waitForTimeout(800);
  await picture(page, "whats-new-formula");
});
