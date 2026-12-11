/**
 * Support routines for using s3 URLs with DuckDb.
 */
import { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import * as log from "loglevel";
import { sqlString } from "./sqlUtil";

/**
 * Initialize S3 variables on a DuckDb connection from env vars
 * It's a bit unfortunate to do this every time we create a DuckDb
 * connection, but the s3fs extension depends on these vars being
 * set. Hopefully minimal overhead, and we skip if env vars
 * not set.
 */
const AWS_DEFAULT_REGION = "us-west-1";

const envAccessKey = (): string | undefined => {
  const keyId = process.env.AWS_ACCESS_KEY_ID;
  return keyId !== undefined && keyId.length > 0 ? keyId : undefined;
};

export async function initS3(dbConn: DuckDBConnection) {
  const aws_access_key_id = envAccessKey();
  if (aws_access_key_id !== undefined) {
    log.debug("AWS_ACCESS_KEY_ID env var found, initializing S3 vars");
    const s3_region = process.env.AWS_REGION ?? AWS_DEFAULT_REGION;
    await dbConn.run(`SET s3_region=${sqlString(s3_region)}`);
    await dbConn.run(`SET s3_access_key_id=${sqlString(aws_access_key_id)}`);
    await dbConn.run(`SET s3_secret_access_key=${sqlString(process.env.AWS_SECRET_ACCESS_KEY ?? "")}`);
    // Temporary credentials (an assumed role, SSO, `aws configure
    // export-credentials`) don't work without their session token:
    const token = process.env.AWS_SESSION_TOKEN;
    if (token !== undefined && token.length > 0) {
      await dbConn.run(`SET s3_session_token=${sqlString(token)}`);
    }
    log.debug("initS3: done.");
  }
}

/** Whether a path is in S3. */
export const isS3Path = (pathname: string): boolean => pathname.toLowerCase().startsWith("s3://");

/**
 * Where DuckDB looks for credentials when the environment has no access
 * key: the profiles in ~/.aws (AWS_PROFILE, or default), with static keys,
 * SSO (after `aws sso login`) or a credential_process. Not the EC2 instance
 * metadata service, which the default chain ends with: off EC2 it takes
 * several seconds to time out, and a public bucket would wait for it too.
 */
const CREDENTIAL_CHAIN = "env;config;sso;process";

/** For each database: undefined once it has credentials, or why it has none. */
const chainResults = new WeakMap<DuckDBInstance, Promise<string | undefined>>();

/**
 * Credentials for s3:// paths when the environment has no access key: a
 * DuckDB secret from the AWS credential chain, made the first time a
 * database opens an s3:// path, and refreshed when it expires. Without one,
 * public buckets still open. Resolves to undefined when there are
 * credentials, or else to why there are none.
 */
export function initS3CredentialChain(db: DuckDBInstance, dbConn: DuckDBConnection): Promise<string | undefined> {
  if (envAccessKey() !== undefined) {
    return Promise.resolve(undefined); // initS3 sets them
  }
  let result = chainResults.get(db);
  if (result === undefined) {
    result = createChainSecret(dbConn);
    chainResults.set(db, result);
  }
  return result;
}

async function createChainSecret(dbConn: DuckDBConnection): Promise<string | undefined> {
  const params = ["TYPE s3", "PROVIDER credential_chain", `CHAIN ${sqlString(CREDENTIAL_CHAIN)}`, "REFRESH auto"];
  const profile = process.env.AWS_PROFILE;
  if (profile !== undefined && profile.length > 0) {
    params.push(`PROFILE ${sqlString(profile)}`);
  }
  let reason: string | undefined;
  try {
    await dbConn.run(`CREATE OR REPLACE SECRET tad_aws_credential_chain (${params.join(", ")})`);
    log.info("S3: using credentials from the AWS credential chain");
  } catch (err) {
    reason = String((err as any)?.message ?? err).trim();
    log.warn("S3: no AWS credentials found, so only public buckets will open: ", reason);
  }
  try {
    // The aws extension, now loaded, has DuckDB look through the default
    // chain (EC2 metadata service and all) again, the first time each
    // s3:// file is read: seconds, for nothing, now that Tad has looked.
    await dbConn.run("SET GLOBAL aws_default_credentials = false");
  } catch (err) {
    log.debug("S3: aws_default_credentials not set (the aws extension didn't load): ", err);
  }
  return reason;
}

/** An S3 error that credentials might fix. */
const isAccessError = (err: unknown): boolean =>
  /\(HTTP 40[013]\b|AccessDenied|Forbidden/i.test(String((err as any)?.message ?? err));

/**
 * An error opening an s3:// path, with what to do about it when it's an
 * access error and Tad found no credentials.
 */
export function s3AccessError(err: unknown, noCredentialsReason: string | undefined): unknown {
  if (noCredentialsReason === undefined || !isAccessError(err)) {
    return err;
  }
  const message = String((err as any)?.message ?? err);
  return new Error(
    `${message}\n\nTad found no AWS credentials for S3. Set AWS_PROFILE to a profile in ~/.aws/config ` +
      `(for an SSO profile, run \`aws sso login\` first), or set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY ` +
      `(and AWS_SESSION_TOKEN, for temporary credentials).`
  );
}
