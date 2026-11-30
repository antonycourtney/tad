/*
 * Smoke tests for a packaged or installed Tad (doc/installed-build-tests.md):
 * the checks a package can fail and dist/ can't. They run only with
 * TAD_E2E_APP set to the app's executable (see doc/building.md), and are
 * tagged @installed:
 *
 *   TAD_E2E_APP=/path/to/Tad npx playwright test --grep @installed
 *
 * Each test also checks that nothing went wrong quietly: no error dialog,
 * and no error in the app's log.
 */
import { spawn, spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { pathToFileURL } from "url";
import { ElectronApplication, Page } from "@playwright/test";
import { DomGrid } from "./dom-grid";
import { APP_VERSION, expect, INSTALLED_APP, OpenOptions, TadWindow, test } from "./fixtures";
import { N_ROWS, PARQUET_FILE, PIVOT_TAD_FILE, REGIONS, testFile } from "./test-data";

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

/**
 * The app's resources folder: Tad.app/Contents/Resources on macOS, resources
 * beside Tad.exe or tad elsewhere; or TAD_E2E_RESOURCES, where TAD_E2E_APP
 * is a script that starts Tad elsewhere (in a container, or a Flatpak).
 */
const resourcesDir = (exe: string): string =>
  process.env.TAD_E2E_RESOURCES ||
  (process.platform === "darwin" ? path.resolve(exe, "..", "..", "Resources") : path.join(path.dirname(exe), "resources"));

const EXAMPLE_CSV = INSTALLED_APP ? path.join(resourcesDir(INSTALLED_APP), "examples", "movie_metadata.csv") : "";
const EXAMPLE_ROWS = 5043;

/**
 * The command a user types for Tad: on Linux, `tad` (CI sets
 * TAD_E2E_COMMAND); elsewhere, the executable.
 */
const TAD_COMMAND = process.env.TAD_E2E_COMMAND || INSTALLED_APP || "";

/** Where each run's picture of the app goes (published by CI). */
const PICTURES_DIR = path.join(__dirname, "..", "e2e-results", "installed-pictures");
const pictureName = () => process.env.TAD_E2E_LABEL ?? `${process.platform}-${process.arch}`;

/** A window's grid, once it shows rows. */
async function gridOf(page: Page): Promise<DomGrid> {
  const grid = new DomGrid(page);
  await grid.waitForData();
  return grid;
}

type OpenInTad = (file: string, options?: OpenOptions) => Promise<TadWindow>;

/** Tad's windows (not the Quick Start's). */
const tadWindows = (app: ElectronApplication) => app.windows().filter((p) => !p.isClosed() && p.url().endsWith("/index.html"));

/** Run the app's executable to its end, as from a shell. */
function runApp(args: string[], userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-e2e-run-"))) {
  return spawnSync(INSTALLED_APP!, args, {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, TAD_USER_DATA_DIR: userDataDir, TAD_NO_UPDATE_CHECK: "1" },
  });
}

/** Start the executable again while Tad runs (sharing its user data, so it hands its arguments over), and wait for it to exit. */
function launchAgain(args: string[], cwd: string, userDataDir: string): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(INSTALLED_APP!, args, {
      cwd,
      stdio: "ignore",
      env: { ...process.env, TAD_TEST_HOOKS: "1", TAD_USER_DATA_DIR: userDataDir, TAD_NO_UPDATE_CHECK: "1" },
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code));
  });
}

/** A shell command line's quoting of a path. */
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Run a shell command in a terminal, as a user does (`script` gives it a
 * pseudo-terminal), while Tad runs: Tad reads piped data only when started
 * from a terminal. Resolves with the command's exit status.
 */
function inTerminal(command: string, userDataDir: string): Promise<number | null> {
  const args =
    process.platform === "darwin" ? ["-q", "/dev/null", "sh", "-c", command] : ["-q", "-e", "-c", command, "/dev/null"];
  const env: NodeJS.ProcessEnv = { ...process.env, TAD_USER_DATA_DIR: userDataDir, TAD_NO_UPDATE_CHECK: "1" };
  delete env.TAD_TEST_HOOKS; // (which turns reading stdin off)
  return new Promise((resolve, reject) => {
    const child = spawn("script", args, { stdio: "ignore", env });
    child.on("error", reject);
    child.on("exit", (code) => resolve(code));
  });
}

/** The labels of the app's menus, at every level. */
const menuLabels = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(({ Menu }) => {
    const labels: string[] = [];
    const walk = (items: Electron.MenuItem[]) => {
      for (const item of items) {
        labels.push(item.label);
        if (item.submenu) {
          walk(item.submenu.items);
        }
      }
    };
    walk(Menu.getApplicationMenu()?.items ?? []);
    return labels;
  });

/** electron-log's timestamp for a time: `2026-11-29 23:05:48.927`, local time. */
const logTime = (d: Date): string => {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
  );
};

test.describe("an installed Tad", { tag: "@installed" }, () => {
  test.skip(!INSTALLED_APP, "set TAD_E2E_APP to a packaged or installed Tad's executable");

  // Every launch in a test, so that afterEach can check each for errors:
  let launched: { app: ElectronApplication; logsDir: string }[] = [];
  let started = new Date();

  test.beforeEach(() => {
    launched = [];
    // (A second earlier: electron-log's clock and this one may differ by a few ms.)
    started = new Date(Date.now() - 1000);
  });

  /** Launch the app on a file, and record it for the checks after the test. */
  const open = async (openInTad: OpenInTad, file: string, options?: OpenOptions): Promise<TadWindow> => {
    const tad = await openInTad(file, options);
    const logsDir = await tad.app.evaluate(({ app }) => app.getPath("logs"));
    launched.push({ app: tad.app, logsDir });
    return tad;
  };

  test.afterEach(async () => {
    for (const { app, logsDir } of launched) {
      // No error dialog (recorded, with TAD_TEST_HOOKS=1):
      const dialogs = await app.evaluate(() => (global as any).__tadErrorDialogs ?? []).catch(() => []);
      expect(dialogs, "error dialogs").toEqual([]);
      // No error in the log since the test started. (On Windows Tad keeps no
      // log file: app/main.ts.)
      if (process.platform !== "win32") {
        const logFile = path.join(logsDir, "main.log");
        expect(fs.existsSync(logFile), `${logFile} exists`).toBe(true);
        const since = logTime(started);
        const errors = fs
          .readFileSync(logFile, "utf8")
          .split("\n")
          .filter((line) => line.startsWith("[") && line.slice(1, 24) >= since && line.includes("] [error]"));
        expect(errors, `errors in ${logFile}`).toEqual([]);
      }
    }
  });

  test("it's the packaged app, of the version being built, from outside the checkout", async ({ openInTad }) => {
    const { app } = await open(openInTad, EXAMPLE_CSV);
    const info = await app.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      version: app.getVersion(),
      appPath: app.getAppPath(),
    }));
    expect(info.packaged).toBe(true);
    expect(info.version).toBe(APP_VERSION);
    // (From inside the checkout, its node_modules could stand in for a file the package lacks.)
    const rel = path.relative(REPO_ROOT, info.appPath);
    expect(rel.startsWith("..") || path.isAbsolute(rel), `${info.appPath} is outside ${REPO_ROOT}`).toBe(true);
  });

  test("the package has DuckDB's native package, for this platform", () => {
    // (Checked here, as without it Tad can't start, and the other tests can only say that.)
    // (The app's architecture: the test runner's, unless TAD_E2E_ARCH says,
    // as for an Intel Mac build run under Rosetta.)
    const pkg = `node-bindings-${process.platform}-${process.env.TAD_E2E_ARCH || process.arch}`;
    const dir = path.join(resourcesDir(INSTALLED_APP!), "app.asar.unpacked", "node_modules", "@duckdb", pkg);
    expect(fs.existsSync(path.join(dir, "duckdb.node")), `the package has @duckdb/${pkg}, in ${dir}`).toBe(true);
  });

  test("the example CSV opens, with all its rows", async ({ openInTad }) => {
    expect(fs.existsSync(EXAMPLE_CSV), `the package has the example CSV, ${EXAMPLE_CSV}`).toBe(true);
    const { grid } = await open(openInTad, EXAMPLE_CSV);
    await grid.expectRowCount(EXAMPLE_ROWS);
  });

  test("a Parquet file opens (DuckDB's native package, as packaged)", async ({ openInTad }) => {
    const { grid } = await open(openInTad, testFile(PARQUET_FILE));
    await grid.expectRowCount(N_ROWS);
  });

  test("a saved view opens, with its pivot", async ({ openInTad }) => {
    // Pivoted by region > country: the total row, then one row for each region.
    const { grid } = await open(openInTad, testFile(PIVOT_TAD_FILE));
    await grid.expectRowCount(1 + REGIONS.length);
    const labels: (string | null)[] = [];
    for (let r = 1; r <= REGIONS.length; r++) {
      labels.push(await grid.cellText(0, r));
    }
    expect([...labels].sort()).toEqual([...REGIONS].sort());
  });

  test("a pivot and a sort, built in the window; and a picture of it", async ({ openInTad }) => {
    const { page, grid, controls } = await open(openInTad, EXAMPLE_CSV, { windowSize: { width: 1200, height: 760 } });
    await controls.setPivot(["country"]);
    await controls.setSort([["country", "desc"]]);
    await expect.poll(() => grid.cellText(0, 0)).toBe("West Germany");
    fs.mkdirSync(PICTURES_DIR, { recursive: true });
    await page.screenshot({ path: path.join(PICTURES_DIR, `${pictureName()}.png`) });
  });

  test("a relative path, from another folder, with spaces in its names", async ({ openInTad }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad e2e "));
    fs.mkdirSync(path.join(dir, "some data"));
    fs.copyFileSync(EXAMPLE_CSV, path.join(dir, "some data", "movie metadata.csv"));
    const { grid } = await open(openInTad, path.join("some data", "movie metadata.csv"), { cwd: dir });
    await grid.expectRowCount(EXAMPLE_ROWS);
  });

  test("a second launch while Tad runs opens a second window (#129)", async ({ openInTad }) => {
    const { app, userDataDir } = await open(openInTad, EXAMPLE_CSV);
    expect(await launchAgain([testFile(PARQUET_FILE)], os.tmpdir(), userDataDir)).toBe(0);
    await expect.poll(() => tadWindows(app).length).toBe(2);
    const second = tadWindows(app).find((p) => p !== tadWindows(app)[0])!;
    await (await gridOf(second)).expectRowCount(N_ROWS);
  });

  test("a second launch with a relative path, from another folder, opens that file", async ({ openInTad }) => {
    const { app, userDataDir } = await open(openInTad, EXAMPLE_CSV);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-e2e-cwd-"));
    fs.copyFileSync(testFile(PARQUET_FILE), path.join(dir, "orders.parquet"));
    expect(await launchAgain(["orders.parquet"], dir, userDataDir)).toBe(0);
    await expect.poll(() => tadWindows(app).length).toBe(2);
    const second = tadWindows(app)[1];
    await (await gridOf(second)).expectRowCount(N_ROWS);
  });

  test("a file URL opens, as a Linux file manager passes one (the desktop entry's %U)", async ({ openInTad }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad e2e "));
    const file = path.join(dir, "movie metadata.csv");
    fs.copyFileSync(EXAMPLE_CSV, file);
    const { grid } = await open(openInTad, pathToFileURL(file).href);
    await grid.expectRowCount(EXAMPLE_ROWS);
  });

  test("a second launch naming a file that isn't there says so", async ({ openInTad }) => {
    const { app, userDataDir } = await open(openInTad, EXAMPLE_CSV);
    expect(await launchAgain(["no-such-file.csv"], os.tmpdir(), userDataDir)).toBe(0);
    const dialogs = () => app.evaluate(() => (global as any).__tadErrorDialogs ?? []);
    await expect.poll(dialogs).toEqual([
      expect.objectContaining({ title: "Couldn't open no-such-file.csv", msg: expect.stringContaining("There's no file at") }),
    ]);
    // (Expected here, so not one for the check after the test.)
    await app.evaluate(() => ((global as any).__tadErrorDialogs = []));
    expect(tadWindows(app).length).toBe(1);
  });

  test("the tad command, from a terminal, opens a file, and data piped to it", async ({ openInTad }) => {
    test.skip(process.platform === "win32", "a command for macOS and Linux");
    const { app, userDataDir } = await open(openInTad, EXAMPLE_CSV);
    // `tad orders.parquet`:
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-e2e-cmd-"));
    fs.copyFileSync(testFile(PARQUET_FILE), path.join(dir, "orders.parquet"));
    expect(await inTerminal(`cd ${shellQuote(dir)} && ${shellQuote(TAD_COMMAND)} orders.parquet`, userDataDir)).toBe(0);
    await expect.poll(() => tadWindows(app).length).toBe(2);
    await (await gridOf(tadWindows(app)[1])).expectRowCount(N_ROWS);
    // `cat movie_metadata.csv | tad`, as the Quick Start shows:
    expect(await inTerminal(`cat ${shellQuote(EXAMPLE_CSV)} | ${shellQuote(TAD_COMMAND)}`, userDataDir)).toBe(0);
    await expect.poll(() => tadWindows(app).length).toBe(3);
    await (await gridOf(tadWindows(app)[2])).expectRowCount(EXAMPLE_ROWS);
  });

  test("on Windows, a .tad file opened through the shell, as a double-click does, opens in the running Tad", async ({ openInTad }) => {
    test.skip(process.platform !== "win32", "Windows' file types (Linux's are checked in the desktop entry)");
    const { app, userDataDir } = await open(openInTad, EXAMPLE_CSV);
    // Start-Process opens a file with the app registered for its type, as Explorer does:
    const tadFile = testFile(PIVOT_TAD_FILE).replace(/'/g, "''");
    const shell = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Start-Process -FilePath '${tadFile}'`], {
      encoding: "utf8",
      timeout: 60_000,
      env: { ...process.env, TAD_TEST_HOOKS: "1", TAD_USER_DATA_DIR: userDataDir, TAD_NO_UPDATE_CHECK: "1" },
    });
    expect(shell.status, shell.stderr).toBe(0);
    await expect.poll(() => tadWindows(app).length, { timeout: 30_000 }).toBe(2);
    const second = tadWindows(app)[1];
    await (await gridOf(second)).expectRowCount(1 + REGIONS.length);
  });

  test("--version and --help print, and exit with 0", () => {
    const version = runApp(["--version"]);
    expect(version.status, version.stderr).toBe(0);
    expect(version.stdout.trim()).toBe(APP_VERSION);
    const help = runApp(["--help"]);
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain("Synopsis");
  });

  test("the Quick Start opens on the first run, with its pictures", async ({ openInTad }) => {
    const { app } = await open(openInTad, EXAMPLE_CSV, { firstRun: true });
    const quickStart = async () => app.windows().find((p) => p.url().endsWith("quickstart.html"));
    await expect.poll(quickStart).toBeTruthy();
    const page = (await quickStart())!;
    await expect(page.getByRole("heading", { name: "Tad Quick Start" })).toBeVisible();
    await expect
      .poll(() => page.locator("img").evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).naturalWidth === 0).length))
      .toBe(0);
    expect(await page.locator("img").count()).toBeGreaterThan(0);
  });

  test("the menus have About and the update checks", async ({ openInTad }) => {
    const { app } = await open(openInTad, EXAMPLE_CSV);
    const labels = await menuLabels(app);
    for (const label of ["About Tad", "Check for Updates…", "Check for Updates at Launch"]) {
      expect(labels).toContain(label);
    }
  });

  test("what updates need is there: app-update.yml (macOS, and Windows' installer)", async ({ openInTad }) => {
    const portable = /portable/i.test(path.basename(INSTALLED_APP ?? ""));
    test.skip(process.platform === "linux" || portable, "Tad links to new versions here, and doesn't install them");
    const { app } = await open(openInTad, EXAMPLE_CSV);
    const resources = await app.evaluate(() => process.resourcesPath);
    const yml = path.join(resources, "app-update.yml");
    expect(fs.existsSync(yml), `${yml} exists`).toBe(true);
    expect(fs.readFileSync(yml, "utf8")).toMatch(/provider: github/);
  });
});
