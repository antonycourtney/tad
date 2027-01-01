/*
 * Amazon S3: an S3 connection's buckets in Data sources, exporting from one,
 * and the question before a saved view uses an AWS profile. The profiles are
 * made up, and the server is this computer's.
 */
import * as fs from "fs";
import * as http from "http";
import { AddressInfo } from "net";
import * as path from "path";
import { ElectronApplication, Locator } from "@playwright/test";
import { expect, INSTALLED_APP, test } from "./fixtures";
import { N_ROWS, PARQUET_FILE, tadFile, testFile } from "./test-data";

// (An installed app has no test hooks for the question's answer.)
test.skip(INSTALLED_APP !== null, "needs the test hooks");

let server: http.Server;
let keys: Set<string>; // the access keys that requests were signed with, with their session tokens
let objects: { [key: string]: Buffer };
let env: { [name: string]: string };
let dir: string;

const xml = (res: http.ServerResponse, body: string) =>
  res.writeHead(200, { "content-type": "application/xml" }).end(`<?xml version="1.0" encoding="UTF-8"?>${body}`);

test.beforeEach(async ({}, testInfo) => {
  keys = new Set();
  const parquet = fs.readFileSync(testFile(PARQUET_FILE));
  objects = {
    "sales/orders.parquet/region=all/part-0.parquet": parquet,
    "sales/orders-2.parquet": parquet,
    "readme.pdf": Buffer.from("-"),
  };
  server = http.createServer((req, res) => {
    const key = /Credential=([^/]+)/.exec(req.headers.authorization ?? "")?.[1];
    keys.add(`${key} ${req.headers["x-amz-security-token"] ?? "-"}`);
    const url = new URL(req.url!, "http://x");
    const name = decodeURIComponent(url.pathname).replace(/^\/shared\/?/, "");
    if (url.pathname === "/") {
      xml(res, "<ListAllMyBucketsResult><Buckets><Bucket><Name>shared</Name></Bucket></Buckets></ListAllMyBucketsResult>");
    } else if (url.searchParams.has("list-type")) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const delimiter = url.searchParams.get("delimiter");
      const folders = new Set<string>();
      const files: string[] = [];
      for (const k of Object.keys(objects).filter((k) => k.startsWith(prefix))) {
        const i = delimiter ? k.indexOf(delimiter, prefix.length) : -1;
        i >= 0 ? folders.add(k.slice(0, i + 1)) : files.push(k);
      }
      xml(
        res,
        "<ListBucketResult><Name>shared</Name><IsTruncated>false</IsTruncated>" +
          files
            .map((k) => `<Contents><Key>${k}</Key><LastModified>2025-01-01T00:00:00.000Z</LastModified><ETag>"x"</ETag><Size>${objects[k].length}</Size></Contents>`)
            .join("") +
          Array.from(folders, (p) => `<CommonPrefixes><Prefix>${p}</Prefix></CommonPrefixes>`).join("") +
          "</ListBucketResult>"
      );
    } else if (objects[name]) {
      const data = objects[name];
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
      const from = range ? Number(range[1]) : 0;
      const to = range && range[2] !== "" ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
      res.writeHead(range ? 206 : 200, {
        "content-length": to - from + 1,
        "accept-ranges": "bytes",
        ...(range ? { "content-range": `bytes ${from}-${to}/${data.length}` } : {}),
        etag: '"x"',
        "last-modified": "Wed, 01 Jan 2025 00:00:00 GMT",
      });
      res.end(req.method === "HEAD" ? undefined : data.subarray(from, to + 1));
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  dir = testInfo.outputPath("aws");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "config"), "[profile sales]\nregion = us-east-1\n");
  fs.writeFileSync(path.join(dir, "credentials"), "[sales]\naws_access_key_id = SALES\naws_secret_access_key = s\n");
  env = {
    AWS_CONFIG_FILE: path.join(dir, "config"),
    AWS_SHARED_CREDENTIALS_FILE: path.join(dir, "credentials"),
    AWS_ENDPOINT_URL_S3: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    AWS_EC2_METADATA_DISABLED: "true",
    // Default credentials, which the profile's requests mustn't use:
    AWS_ACCESS_KEY_ID: "ENVKEY",
    AWS_SECRET_ACCESS_KEY: "envsecret",
    AWS_SESSION_TOKEN: "ENVTOKEN",
  };
});
test.afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const savedView = (name: string): string => {
  const view = JSON.parse(tadFile("", {}));
  view.contents.dsPath = {
    sourceId: { providerName: "s3", resourceId: '{"profile":"sales","path":"s3://shared/"}' },
    path: [".", "sales", "orders-2.parquet"],
  };
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(view));
  return file;
};

const questions = (app: ElectronApplication): Promise<{ message: string; detail: string }[]> =>
  app.evaluate(() => (global as any).__tadQuestions ?? []);

test("an S3 connection: its folders, a Parquet folder as one table, and export", async ({ openInTad }, testInfo) => {
  const { app, page, grid } = await openInTad(path.dirname(testFile(PARQUET_FILE)), { waitForData: false, env });
  const panel = page.getByRole("complementary", { name: "Data sources" });
  await panel.getByRole("button", { name: "Add an S3 connection" }).click();
  const add = page.getByRole("dialog");
  await add.getByRole("combobox").selectOption("sales");
  await add.getByRole("textbox").fill("shared");
  await add.getByRole("button", { name: /^(Add|Connect)/ }).click();
  await expect(add).toBeHidden();

  await panel.getByRole("treeitem", { name: /^sales$/ }).click();
  const folder = panel.getByRole("treeitem", { name: "orders.parquet", exact: true }).last();
  await expect(folder).not.toHaveAttribute("aria-expanded", /./);
  await folder.click();
  await grid.waitForData();
  await grid.expectRowCount(N_ROWS);

  // The export reads the connection's own database:
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().forEach((w) => w.webContents.send("open-export-begin-dialog", { openState: true }));
  });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "CSV", exact: true }).click();
  const out = testInfo.outputPath("s3.csv");
  await dialog.getByRole("textbox", { name: /export to file/i }).fill(out);
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("dialog").filter({ hasText: "Exported 100,000 rows" })).toBeVisible({ timeout: 30_000 });
  expect(fs.readFileSync(out, "utf8").trim().split("\n")).toHaveLength(N_ROWS + 1);

  expect(Array.from(keys)).toEqual(["SALES -"]);
});

test("removing an S3 connection can be undone, and it's kept for next time", async ({ openInTad }) => {
  const { page, userDataDir } = await openInTad(path.dirname(testFile(PARQUET_FILE)), { waitForData: false, env });
  const kept = () => JSON.parse(fs.readFileSync(path.join(userDataDir, "data-sources.json"), "utf8")).sources.length;
  const panel = page.getByRole("complementary", { name: "Data sources" });
  const source = panel.getByRole("treeitem", { name: /^Amazon S3/ });
  await expect(source).toBeVisible();
  const order = () => panel.locator('[role=treeitem][aria-level="1"]').allTextContents();
  // (The folder is listed once it has been read, which can be after Amazon S3.)
  await expect.poll(async () => (await order()).length).toBe(2);
  const before = await order();
  await source.hover();
  await panel.getByRole("button", { name: /^Remove Amazon S3/ }).click();
  await expect(source).toBeHidden();
  await expect(panel.getByRole("status")).toContainText("Removed Amazon S3");
  expect(kept()).toBe(0);
  // (It looks like something to click, not like the text before it.)
  const color = (l: Locator) => l.evaluate((e) => getComputedStyle(e).color);
  const undo = panel.getByRole("button", { name: "Undo" });
  expect(await color(undo)).not.toBe(await color(panel.getByRole("status").locator("span")));
  await undo.click();
  await expect(source).toBeVisible();
  await expect(panel.getByRole("status")).toBeHidden();
  expect(await order()).toEqual(before);
  expect(kept()).toBe(1);
});

test("a saved view that would use an AWS profile asks first: no", async ({ openInTad }) => {
  const { app, page } = await openInTad(savedView("no.tad"), { waitForData: false, env: { ...env, TAD_TEST_ANSWER: "no" } });
  await expect.poll(async () => (await questions(app)).length).toBe(1);
  const [q] = await questions(app);
  expect(q.message).toContain("no.tad");
  expect(q.detail).toContain("the bucket shared");
  expect(q.detail).toContain("your AWS profile sales");
  // The window is left usable, with nothing read:
  await expect(page.getByRole("button", { name: "Data sources" })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(Array.from(keys)).toEqual([]);
});

test("a saved view that would use an AWS profile asks first: yes, which is kept", async ({ openInTad }) => {
  const { app, grid, userDataDir } = await openInTad(savedView("yes.tad"), { env: { ...env, TAD_TEST_ANSWER: "yes" } });
  await grid.expectRowCount(N_ROWS);
  expect(await questions(app)).toHaveLength(1);
  expect(Array.from(keys)).toEqual(["SALES -"]);
  expect(JSON.parse(fs.readFileSync(path.join(userDataDir, "data-sources.json"), "utf8")).trusted).toEqual(['["sales","shared"]']);
});
