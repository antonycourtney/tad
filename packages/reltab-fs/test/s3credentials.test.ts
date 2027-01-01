/*
 * Each S3 connection reads with its own AWS profile. The profiles are made
 * up, and the server is this computer's.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { DataSourcePath, DbDataSource, getConnection } from "reltab";
import { MockS3, mockS3 } from "../../reltab-duckdb/test/mockS3";
import "../src/reltab-fs";
import { s3ConnectionId } from "../src/s3connection";
import { s3PlacesOf } from "../src/s3places";

const saved = { ...process.env };
let dir: string;
let s3: MockS3;

beforeAll(async () => {
  s3 = await mockS3();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-aws-"));
  fs.writeFileSync(path.join(dir, "config"), "[profile one]\nregion = us-east-1\n[profile two]\nregion = us-east-1\n");
  fs.writeFileSync(
    path.join(dir, "credentials"),
    "[one]\naws_access_key_id = ONE\naws_secret_access_key = s1\n[two]\naws_access_key_id = TWO\naws_secret_access_key = s2\n"
  );
  process.env.AWS_CONFIG_FILE = path.join(dir, "config");
  process.env.AWS_SHARED_CREDENTIALS_FILE = path.join(dir, "credentials");
  process.env.AWS_ENDPOINT_URL_S3 = s3.endpoint;
  process.env.AWS_EC2_METADATA_DISABLED = "true";
  delete process.env.AWS_PROFILE;
  // The default credentials, with a session token that isn't the profiles':
  process.env.AWS_ACCESS_KEY_ID = "ENVKEY";
  process.env.AWS_SECRET_ACCESS_KEY = "envsecret";
  process.env.AWS_SESSION_TOKEN = "ENVTOKEN";
});
afterAll(() => {
  s3.close();
  process.env = saved;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Opens x.csv in the bucket, and returns the credentials it was read with. */
const openWith = async (sourceId: DataSourcePath["sourceId"], file: string[]): Promise<string[]> => {
  const conn = (await getConnection(sourceId)) as DbDataSource;
  s3.seen();
  await conn.getTableName({ sourceId, path: [".", ...file] });
  const seen = s3.seen();
  expect(seen.length).toBeGreaterThan(0);
  return Array.from(new Set(seen.map((r) => `${r.key} ${r.token ?? "-"}`)));
};

test("two profiles and the default credentials, for the same bucket", async () => {
  const one = s3ConnectionId({ profile: "one", path: "s3://shared/" });
  const two = s3ConnectionId({ profile: "two", path: "s3://shared/" });
  const byDefault = s3ConnectionId({ path: "s3://shared/" });
  expect(await openWith(one, ["a.csv"])).toEqual(["ONE -"]);
  expect(await openWith(two, ["a.csv"])).toEqual(["TWO -"]);
  expect(await openWith(byDefault, ["a.csv"])).toEqual(["ENVKEY ENVTOKEN"]);
  // And the first again, now that the others have been used:
  expect(await openWith(one, ["b.csv"])).toEqual(["ONE -"]);
});

test("what a data source path reads in S3, and with which profile", () => {
  const local = (resourceId: string, p: string[] = ["."]): DataSourcePath => ({
    sourceId: { providerName: "localfs", resourceId },
    path: p,
  });
  expect(s3PlacesOf(local("/data/x.csv"))).toEqual([]);
  expect(s3PlacesOf(local("s3://b/x.csv"))).toEqual([{ profile: undefined, bucket: "b" }]);
  expect(s3PlacesOf(local('["s3://b/x.csv","s3://c/y.csv","s3://b/z.csv"]')).map((p) => p.bucket)).toEqual(["b", "c"]);
  const all = s3ConnectionId({ profile: "one" });
  expect(s3PlacesOf({ sourceId: all, path: ["."] })).toEqual([{ profile: "one", bucket: "" }]);
  expect(s3PlacesOf({ sourceId: all, path: [".", "b", "x.csv"] })).toEqual([{ profile: "one", bucket: "b" }]);
});
