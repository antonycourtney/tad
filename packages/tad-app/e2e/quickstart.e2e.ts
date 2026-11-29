/*
 * Help › Quick Start Guide (#173): the page shows, with its pictures and the
 * command line setup for this platform, and opens the example.
 */
import * as path from "path";
import { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const MOVIES = path.resolve(__dirname, "..", "examples", "movie_metadata.csv");

test("the Quick Start shows, and opens the example", async ({ openInTad }) => {
  const { app } = await openInTad(MOVIES);
  const quickStart = app.waitForEvent("window", (p: Page) => p.url().endsWith("quickstart.html"));
  await app.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const item of items) {
        if (item.label === "Quick Start Guide") {
          return item;
        }
        const sub = item.submenu ? find(item.submenu.items) : undefined;
        if (sub) {
          return sub;
        }
      }
      return undefined;
    };
    find(Menu.getApplicationMenu()!.items)!.click();
  });
  const page = await quickStart;
  await expect(page.locator("body")).toHaveClass(/in-app/);
  await expect(page.getByRole("heading", { name: "Tad Quick Start" })).toBeVisible();
  await expect(page.locator("#cmd-line-setup .setup")).toContainText("tad");
  await expect
    .poll(() => page.locator("img").evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).naturalWidth === 0).length))
    .toBe(0);
  expect(await page.locator("img").count()).toBe(6);

  const before = app.windows().length;
  await page.getByRole("button", { name: "Open movie_metadata.csv" }).click();
  await expect.poll(() => app.windows().length).toBe(before + 1);
});
