import { DuckDBInstance } from "@duckdb/node-api";
import {
  initS3,
  initS3CredentialChain,
  initScopedS3Credentials,
  isS3Path,
  s3AccessError,
  s3BucketScopes,
  setS3CredentialSource,
} from "../src/s3utils";

// What the code under test sees (Jest gives each test file its own copy of
// process.env, so the AWS SDK inside DuckDB still sees the real one):
const AWS_VARS = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_REGION", "AWS_PROFILE"];
const saved: { [v: string]: string | undefined } = {};

beforeEach(() => {
  for (const v of AWS_VARS) {
    saved[v] = process.env[v];
    delete process.env[v];
  }
});

afterEach(() => {
  for (const v of AWS_VARS) {
    if (saved[v] === undefined) {
      delete process.env[v];
    } else {
      process.env[v] = saved[v];
    }
  }
});

const secretNames = async (db: DuckDBInstance): Promise<string[]> => {
  const conn = await db.connect();
  try {
    const reader = await conn.runAndReadAll("SELECT name FROM duckdb_secrets() ORDER BY name");
    return reader.getRowObjectsJS().map((r) => String(r["name"]));
  } finally {
    conn.closeSync();
  }
};

test("s3:// paths", () => {
  expect(isS3Path("s3://bucket/a.parquet")).toBe(true);
  expect(isS3Path("S3://bucket/a.parquet")).toBe(true);
  expect(isS3Path("https://example.com/a.parquet")).toBe(false);
  expect(isS3Path("/tmp/s3://x")).toBe(false);
});

test("an access key in the environment, with its session token", async () => {
  process.env.AWS_ACCESS_KEY_ID = "AKIAEXAMPLE";
  process.env.AWS_SECRET_ACCESS_KEY = "it's secret";
  process.env.AWS_SESSION_TOKEN = "token'1";
  process.env.AWS_REGION = "eu-west-2";
  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  await initS3(conn);
  const reader = await conn.runAndReadAll(
    `SELECT current_setting('s3_access_key_id') AS k, current_setting('s3_secret_access_key') AS s,
       current_setting('s3_session_token') AS t, current_setting('s3_region') AS r`
  );
  expect(reader.getRowObjectsJS()[0]).toEqual({ k: "AKIAEXAMPLE", s: "it's secret", t: "token'1", r: "eu-west-2" });
  // The credential chain isn't needed:
  expect(await initS3CredentialChain(db, conn)).toBeUndefined();
  expect(await secretNames(db)).not.toContain("tad_aws_credential_chain");
  conn.closeSync();
  db.closeSync();
});

test("no credentials: public buckets only, and the reason is kept for errors", async () => {
  process.env.AWS_PROFILE = "tad-test-no-such-profile";
  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  const start = Date.now();
  const reason = await initS3CredentialChain(db, conn);
  expect(Date.now() - start).toBeLessThan(5000); // no wait for the EC2 metadata service
  expect(reason).toContain("tad-test-no-such-profile");
  expect(await secretNames(db)).not.toContain("tad_aws_credential_chain");
  // DuckDB doesn't look again for each file:
  const setting = await conn.runAndReadAll("SELECT current_setting('aws_default_credentials') AS v");
  expect(setting.getRowObjectsJS()[0]["v"]).toBe(false);
  // Tried once for each database:
  expect(initS3CredentialChain(db, conn)).toBe(initS3CredentialChain(db, conn));
  conn.closeSync();
  db.closeSync();

  const denied = new Error("HTTP Error: HTTP GET error reading 's3://b/a.parquet' (HTTP 403 Forbidden) AccessDenied");
  const hinted = s3AccessError(denied, reason) as Error;
  expect(hinted.message.startsWith(denied.message)).toBe(true);
  expect(hinted.message).toContain("AWS_PROFILE");
  // Errors that credentials can't fix, or that happen with credentials, are as they were:
  const missing = new Error("HTTP Error: HTTP HEAD error checking 's3://b/a.parquet' (HTTP 404 Not Found)");
  expect(s3AccessError(missing, reason)).toBe(missing);
  expect(s3AccessError(denied, undefined)).toBe(denied);
});

test("credentials from a credential source (reltab-fs's, from the AWS SDK): DuckDB's chain isn't used", async () => {
  process.env.AWS_PROFILE = "tad-test-no-such-profile"; // (the chain would fail with it: the source is used instead)
  let calls = 0;
  let creds = {
    accessKeyId: "AKIA_TEST",
    secretAccessKey: "it's secret",
    sessionToken: "token'1",
    expiration: new Date(Date.now() + 3600_000),
    region: "ca-central-1",
  };
  // (DuckDB's own, lazy and unused, start with "__")
  const tadSecrets = async (d: DuckDBInstance) => (await secretNames(d)).filter((n) => !n.startsWith("__"));
  setS3CredentialSource(async () => {
    calls++;
    return creds;
  });
  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  try {
    const t0 = Date.now();
    expect(await initS3CredentialChain(db, conn)).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(await tadSecrets(db)).toEqual(["tad_aws_credentials"]);
    const reader = await conn.runAndReadAll(
      "SELECT type, provider, persistent, secret_string FROM duckdb_secrets() WHERE name = 'tad_aws_credentials'"
    );
    const row = reader.getRowObjectsJS()[0];
    expect(row["type"]).toBe("s3");
    expect(row["provider"]).toBe("config");
    expect(row["persistent"]).toBe(false); // (never written to disk)
    expect(String(row["secret_string"])).toMatch(/region=ca-central-1/);
    // Asked again each time a file opens; new credentials replace the secret:
    creds = { ...creds, accessKeyId: "AKIA_TEST2" };
    expect(await initS3CredentialChain(db, conn)).toBeUndefined();
    expect(calls).toBe(2);
    expect(await tadSecrets(db)).toEqual(["tad_aws_credentials"]);
    // No credentials: the source's reason is kept, for the access-error hint:
    setS3CredentialSource(async () => {
      throw new Error("Could not load credentials from any providers");
    });
    const db2 = await DuckDBInstance.create(":memory:");
    const conn2 = await db2.connect();
    try {
      expect(await initS3CredentialChain(db2, conn2)).toMatch(/Could not load credentials/);
      expect(await tadSecrets(db2)).toEqual([]);
      // (and DuckDB doesn't look through the default chain, EC2 metadata and all, for a public bucket:)
      const off = await conn2.runAndReadAll("SELECT current_setting('aws_default_credentials') AS v");
      expect(off.getRowObjectsJS()[0]["v"]).toBe(false);
    } finally {
      conn2.closeSync();
    }
  } finally {
    setS3CredentialSource(null);
    conn.closeSync();
  }
});

test("credentials of their own for some buckets (an S3 connection's AWS profile): a secret scoped to each bucket", async () => {
  expect(s3BucketScopes(["s3://b1/x/y.parquet", "s3://b1/z.csv", "s3://b2.dots/k", "/local/f.csv"])).toEqual([
    "s3://b1/",
    "s3://b2.dots/",
  ]);
  const creds = (id: string) => async () => ({
    accessKeyId: id,
    secretAccessKey: "secret",
    sessionToken: "token",
    expiration: new Date(Date.now() + 3600_000),
    region: "us-west-2",
  });
  setS3CredentialSource(creds("AKIA_DEFAULT"));
  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  // The secret DuckDB would use for a path:
  const secretFor = async (path: string) => {
    const r = await conn.runAndReadAll(`SELECT name FROM which_secret('${path}', 's3')`);
    const rows = r.getRowObjectsJS();
    return rows.length > 0 ? String(rows[0]["name"]) : null;
  };
  try {
    expect(await initS3CredentialChain(db, conn)).toBeUndefined();
    expect(await initScopedS3Credentials(db, conn, creds("AKIA_QA"), ["s3://qa-bucket/data/f.parquet"])).toBeUndefined();
    expect(await secretFor("s3://qa-bucket/data/f.parquet")).toMatch(/^tad_aws_qa_bucket_[0-9a-f]{8}$/);
    // (the scope is the bucket, with its "/": not other buckets whose names start the same)
    expect(await secretFor("s3://qa-bucket2/f.parquet")).toBe("tad_aws_credentials");
    expect(await secretFor("s3://other/f.parquet")).toBe("tad_aws_credentials");
    const scoped = await conn.runAndReadAll(
      "SELECT scope, secret_string FROM duckdb_secrets() WHERE name LIKE 'tad_aws_qa_bucket_%'"
    );
    const row = scoped.getRowObjectsJS()[0];
    expect(String(row["secret_string"])).toMatch(/key_id=AKIA_QA/);
    // The connection's credentials failing: the reason, and no secret for the bucket:
    const reason = await initScopedS3Credentials(
      db,
      conn,
      async () => {
        throw new Error("AWS profile qa: the SSO session has expired");
      },
      ["s3://expired-bucket/f.parquet"]
    );
    expect(reason).toMatch(/SSO session has expired/);
    expect(await secretFor("s3://expired-bucket/f.parquet")).toBe("tad_aws_credentials");
    // The access error then says so, rather than the hint about AWS_PROFILE:
    const err = s3AccessError(new Error("HTTP Error: HTTP GET error reading 's3://expired-bucket/f.parquet' (HTTP 403 Forbidden)"), reason, true) as Error;
    expect(err.message).toMatch(/403[\s\S]*SSO session has expired/);
    expect(err.message).not.toMatch(/Set AWS_PROFILE/);
  } finally {
    setS3CredentialSource(null);
    conn.closeSync();
  }
});
