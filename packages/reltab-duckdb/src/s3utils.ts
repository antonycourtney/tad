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

/** AWS credentials from elsewhere, for DuckDB's S3 secret. */
export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiration?: Date;
  region?: string;
}

/** Gets AWS credentials, or throws when there are none (saying why). */
export type S3CredentialSource = () => Promise<S3Credentials>;

let credentialSource: S3CredentialSource | null = null;

/**
 * Get S3 credentials from here instead of DuckDB's credential chain.
 * reltab-fs sets this to the AWS SDK for JavaScript's, which takes a second
 * or so where DuckDB's chain can take half a minute (with an SSO login more
 * than an hour old: the SDK in DuckDB 2.0 is slow to refresh the token). It's
 * asked each time an s3:// path is opened; the SDK keeps the credentials
 * until they're about to expire.
 */
export const setS3CredentialSource = (source: S3CredentialSource | null): void => {
  credentialSource = source;
};

/** For each database: the credentials its secret has (as a fingerprint), and when to renew them. */
const sourceStates = new WeakMap<
  DuckDBInstance,
  { fingerprint: string; defaultsOff: boolean; timer?: ReturnType<typeof setTimeout> }
>();

/** Temporary credentials are renewed this long before they expire. */
const RENEW_BEFORE_MS = 5 * 60_000;

/** DuckDB's S3 secret, from the credential source: undefined, or why there are no credentials. */
async function useCredentialSource(
  db: DuckDBInstance,
  dbConn: DuckDBConnection,
  source: S3CredentialSource
): Promise<string | undefined> {
  let state = sourceStates.get(db);
  if (state === undefined) {
    state = { fingerprint: "", defaultsOff: false };
    sourceStates.set(db, state);
  }
  if (!state.defaultsOff) {
    // With credentials or without, DuckDB needn't look for its own (see createChainSecret):
    try {
      await dbConn.run("SET GLOBAL aws_default_credentials = false");
    } catch (err) {
      log.debug("S3: aws_default_credentials not set (the aws extension didn't load): ", err);
    }
    state.defaultsOff = true;
  }
  let creds: S3Credentials;
  try {
    creds = await source();
  } catch (err) {
    const reason = String((err as any)?.message ?? err).trim();
    log.warn("S3: no AWS credentials found, so only public buckets will open: ", reason);
    return reason;
  }
  const fingerprint = [creds.accessKeyId, creds.sessionToken ?? "", creds.region ?? ""].join("\n");
  if (state.fingerprint !== fingerprint) {
    const params = ["TYPE s3", `KEY_ID ${sqlString(creds.accessKeyId)}`, `SECRET ${sqlString(creds.secretAccessKey)}`];
    if (creds.sessionToken) {
      params.push(`SESSION_TOKEN ${sqlString(creds.sessionToken)}`);
    }
    if (creds.region) {
      params.push(`REGION ${sqlString(creds.region)}`); // (a bucket elsewhere is found by following S3's redirect)
    }
    await dbConn.run(`CREATE OR REPLACE TEMPORARY SECRET tad_aws_credentials (${params.join(", ")})`);
    state.fingerprint = fingerprint;
    log.info("S3: using AWS credentials", creds.expiration ? `until ${creds.expiration.toISOString()}` : "");
  }
  // A Parquet file's view reads S3 again for each query, so temporary
  // credentials are renewed before they expire, not only when a file opens:
  if (creds.expiration !== undefined) {
    clearTimeout(state.timer);
    const ms = Math.max(creds.expiration.getTime() - Date.now() - RENEW_BEFORE_MS, 60_000);
    state.timer = setTimeout(() => renewCredentials(db, source), ms);
    (state.timer as any).unref?.();
  }
  return undefined;
}

async function renewCredentials(db: DuckDBInstance, source: S3CredentialSource): Promise<void> {
  let conn: DuckDBConnection | undefined;
  try {
    conn = await db.connect();
    await useCredentialSource(db, conn, source);
  } catch (err) {
    log.warn("S3: couldn't renew the AWS credentials: ", err);
  } finally {
    conn?.closeSync();
  }
}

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
  if (credentialSource !== null) {
    return useCredentialSource(db, dbConn, credentialSource);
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
