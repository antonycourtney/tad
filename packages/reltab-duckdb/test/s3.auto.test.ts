/*
 * S3 credentials: which ones DuckDB sends. The keys are made up, and the
 * server is this computer's (mockS3.ts).
 */
import { DuckDBInstance } from "@duckdb/node-api";
import { importFile } from "../src/csvimport";
import { clearAmbientCredentials, isS3Path, s3AccessError, S3Credentials } from "../src/s3utils";
import { MockS3, mockS3 } from "./mockS3";

// (Jest gives each test file its own copy of process.env. DuckDB reads the
// real one, so what it would have copied from there is set by hand below.)
const AWS_VARS = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_REGION", "AWS_DEFAULT_REGION"];
const saved: { [v: string]: string | undefined } = {};
let s3: MockS3;

beforeEach(async () => {
  for (const v of AWS_VARS) {
    saved[v] = process.env[v];
    delete process.env[v];
  }
  s3 = await mockS3();
});
afterEach(() => {
  for (const v of AWS_VARS) {
    if (saved[v] === undefined) {
      delete process.env[v];
    } else {
      process.env[v] = saved[v];
    }
  }
  s3.close();
});

const rows = async (db: DuckDBInstance, sql: string): Promise<any[]> => {
  const conn = await db.connect();
  try {
    return (await conn.runAndReadAll(sql)).getRowObjectsJS();
  } finally {
    conn.closeSync();
  }
};

const creds = (accessKeyId: string, more: Partial<S3Credentials> = {}) => async () => ({
  accessKeyId,
  secretAccessKey: "it's secret",
  region: "us-east-1",
  endpoint: s3.endpoint,
  ...more,
});

const SETTINGS =
  "SELECT current_setting('s3_access_key_id') AS k, current_setting('s3_secret_access_key') AS s, current_setting('s3_session_token') AS t";

test("s3:// paths", () => {
  expect(isS3Path("s3://bucket/a.parquet")).toBe(true);
  expect(isS3Path("S3://bucket/a.parquet")).toBe(true);
  expect(isS3Path("https://example.com/a.parquet")).toBe(false);
  expect(isS3Path("/tmp/s3://x")).toBe(false);
});

test("a file is read with the credentials it's given, and nothing from the environment", async () => {
  const db = await DuckDBInstance.create(":memory:");
  // As DuckDB has them when AWS_ACCESS_KEY_ID and the rest are set:
  await rows(db, "SET GLOBAL s3_access_key_id = 'ENVKEY'");
  await rows(db, "SET GLOBAL s3_secret_access_key = 'envsecret'");
  await rows(db, "SET GLOBAL s3_session_token = 'ENVTOKEN'");
  const table = await importFile(db, "s3://b/x.csv", undefined, { s3Credentials: creds("PROFILE") });
  expect(await rows(db, `SELECT count(*)::INT AS n FROM ${table}`)).toEqual([{ n: 1 }]);
  const seen = s3.seen();
  expect(seen.length).toBeGreaterThan(0);
  for (const r of seen) {
    expect(r).toEqual({ key: "PROFILE", token: undefined });
  }
  expect(await rows(db, SETTINGS)).toEqual([{ k: "", s: "", t: "" }]);
  expect((await rows(db, "SELECT current_setting('aws_default_credentials') AS v"))[0].v).toBe(false);
  db.closeSync();
});

test("the access key in the environment, with its session token, is a secret too", async () => {
  process.env.AWS_ACCESS_KEY_ID = "ENVKEY";
  process.env.AWS_SECRET_ACCESS_KEY = "it's secret";
  process.env.AWS_SESSION_TOKEN = "token'1";
  process.env.AWS_REGION = "eu-west-2";
  const db = await DuckDBInstance.create(":memory:");
  // (No endpoint, so it isn't read: only the secret is of interest.)
  await importFile(db, "s3://tad-test.invalid-bucket/x.csv").catch(() => undefined);
  const [secret] = await rows(db, "SELECT persistent, secret_string FROM duckdb_secrets() WHERE name = 'tad_aws_credentials'");
  expect(secret.persistent).toBe(false); // (never written to disk)
  expect(secret.secret_string).toMatch(/key_id=ENVKEY/);
  expect(secret.secret_string).toMatch(/region=eu-west-2/);
  expect(secret.secret_string).not.toMatch(/it's secret|token'1/);
  expect(await rows(db, SETTINGS)).toEqual([{ k: "", s: "", t: "" }]);
  db.closeSync();
});

test("new credentials replace the old", async () => {
  const db = await DuckDBInstance.create(":memory:");
  let token = "T1";
  const source = () => creds("KEY", { sessionToken: token, expiration: new Date(Date.now() + 3600_000) })();
  await importFile(db, "s3://b/x.csv", undefined, { s3Credentials: source });
  expect(new Set(s3.seen().map((r) => r.token))).toEqual(new Set(["T1"]));
  token = "T2";
  await importFile(db, "s3://b/x.csv", undefined, { s3Credentials: source });
  expect(new Set(s3.seen().map((r) => r.token))).toEqual(new Set(["T2"]));
  db.closeSync();
});

test("files opened at once, and without credentials", async () => {
  const db = await DuckDBInstance.create(":memory:");
  await Promise.all([1, 2, 3].map((i) => importFile(db, `s3://b/${i}.csv`, undefined, { s3Credentials: creds("KEY") })));
  const db2 = await DuckDBInstance.create(":memory:");
  const conn = await db2.connect();
  await clearAmbientCredentials(db2, conn);
  conn.closeSync();
  expect(await rows(db2, SETTINGS)).toEqual([{ k: "", s: "", t: "" }]);
  db.closeSync();
  db2.closeSync();
});

test("an access error says why there were no credentials", () => {
  const denied = new Error("HTTP Error: HTTP GET error reading 's3://b/a.parquet' (HTTP 403 Forbidden) AccessDenied");
  expect((s3AccessError(denied, "Sign in.") as Error).message).toBe(denied.message + "\n\nSign in.");
  // Errors that credentials can't fix, or that happen with credentials, are as they were:
  const missing = new Error("HTTP Error: HTTP HEAD error checking 's3://b/a.parquet' (HTTP 404 Not Found)");
  expect(s3AccessError(missing, "Sign in.")).toBe(missing);
  expect(s3AccessError(denied, undefined)).toBe(denied);
});
