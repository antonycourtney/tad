/*
 * The check for a new version at launch (app/updater.ts, app/updateCheck.ts):
 * what it decides, and, against a feed the test serves in place of GitHub's,
 * that the window shows a notice for a newer version, once a day, and
 * nothing for the same version, a feed that can't be reached, or with the
 * check turned off.
 */
import * as fs from "fs";
import * as http from "http";
import * as os from "os";
import * as path from "path";
import {
  CHECK_INTERVAL_MS,
  compareVersions,
  dueForCheck,
  newerRelease,
  parseSettings,
  releasePage,
  tagVersion,
} from "../app/updateCheck";
import { expect, test } from "./fixtures";
import { testFile, SORTED_TAD_FILE } from "./test-data";

const APP_VERSION: string = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")
).version;

test.describe("what the check decides", () => {
  test("versions compare by number, a pre-release before its release", () => {
    expect(compareVersions("1.0.0", "0.14.0")).toBeGreaterThan(0);
    expect(compareVersions("0.9.0", "0.14.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "1.0.0-rc.1")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-rc.2", "1.0.0-rc.10")).toBeLessThan(0);
    expect(compareVersions("1.0.1", "1.0.0-rc.1")).toBeGreaterThan(0);
  });

  test("a newer release is one whose tag is a later version", () => {
    expect(newerRelease({ tag_name: "v1.0.0" }, "0.14.0")).toBe("1.0.0");
    expect(newerRelease({ tag_name: "v0.14.0" }, "0.14.0")).toBeNull();
    expect(newerRelease({ tag_name: "v0.13.0" }, "0.14.0")).toBeNull();
    expect(newerRelease({ tag_name: "v1.0.0" }, "1.0.0-rc.1")).toBe("1.0.0");
    for (const bad of [{}, { tag_name: "latest" }, { tag_name: 7 }, null, "v2.0.0"]) {
      expect(newerRelease(bad, "0.14.0")).toBeNull();
    }
    expect(tagVersion("v1.2.3-rc.1")).toBe("1.2.3-rc.1");
    expect(releasePage("1.0.1")).toBe("https://github.com/antonycourtney/tad/releases/tag/v1.0.1");
  });

  test("it checks once a day, unless turned off", () => {
    const now = Date.UTC(2026, 11, 1);
    const on = parseSettings(null);
    expect(on).toEqual({ checkAtLaunch: true, lastCheck: 0 });
    expect(dueForCheck(on, now, {})).toBe(true);
    expect(dueForCheck({ checkAtLaunch: true, lastCheck: now - 1000 }, now, {})).toBe(false);
    expect(dueForCheck({ checkAtLaunch: true, lastCheck: now - CHECK_INTERVAL_MS }, now, {})).toBe(true);
    // (A clock set back:)
    expect(dueForCheck({ checkAtLaunch: true, lastCheck: now + 1000 }, now, {})).toBe(true);
    expect(dueForCheck({ checkAtLaunch: false, lastCheck: 0 }, now, {})).toBe(false);
    expect(dueForCheck(on, now, { TAD_NO_UPDATE_CHECK: "1" })).toBe(false);
    expect(parseSettings('{"checkAtLaunch": false, "lastCheck": 5}')).toEqual({ checkAtLaunch: false, lastCheck: 5 });
    expect(parseSettings("not json")).toEqual({ checkAtLaunch: true, lastCheck: 0 });
  });
});

/** A stand-in for GitHub's latest release: answers with `release` (or `status`), and counts requests. */
async function serveFeed(release: object | null, status = 200) {
  let requests = 0;
  const server = http.createServer((_req, res) => {
    requests++;
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(release ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as any).port;
  return {
    url: `http://127.0.0.1:${port}/repos/antonycourtney/tad/releases/latest`,
    requests: () => requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const feedEnv = (url: string, userDataDir: string, more: { [k: string]: string } = {}) => ({
  TAD_UPDATE_FEED: url,
  TAD_UPDATE_CHECK_DELAY: "0",
  TAD_USER_DATA_DIR: userDataDir,
  ...more,
});

test.describe("the check at launch", () => {
  let userDataDir = "";
  test.beforeEach(() => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-e2e-update-"));
  });
  test.afterEach(() => {
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {}
  });

  test("the portable Windows build offers the download, as it can't install", async ({ openInTad }) => {
    const feed = await serveFeed({ tag_name: "v99.0.0" });
    try {
      // (As its launcher sets it:)
      const env = feedEnv(feed.url, userDataDir, { PORTABLE_EXECUTABLE_DIR: os.tmpdir() });
      const { page } = await openInTad(testFile(SORTED_TAD_FILE), { env });
      const toast = page.locator(".tui-toast");
      await expect(toast).toContainText("Tad 99.0.0 is available", { timeout: 30_000 });
      await expect(toast.getByRole("button", { name: "Download…" })).toBeVisible();
      await expect(toast.getByRole("button", { name: "Install…" })).toHaveCount(0);
    } finally {
      await feed.close();
    }
  });

  test("a newer version shows a notice, once a day", async ({ openInTad }) => {
    const feed = await serveFeed({ tag_name: "v99.0.0" });
    try {
      const { app, page } = await openInTad(testFile(SORTED_TAD_FILE), { env: feedEnv(feed.url, userDataDir) });
      const toast = page.locator(".tui-toast");
      await expect(toast).toContainText("Tad 99.0.0 is available", { timeout: 30_000 });
      await expect(toast.getByRole("button", { name: "What's new" })).toBeVisible();
      const install = process.platform === "linux" ? "Download…" : "Install…";
      await expect(toast.getByRole("button", { name: install })).toBeVisible();
      expect(feed.requests()).toBe(1);

      // What's new opens the release's page (recorded, not opened):
      await page.evaluate(() => {
        const { shell } = (window as any).require("electron");
        (window as any).__openedURLs = [];
        shell.openExternal = async (url: string) => (window as any).__openedURLs.push(url);
      });
      await toast.getByRole("button", { name: "What's new" }).click();
      await expect
        .poll(() => page.evaluate(() => (window as any).__openedURLs))
        .toEqual(["https://github.com/antonycourtney/tad/releases/tag/v99.0.0"]);
      await app.close();

      // The next launch the same day doesn't check:
      const again = await openInTad(testFile(SORTED_TAD_FILE), { env: feedEnv(feed.url, userDataDir) });
      await again.page.waitForTimeout(2000);
      expect(feed.requests()).toBe(1);
      await expect(again.page.locator(".tui-toast")).toHaveCount(0);
    } finally {
      await feed.close();
    }
  });

  test("the same version shows nothing", async ({ openInTad }) => {
    const feed = await serveFeed({ tag_name: "v" + APP_VERSION });
    try {
      const { page } = await openInTad(testFile(SORTED_TAD_FILE), { env: feedEnv(feed.url, userDataDir) });
      await expect.poll(() => feed.requests(), { timeout: 30_000 }).toBe(1);
      await page.waitForTimeout(1500);
      await expect(page.locator(".tui-toast")).toHaveCount(0);
    } finally {
      await feed.close();
    }
  });

  test("a feed that fails or can't be reached shows nothing", async ({ openInTad }) => {
    const feed = await serveFeed(null, 500);
    try {
      const { page, app } = await openInTad(testFile(SORTED_TAD_FILE), { env: feedEnv(feed.url, userDataDir) });
      await expect.poll(() => feed.requests(), { timeout: 30_000 }).toBe(1);
      await page.waitForTimeout(1500);
      await expect(page.locator(".tui-toast")).toHaveCount(0);
      await app.close();
    } finally {
      await feed.close();
    }
    // Nothing listening there now:
    fs.rmSync(path.join(userDataDir, "update-check.json"), { force: true });
    const settings = path.join(userDataDir, "update-check.json");
    const { page } = await openInTad(testFile(SORTED_TAD_FILE), { env: feedEnv(feed.url, userDataDir) });
    // (The check is done when it records the time.)
    await expect.poll(() => fs.existsSync(settings), { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(1000);
    await expect(page.locator(".tui-toast")).toHaveCount(0);
  });

  test("TAD_NO_UPDATE_CHECK turns it off", async ({ openInTad }) => {
    const feed = await serveFeed({ tag_name: "v99.0.0" });
    try {
      const { page } = await openInTad(testFile(SORTED_TAD_FILE), {
        env: feedEnv(feed.url, userDataDir, { TAD_NO_UPDATE_CHECK: "1" }),
      });
      await page.waitForTimeout(2500);
      expect(feed.requests()).toBe(0);
      await expect(page.locator(".tui-toast")).toHaveCount(0);
    } finally {
      await feed.close();
    }
  });
});
