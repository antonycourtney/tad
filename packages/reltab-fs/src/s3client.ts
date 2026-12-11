/*
 * The AWS SDK's S3 client, and the AWS credentials it finds, which DuckDB
 * is given (see reltab-duckdb's setS3CredentialSource). DuckDB's own
 * credential chain can take half a minute to find them (with an SSO login
 * more than an hour old: the SDK in DuckDB 2.0 is slow to refresh the
 * token); the AWS SDK for JavaScript takes about a second. It looks in the
 * same places: AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, or AWS_PROFILE
 * (an SSO profile included).
 */
import type { S3Client } from "@aws-sdk/client-s3";
import type { S3Credentials } from "reltab-duckdb";

let clientPromise: Promise<S3Client> | null = null;

export const s3Client = (): Promise<S3Client> => {
  if (clientPromise === null) {
    clientPromise = (async () => {
      const { S3Client } = await import("@aws-sdk/client-s3");
      // The profile's region, if it has one (the client needs one, and a
      // bucket elsewhere is found by following S3's redirect):
      let region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
      if (!region) {
        const probe = new S3Client({});
        try {
          region = await probe.config.region();
        } catch {
          region = "us-east-1";
        } finally {
          probe.destroy();
        }
      }
      return new S3Client({ region, followRegionRedirects: true });
    })();
  }
  return clientPromise;
};

/** AWS credentials for DuckDB (see reltab-duckdb's setS3CredentialSource). */
export const sdkCredentials = async (): Promise<S3Credentials> => {
  const client = await s3Client();
  const creds = await client.config.credentials();
  return {
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    sessionToken: creds.sessionToken,
    expiration: creds.expiration,
    region: await client.config.region(),
  };
};
