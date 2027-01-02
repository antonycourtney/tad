/**
 * S3 credentials for DuckDB.
 *
 * A database has one set of them, in a secret: an S3 connection that has an
 * AWS profile of its own has a database of its own too (see reltab-fs). So a
 * file is always read with the credentials it was opened with.
 */
import { DuckDBConnection, DuckDBInstance } from "@duckdb/node-api";
import * as log from "loglevel";
import { sqlString } from "./sqlUtil";

/** Whether a path is in S3. */
export const isS3Path = (pathname: string): boolean => pathname.toLowerCase().startsWith("s3://");

/** AWS credentials, for DuckDB's S3 secret. */
export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  expiration?: Date;
  region?: string;
  /** An S3-compatible server's address (http://localhost:9000), if not AWS. */
  endpoint?: string;
}

/** Gets AWS credentials, or throws when there are none (saying why). */
export type S3CredentialSource = () => Promise<S3Credentials>;

/** The access key in the environment: what's used when importFile isn't given a source. */
export const envCredentials: S3CredentialSource = async () => {
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  if (!accessKeyId) {
    throw new Error("AWS_ACCESS_KEY_ID isn't set");
  }
  return {
    accessKeyId,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "",
    sessionToken: process.env.AWS_SESSION_TOKEN || undefined,
    region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || undefined,
  };
};

const SECRET_NAME = "tad_aws_credentials";

/** Temporary credentials are renewed this long before they expire. */
const RENEW_BEFORE_MS = 5 * 60_000;
/** How soon to try again when they can't be (an SSO login that has run out, say). */
const RETRY_MS = 60_000;

interface DbState {
  /** The secret's credentials, to tell when they change: "" before there are any. */
  fingerprint: string;
  timer?: ReturnType<typeof setTimeout>;
  /** DuckDB's own ways of finding credentials that are still to be turned off. */
  settingsToClear: string[];
  /** The last change to the secret, so that they're made one at a time. */
  last: Promise<unknown>;
}

const dbStates = new WeakMap<DuckDBInstance, DbState>();

const dbState = (db: DuckDBInstance): DbState => {
  let state = dbStates.get(db);
  if (state === undefined) {
    state = {
      fingerprint: "",
      settingsToClear: [
        // As it loads, DuckDB's httpfs copies AWS_ACCESS_KEY_ID and the rest
        // from the environment to these settings. Any SQL can read them, and
        // a secret without a session token would be sent with this one.
        "s3_access_key_id = ''",
        "s3_secret_access_key = ''",
        "s3_session_token = ''",
        // And it would look through the default chain itself (the EC2
        // metadata service and all, which takes seconds to time out).
        "aws_default_credentials = false",
      ],
      last: Promise.resolve(),
    };
    dbStates.set(db, state);
  }
  return state;
};

/**
 * Keep DuckDB from using credentials that Tad didn't give it. For any remote
 * path, before it's read: https:// loads httpfs too.
 */
export async function clearAmbientCredentials(db: DuckDBInstance, dbConn: DuckDBConnection): Promise<void> {
  const state = dbState(db);
  for (const setting of state.settingsToClear.slice()) {
    try {
      await dbConn.run(`SET GLOBAL ${setting}`);
      state.settingsToClear = state.settingsToClear.filter((s) => s !== setting);
    } catch (err) {
      // (The extension that has the setting didn't load: tried again next time.)
      log.debug("S3: couldn't set ", setting, err);
    }
  }
}

const secretParams = (creds: S3Credentials): string => {
  const params = [
    "TYPE s3",
    `KEY_ID ${sqlString(creds.accessKeyId)}`,
    `SECRET ${sqlString(creds.secretAccessKey)}`,
    `SESSION_TOKEN ${sqlString(creds.sessionToken ?? "")}`,
  ];
  if (creds.region) {
    params.push(`REGION ${sqlString(creds.region)}`); // (a bucket elsewhere is found by following S3's redirect)
  }
  if (creds.endpoint) {
    const url = new URL(creds.endpoint);
    params.push(
      `ENDPOINT ${sqlString(url.host + url.pathname.replace(/\/+$/, ""))}`,
      `USE_SSL ${url.protocol !== "http:"}`,
      "URL_STYLE 'path'"
    );
  }
  return params.join(", ");
};

/**
 * Give a database a source's credentials, as it is about to read s3:// files.
 * Resolves to undefined, or why there are none: public buckets still open.
 */
export function initS3Credentials(
  db: DuckDBInstance,
  dbConn: DuckDBConnection,
  source: S3CredentialSource
): Promise<string | undefined> {
  const state = dbState(db);
  const result = state.last.then(() => updateSecret(db, dbConn, source, state));
  state.last = result.catch(() => undefined);
  return result;
}

async function updateSecret(
  db: DuckDBInstance,
  dbConn: DuckDBConnection,
  source: S3CredentialSource,
  state: DbState
): Promise<string | undefined> {
  await clearAmbientCredentials(db, dbConn);
  let creds: S3Credentials;
  try {
    creds = await source();
  } catch (err) {
    const reason = String((err as any)?.message ?? err).trim();
    log.warn("S3: no AWS credentials found: ", reason);
    if (state.fingerprint !== "") {
      // (There were some: an open Parquet file needs them again, once there's a new login.)
      renewLater(db, source, state, RETRY_MS);
    }
    return reason;
  }
  const params = secretParams(creds);
  if (state.fingerprint !== params) {
    await dbConn.run(`CREATE OR REPLACE TEMPORARY SECRET ${SECRET_NAME} (${params})`);
    state.fingerprint = params;
    log.info("S3: using AWS credentials", creds.expiration ? `until ${creds.expiration.toISOString()}` : "");
  }
  // A Parquet file's view reads S3 again for each query, so temporary
  // credentials are renewed before they expire, not only when a file opens:
  clearTimeout(state.timer);
  if (creds.expiration !== undefined) {
    renewLater(db, source, state, Math.max(creds.expiration.getTime() - Date.now() - RENEW_BEFORE_MS, RETRY_MS));
  }
  return undefined;
}

const renewLater = (db: DuckDBInstance, source: S3CredentialSource, state: DbState, ms: number): void => {
  clearTimeout(state.timer);
  state.timer = setTimeout(async () => {
    let conn: DuckDBConnection | undefined;
    try {
      conn = await db.connect();
      await initS3Credentials(db, conn, source);
    } catch (err) {
      log.warn("S3: couldn't renew the AWS credentials: ", err);
    } finally {
      conn?.closeSync();
    }
  }, ms);
  (state.timer as any).unref?.();
};

/** An S3 error that credentials might fix. */
export const isS3AccessError = (err: unknown): boolean =>
  /\(HTTP 40[013]\b|AccessDenied|ExpiredToken|Forbidden/i.test(String((err as any)?.message ?? err));

/**
 * An error reading an s3:// path, with why there were no credentials (which
 * says what to do) when it's an access error.
 */
export const s3AccessError = (err: unknown, noCredentialsReason: string | undefined): unknown =>
  noCredentialsReason === undefined || !isS3AccessError(err)
    ? err
    : new Error(`${String((err as any)?.message ?? err)}\n\n${noCredentialsReason}`);
