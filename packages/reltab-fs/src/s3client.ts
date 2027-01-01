/*
 * The AWS SDK's S3 clients, and the AWS credentials they find, which DuckDB
 * is given (see reltab-duckdb's s3utils.ts). DuckDB's own
 * credential chain can take half a minute to find them (with an SSO login
 * more than an hour old: the SDK in DuckDB 2.0 is slow to refresh the
 * token); the AWS SDK for JavaScript takes about a second. It looks in the
 * same places: AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, or AWS_PROFILE
 * (an SSO profile included).
 *
 * An S3 connection (see s3connection.ts) has a profile of its own: its client
 * and credentials are that profile's.
 */
import type { S3Client } from "@aws-sdk/client-s3";
import type { S3CredentialSource, S3Credentials } from "reltab-duckdb";

/** By profile ("" for the default credentials). */
const clients = new Map<string, Promise<S3Client>>();

/**
 * The S3 client for an AWS profile or, without one, for the default
 * credentials (AWS_PROFILE, or the environment's keys).
 */
export const s3Client = (profile?: string): Promise<S3Client> => {
  const key = profile ?? "";
  let client = clients.get(key);
  if (client === undefined) {
    client = (async () => {
      const { S3Client } = await import("@aws-sdk/client-s3");
      const config = profile === undefined ? {} : { profile };
      // The profile's region, if it has one (the client needs one, and a
      // bucket elsewhere is found by following S3's redirect):
      let region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
      if (!region) {
        const probe = new S3Client(config);
        try {
          region = await probe.config.region();
        } catch {
          region = "us-east-1";
        } finally {
          probe.destroy();
        }
      }
      const endpoint = await s3Endpoint(profile);
      return new S3Client({
        ...config,
        region,
        ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
        followRegionRedirects: true,
      });
    })();
    clients.set(key, client);
  }
  return client;
};

/**
 * The address of an S3-compatible server to use instead of AWS, if the
 * environment (AWS_ENDPOINT_URL_S3, AWS_ENDPOINT_URL) or the profile
 * (endpoint_url) has one, as the AWS CLI does. DuckDB is given it too.
 */
export const s3Endpoint = async (profile?: string): Promise<string | undefined> => {
  const fromEnv = process.env.AWS_ENDPOINT_URL_S3 || process.env.AWS_ENDPOINT_URL;
  if (fromEnv) {
    return fromEnv;
  }
  const { loadSharedConfigFiles } = await import("@smithy/core/config");
  const { configFile } = await loadSharedConfigFiles();
  return configFile[profile ?? (process.env.AWS_PROFILE || "default")]?.endpoint_url || undefined;
};

/**
 * Forget a profile's client, after its credentials couldn't be found, so
 * that the next try (after `aws sso login`, say) looks for them afresh.
 */
export const forgetS3Client = (profile?: string): void => {
  const key = profile ?? "";
  const client = clients.get(key);
  clients.delete(key);
  client?.then((c) => c.destroy()).catch(() => undefined);
};

const credentialsOf = async (profile?: string): Promise<S3Credentials> => {
  const client = await s3Client(profile);
  const creds = await client.config.credentials();
  return {
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    sessionToken: creds.sessionToken,
    expiration: creds.expiration,
    region: await client.config.region(),
    endpoint: await s3Endpoint(profile),
  };
};

/** What to do when there are no default credentials. */
export const NO_DEFAULT_CREDENTIALS =
  "Tad found no AWS credentials it can use. To use an AWS profile, add an S3 connection with + in Data sources " +
  "(for an SSO profile, run `aws sso login` first). Or start Tad with AWS_PROFILE, or AWS_ACCESS_KEY_ID and " +
  "AWS_SECRET_ACCESS_KEY, set.";

/** The default AWS credentials, for DuckDB (see reltab-duckdb's importFile). */
export const sdkCredentials: S3CredentialSource = async () => {
  try {
    return await credentialsOf();
  } catch (err) {
    forgetS3Client();
    throw new Error(`${NO_DEFAULT_CREDENTIALS}\n(${String((err as any)?.message ?? err).trim()})`);
  }
};

/** What to do when a profile has no credentials Tad can use. */
export const noCredentialsHint = (profile: string): string =>
  `The AWS profile ${profile} has no credentials Tad can use. For an SSO profile, sign in with ` +
  `\`aws sso login --profile ${profile}\`, then open this again.`;

/** An AWS profile's credentials, for files opened from its S3 connection (see reltab-duckdb's importFile). */
export const profileCredentials =
  (profile: string): S3CredentialSource =>
  async () => {
    try {
      return await credentialsOf(profile);
    } catch (err) {
      forgetS3Client(profile);
      throw new Error(`${noCredentialsHint(profile)}\n(${String((err as any)?.message ?? err).trim()})`);
    }
  };

/** An AWS profile in ~/.aws/config or ~/.aws/credentials, and what's known of it without signing in. */
export interface AwsProfile {
  name: string;
  /** How it gets credentials: IAM Identity Center (SSO), access keys, a role, or a credential_process. */
  kind: "sso" | "keys" | "role" | "process" | "other";
  accountId?: string;
  roleName?: string;
  region?: string;
}

/** The AWS profiles (default first), from the files the AWS CLI uses (or AWS_CONFIG_FILE's and AWS_SHARED_CREDENTIALS_FILE's). */
export const awsProfiles = async (): Promise<AwsProfile[]> => {
  const { loadSharedConfigFiles } = await import("@smithy/core/config");
  const { configFile, credentialsFile } = await loadSharedConfigFiles({ ignoreCache: true });
  const names = new Set<string>();
  for (const name of [...Object.keys(configFile), ...Object.keys(credentialsFile)]) {
    // (sections that aren't profiles: [sso-session x], [services x])
    if (!/^(sso-session|services)\./.test(name)) {
      names.add(name);
    }
  }
  return Array.from(names)
    .sort((a, b) => (a === "default" ? -1 : b === "default" ? 1 : a.localeCompare(b)))
    .map((name): AwsProfile => {
      const p: Record<string, string | undefined> = { ...configFile[name], ...credentialsFile[name] };
      const role = /^arn:aws[\w-]*:iam::(\d+):role\/(.+)$/.exec(p.role_arn ?? "");
      const kind: AwsProfile["kind"] =
        p.sso_session || p.sso_start_url
          ? "sso"
          : role !== null
          ? "role"
          : p.aws_access_key_id
          ? "keys"
          : p.credential_process
          ? "process"
          : "other";
      return {
        name,
        kind,
        accountId: p.sso_account_id ?? role?.[1],
        roleName: p.sso_role_name ?? role?.[2],
        region: p.region,
      };
    });
};

const KIND_NAMES: Record<AwsProfile["kind"], string> = {
  sso: "IAM Identity Center",
  keys: "access keys",
  role: "assumed role",
  process: "credential process",
  other: "no credentials of its own", // (such as a default profile with only a region)
};

/** A profile, in a line: "IAM Identity Center · account 123456789012 · ReadOnly · us-west-2". */
export const describeAwsProfile = (p: AwsProfile): string =>
  [KIND_NAMES[p.kind], p.accountId ? `account ${p.accountId}` : "", p.roleName ?? "", p.region ?? ""]
    .filter((s) => s !== "")
    .join(" · ");
