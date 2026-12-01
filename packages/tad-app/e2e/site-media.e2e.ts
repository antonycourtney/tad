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

  /**
   * A caption at the foot of the window, saying what's being done (null hides
   * it): dark on the light theme, light on the dark one.
   */
  async caption(text: string | null) {
    await this.page.evaluate(
      ([t, dark]) => {
        let d = document.getElementById("site-media-caption");
        if (!d) {
          d = document.createElement("div");
          d.id = "site-media-caption";
          Object.assign(d.style, {
            position: "fixed",
            left: "50%",
            bottom: "64px",
            transform: "translateX(-50%)",
            zIndex: "2147483646",
            pointerEvents: "none",
            padding: "9px 18px",
            borderRadius: "10px",
            font: "600 19px/1.3 Inter, -apple-system, system-ui, sans-serif",
            whiteSpace: "nowrap",
            background: dark ? "rgba(245, 245, 244, 0.94)" : "rgba(28, 25, 23, 0.88)",
            color: dark ? "#1c1917" : "#fafaf9",
            boxShadow: "0 4px 16px rgba(0, 0, 0, 0.25)",
          });
          document.body.appendChild(d);
        }
        d.textContent = t ?? "";
        d.style.visibility = t ? "visible" : "hidden";
      },
      [text, THEME === "dark"] as const
    );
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

const THEME: "light" | "dark" = process.env.SITE_MEDIA_THEME === "dark" ? "dark" : "light";
/** What labels the orders when a category is opened. */
const LEAF_LABEL = process.env.SITE_MEDIA_LEAF ?? "Order Date";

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
  await film.hold(800);

  // Pivot the rows by Region, then Category, with their Pivot boxes:
  await film.caption("Pivot the rows by Region and Category");
  const pivotBox = (c: string) => sidebar(page).getByRole("button", { name: `Pivot by ${c}` });
  await film.click(pivotBox("Region"), 800);
  await expect(shelf(page, "Rows").locator(".tui-shelfchip")).toHaveCount(1);
  await film.hold(600);
  await film.click(pivotBox("Category"), 600);
  await expect(shelf(page, "Rows").locator('.tui-shelfchip[data-column="Category"]')).toBeVisible();
  await film.hold(900);

  // And the columns by Year, dragged onto the Columns shelf:
  await film.caption("Drag Year to Columns");
  await film.drag(row(page, "Year").locator(".tui-grip"), shelf(page, "Columns"));
  await expect(page.locator(".tad-grid-header-block")).toHaveCount(1);
  await film.hold(1200);

  // Open the first region:
  await film.caption("Open a region");
  await film.click(page.locator(".tad-grid-toggle").first(), 700);
  await film.hold(1000);

  // Colours, from the Sales header's menu:
  await film.caption("Color Sales by value");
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
  await film.hold(500);

  // Label the rows under the groups with their Order Date:
  await film.caption(`Label each order with its ${LEAF_LABEL}`);
  await film.click(sidebar(page).getByRole("button", { name: "Label leaf rows with", exact: true }), 800);
  const leafList = page.getByRole("dialog", { name: "Label leaf rows with" });
  await expect(leafList).toBeVisible();
  await film.hold(300);
  await film.click(leafList.getByRole("menuitemradio", { name: LEAF_LABEL, exact: true }), 600);
  await expect(leafList).toHaveCount(0);
  await film.hold(500);

  // Open Central's first category, down to its rows:
  await film.caption("Open a category, down to its rows");
  await film.click(page.locator(".tad-grid-toggle").nth(1), 800);
  await film.hold(1600);
  await film.move(size.width - 260, size.height - 150, 800);
  await film.hold(2400);

  fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify({ fps: FPS, frames: film.frames }, null, 1));
});

// --- The "What's new" pictures ---

type Clip = { x: number; y: number; width: number; height: number };

/**
 * A picture for a "What's new" card: the window, or a part of it in the
 * card's shape, as a PNG in WORK and a WebP in doc/site/images. (The WebP is
 * Chromium's, encoded in the app's page.)
 */
const picture = async (page: Page, name: string, clip?: Clip) => {
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  const png = await page.screenshot({ clip });
  fs.writeFileSync(path.join(WORK, `${name}.png`), png);
  const webp = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    return canvas.toDataURL("image/webp", 0.9).split(",")[1];
  }, png.toString("base64"));
  fs.writeFileSync(path.join(SITE_IMAGES, `${name}.webp`), Buffer.from(webp, "base64"));
};

/** A clip of the cards' shape (1040:600), from its left and right edges and its top or bottom. */
const cardClip = (left: number, right: number, edge: { top: number } | { bottom: number }): Clip => {
  const width = Math.round(right - left);
  const height = Math.round((width * 600) / 1040);
  const y = "top" in edge ? edge.top : edge.bottom - height;
  return { x: Math.round(left), y: Math.round(y), width, height };
};

const box = async (l: Locator) => (await l.boundingBox())!;

/** Sales by region and category, across the years, in blues, the first region open. */
const salesPivot = async (page: Page, controls: NewUIControls) => {
  await controls.openViewSettings();
  await controls.setAllShown(false);
  await controls.setShown("Sales", true);
  await page.addStyleTag({ content: ".tui-toast { visibility: hidden !important; }" });
  // With the Pivot boxes, which work in a small window too: a click pivots
  // the rows by a column, and a second click moves it to the columns.
  const pivotBox = (c: string) => sidebar(page).getByRole("button", { name: `Pivot by ${c}` });
  await pivotBox("Region").click();
  await expect(shelf(page, "Rows").locator(".tui-shelfchip")).toHaveCount(1);
  await pivotBox("Category").click();
  await expect(shelf(page, "Rows").locator(".tui-shelfchip")).toHaveCount(2);
  await pivotBox("Year").click();
  await pivotBox("Year").click();
  await expect(shelf(page, "Columns").locator(".tui-shelfchip")).toHaveCount(1);
  await expect(page.locator(".tad-grid-header-block")).toHaveCount(1);
  // (From Sales's settings in the sidebar, which covers its header in a small window.)
  const card = await controls.openCard({ column: "Sales" }, "row");
  await card.getByRole("group", { name: "Colors" }).getByRole("button", { name: "Blues" }).click();
  await expect(page.locator(".tad-grid-colored").first()).toBeVisible();
  await controls.closeCard();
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
const DARK_SIZE = { width: 640, height: 370 };

test("picture: a column pivot with colours", async ({ openInTad }) => {
  const { page, controls } = await openInTad(await ordersFile(), { windowSize: PICTURE_SIZE });
  await salesPivot(page, controls as NewUIControls);
  await page.getByRole("button", { name: "View settings" }).click();
  await page.waitForTimeout(600); // (the sidebar slides shut)
  // The row labels and the first three years:
  const grid = await box(page.locator(".tad-grid").first());
  const y2024 = await box(page.locator('.tad-grid-header-cell[data-col-id="_tad_cp0_2"]'));
  await picture(page, "whats-new-pivot", cardClip(grid.x, y2024.x + y2024.width, { top: grid.y }));
});

test("picture: dark mode", async ({ openInTad }) => {
  // (A smaller window, so the menu is larger in the picture.)
  const { page, controls } = await openInTad(await ordersFile(), { windowSize: DARK_SIZE });
  await page.emulateMedia({ colorScheme: "dark" });
  await salesPivot(page, controls as NewUIControls);
  await page.getByRole("button", { name: "View settings" }).click();
  await page.waitForTimeout(600); // (the sidebar slides shut)
  // The Sales menu, from the left of its header that shows (so the grid
  // stays scrolled to its left edge), scrolled down to its colors:
  const at = await page.locator(".tad-grid-header-block").first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const y = r.top + 10;
    for (let x = r.left + 10; x < r.right; x += 10) {
      if (el.contains(document.elementFromPoint(x, y))) {
        return { x: x + 20, y };
      }
    }
    throw new Error("The Sales header is covered");
  });
  await page.mouse.click(at.x, at.y, { button: "right" });
  const menu = page.locator(".tui-menu.tui-colmenu").first();
  await expect(menu).toBeVisible();
  await menu.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(page.getByRole("menuitemradio", { name: /^Blues/ })).toBeInViewport();
  await page.waitForTimeout(300);
  await picture(page, "whats-new-dark");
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
  // The filter bar's chips and the popup above them:
  const grid = await box(page.locator(".tad-grid").first());
  const popBox = await box(pop);
  const clear = await box(page.locator(".tui-filterbar").getByRole("button", { name: "Clear all" }));
  const right = Math.max(popBox.x + popBox.width, clear.x + clear.width) + 48;
  await picture(page, "whats-new-filter", cardClip(grid.x, right, { bottom: PICTURE_SIZE.height }));
});

test("picture: a calculated column", async ({ openInTad }) => {
  const { page, controls } = await openInTad(await ordersFile(), { windowSize: PICTURE_SIZE });
  // A few columns, so the new one is near the formula:
  const nc = controls as NewUIControls;
  await nc.setAllShown(false);
  for (const c of ["Region", "Category", "Sales", "Profit"]) {
    await nc.setShown(c, true);
  }
  await page.addStyleTag({ content: ".tui-toast { visibility: hidden !important; }" });
  await page.getByRole("button", { name: "View settings" }).click();
  await page.waitForTimeout(600);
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
  // The formula, and the column it makes:
  const grid = await box(page.locator(".tad-grid").first());
  const fx = await box(page.locator(".tui-fxbar").first());
  const margin = await box(page.locator(".tad-grid-header-cell[data-col-id='__fx']"));
  await picture(page, "whats-new-formula", cardClip(grid.x, margin.x + margin.width + 56, { top: fx.y }));
});
