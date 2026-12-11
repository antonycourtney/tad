import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { awsProfiles, describeAwsProfile, noCredentialsHint } from "../src/s3client";
import {
  parseS3ConnectionId,
  s3ConnectionDetail,
  s3ConnectionId,
  s3ConnectionName,
  s3ConnectionPath,
} from "../src/s3connection";

test("an S3 connection's bucket or folder, as typed", () => {
  expect(s3ConnectionPath(undefined)).toBe("s3://");
  expect(s3ConnectionPath("  ")).toBe("s3://");
  expect(s3ConnectionPath("my-bucket")).toBe("s3://my-bucket/");
  expect(s3ConnectionPath("s3://my-bucket/logs")).toBe("s3://my-bucket/logs/");
  expect(s3ConnectionPath("S3://my-bucket/logs/")).toBe("s3://my-bucket/logs/");
  expect(() => s3ConnectionPath("s3://my-bucket/*.parquet")).toThrow(/isn't an S3 bucket or folder/);
  expect(() => s3ConnectionPath("s3:///logs")).toThrow(/isn't an S3 bucket or folder/);
});

test("an S3 connection's id is the same for the same connection, and says which", () => {
  const all = s3ConnectionId({ profile: "sa" });
  expect(all).toEqual({ providerName: "s3", resourceId: '{"profile":"sa"}' });
  expect(s3ConnectionId({ path: "s3://", profile: "sa" })).toEqual(all);
  const folder = s3ConnectionId({ path: "my-bucket/logs", profile: "qa" });
  expect(folder.resourceId).toBe('{"profile":"qa","path":"s3://my-bucket/logs/"}');
  expect(parseS3ConnectionId(folder.resourceId)).toEqual({ profile: "qa", path: "s3://my-bucket/logs/" });
  // No profile: the default credentials (AWS_PROFILE, or the environment's keys):
  expect(s3ConnectionId({}).resourceId).toBe("{}");
  expect(parseS3ConnectionId("{}")).toEqual({ profile: undefined, path: "s3://" });
  expect(() => parseS3ConnectionId("s3://x")).toThrow(/Not an S3 connection/);
  expect(s3ConnectionName({ profile: "sa", path: "s3://" })).toBe("Amazon S3 (sa)");
  expect(s3ConnectionName({ profile: "qa", path: "s3://my-bucket/logs/" })).toBe("logs (qa)");
  expect(s3ConnectionName({ path: "s3://my-bucket/" })).toBe("my-bucket");
});

describe("AWS profiles", () => {
  const saved = { ...process.env };
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-aws-"));
    fs.writeFileSync(
      path.join(dir, "config"),
      [
        "[default]",
        "sso_session = corp",
        "sso_account_id = 111111111111",
        "sso_role_name = ReadOnly",
        "region = us-west-2",
        "[sso-session corp]",
        "sso_start_url = https://example.awsapps.com/start",
        "sso_region = us-east-1",
        "[profile reader]",
        "role_arn = arn:aws:iam::222222222222:role/DataReader",
        "source_profile = default",
        "[profile tool]",
        "credential_process = /usr/local/bin/creds",
        "[profile settings]",
        "region = eu-west-1",
      ].join("\n")
    );
    fs.writeFileSync(
      path.join(dir, "credentials"),
      ["[keys]", "aws_access_key_id = AKIAEXAMPLE", "aws_secret_access_key = secret"].join("\n")
    );
    process.env.AWS_CONFIG_FILE = path.join(dir, "config");
    process.env.AWS_SHARED_CREDENTIALS_FILE = path.join(dir, "credentials");
    delete process.env.AWS_PROFILE;
    delete process.env.AWS_ACCESS_KEY_ID;
  });
  afterAll(() => {
    process.env = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("are read from both files (default first), with what they are", async () => {
    const profiles = await awsProfiles();
    expect(profiles.map((p) => p.name)).toEqual(["default", "keys", "reader", "settings", "tool"]);
    expect(profiles.map((p) => p.kind)).toEqual(["sso", "keys", "role", "other", "process"]);
    expect(describeAwsProfile(profiles[3])).toBe("no credentials of its own · eu-west-1");
    expect(describeAwsProfile(profiles[0])).toBe("IAM Identity Center · account 111111111111 · ReadOnly · us-west-2");
    expect(describeAwsProfile(profiles[2])).toBe("assumed role · account 222222222222 · DataReader");
    expect(describeAwsProfile(profiles[1])).toBe("access keys");
  });

  test("an S3 connection's line in Data sources says which profile, account and place", async () => {
    expect(await s3ConnectionDetail({ profile: "default", path: "s3://" })).toBe(
      "AWS profile default · IAM Identity Center · account 111111111111 · ReadOnly · us-west-2"
    );
    expect(await s3ConnectionDetail({ profile: "nope", path: "s3://b/" })).toBe(
      "s3://b/ · AWS profile nope · not in ~/.aws/config"
    );
    process.env.AWS_PROFILE = "keys";
    expect(await s3ConnectionDetail({ path: "s3://" })).toBe("AWS profile keys (AWS_PROFILE) · access keys");
    delete process.env.AWS_PROFILE;
    expect(await s3ConnectionDetail({ path: "s3://" })).toBe("No AWS profile: public buckets only");
    expect(noCredentialsHint("qa")).toMatch(/aws sso login --profile qa/);
  });
});
