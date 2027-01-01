/*
 * Browsing S3 in the Data Sources panel: the buckets an AWS profile can see
 * (the root `s3://`), and a bucket's folders and files (`s3://bucket/` or
 * `s3://bucket/folder/`). DuckDB reads S3 files but can't list a folder or
 * the buckets, so this lists them with the AWS SDK. Its credentials come from
 * the same places as DuckDB's (see s3client.ts).
 */
import type { S3Client } from "@aws-sdk/client-s3";
import { forgetS3Client, NO_DEFAULT_CREDENTIALS, noCredentialsHint, s3Client, s3Endpoint } from "./s3client";

/** A bucket or folder to browse: `s3://`, `s3://bucket`, `s3://bucket/folder/`. Not a file or a pattern. */
export const isS3BrowsePath = (pathname: string): boolean => {
  if (!pathname.toLowerCase().startsWith("s3://") || /[*?]/.test(pathname)) {
    return false;
  }
  const rest = pathname.slice("s3://".length);
  return !rest.includes("/") || rest.endsWith("/");
};

/** The same place, written one way: `s3://`, `s3://bucket/` or `s3://bucket/folder/`. */
export const normalizeS3BrowsePath = (pathname: string): string => {
  const rest = pathname.slice("s3://".length);
  return rest === "" || rest.endsWith("/") ? "s3://" + rest : "s3://" + rest + "/";
};

interface S3Place {
  bucket: string | null; // null: all the buckets
  prefix: string; // "" or a folder's key, ending in "/"
}

const parseBrowsePath = (root: string): S3Place => {
  const rest = normalizeS3BrowsePath(root).slice("s3://".length);
  if (rest === "") {
    return { bucket: null, prefix: "" };
  }
  const slash = rest.indexOf("/");
  return { bucket: rest.slice(0, slash), prefix: rest.slice(slash + 1) };
};

/**
 * What a node in the tree under a browsed root is: the root's bucket (or,
 * under `s3://`, the first name) and the key below it. The tree's paths start
 * with "." for the root itself.
 */
const placeOf = (root: string, names: string[]): { bucket: string | null; key: string } => {
  const place = parseBrowsePath(root);
  const parts = names.filter((n) => n !== "." && n !== "");
  if (place.bucket === null) {
    return parts.length === 0 ? { bucket: null, key: "" } : { bucket: parts[0], key: parts.slice(1).join("/") };
  }
  return { bucket: place.bucket, key: place.prefix + parts.join("/") };
};

/** The s3:// path of a file in the tree under a browsed root. */
export const s3FilePath = (root: string, names: string[]): string => {
  const { bucket, key } = placeOf(root, names);
  return bucket === null ? "s3://" : `s3://${bucket}/${key}`;
};

/** How a browsed root is named in the tree. */
export const s3BrowseDisplayName = (root: string): string => {
  const { bucket, prefix } = parseBrowsePath(root);
  if (bucket === null) {
    return "Amazon S3";
  }
  const folders = prefix.split("/").filter((p) => p !== "");
  return folders.length > 0 ? folders[folders.length - 1] : bucket;
};

export interface S3Entry {
  name: string;
  isFolder: boolean;
}

export interface S3Listing {
  entries: S3Entry[];
  /** There are more than were listed (see S3_MAX_ENTRIES). */
  truncated: boolean;
}

/** At most this many entries of a folder are listed (10 requests). */
export const S3_MAX_ENTRIES = 10_000;

let anonymousClientPromise: Promise<S3Client> | null = null;

/** For a public bucket, when there are no credentials: requests that aren't signed. */
const anonymousS3Client = (): Promise<S3Client> => {
  if (anonymousClientPromise === null) {
    anonymousClientPromise = (async () => {
      const { S3Client } = await import("@aws-sdk/client-s3");
      const region = await (await s3Client()).config.region();
      const endpoint = await s3Endpoint();
      // (Empty credentials, so the SDK doesn't look for any, and a signer that leaves requests as they are.)
      return new S3Client({
        region,
        ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
        followRegionRedirects: true,
        credentials: { accessKeyId: "", secretAccessKey: "" },
        signer: { sign: async (request) => request },
      });
    })();
  }
  return anonymousClientPromise;
};

const isNoCredentialsError = (err: unknown): boolean =>
  /CredentialsProviderError|Could not load credentials/i.test(`${(err as any)?.name ?? ""} ${(err as any)?.message ?? err}`);

/**
 * Says what to do about errors that are about credentials or access. With a
 * profile: an S3 connection's (see s3connection.ts); without, the default
 * credentials.
 */
export const s3ListError = (err: unknown, what: string, connectionProfile?: string): Error => {
  const e = err as { name?: string; message?: string; Code?: string };
  const message = e?.message ?? String(err);
  const text = `${e?.name ?? ""} ${e?.Code ?? ""} ${message}`;
  const profileName = connectionProfile ?? process.env.AWS_PROFILE;
  const profile = profileName ? `the AWS profile ${profileName}` : "your AWS credentials";
  let hint = "";
  if (/CredentialsProviderError|Could not load credentials|ExpiredToken|Token is expired|refresh failed|SSO session/i.test(text)) {
    forgetS3Client(connectionProfile); // (so that trying again, after signing in, looks afresh)
    hint =
      connectionProfile !== undefined
        ? `\n\n${noCredentialsHint(connectionProfile)}`
        : `\n\n${NO_DEFAULT_CREDENTIALS}`;
  } else if (/AccessDenied|Forbidden|InvalidAccessKeyId|SignatureDoesNotMatch/i.test(text)) {
    hint = `\n\n${profile[0].toUpperCase() + profile.slice(1)} can't list this. A bucket in another AWS account needs that account's profile.`;
  }
  return new Error(`Couldn't list ${what}: ${message}${hint}`);
};

/** The buckets the credentials (a profile's, or the default ones) can see, by name. */
export const listS3Buckets = async (profile?: string): Promise<string[]> => {
  const { ListBucketsCommand } = await import("@aws-sdk/client-s3");
  try {
    const client = await s3Client(profile);
    const out = await client.send(new ListBucketsCommand({}));
    return (out.Buckets ?? [])
      .map((b) => b.Name ?? "")
      .filter((n) => n !== "")
      .sort((a, b) => a.localeCompare(b));
  } catch (err) {
    throw s3ListError(err, "the S3 buckets", profile);
  }
};

/**
 * A folder's subfolders, then its files (the first S3_MAX_ENTRIES). Without
 * a profile, or credentials, a public bucket is listed all the same.
 */
export const listS3Folder = async (bucket: string, prefix: string, profile?: string): Promise<S3Listing> => {
  try {
    return await listFolderWith(await s3Client(profile), bucket, prefix);
  } catch (err) {
    // (a profile chosen for a connection is used, or else said to need signing in)
    if (profile === undefined && isNoCredentialsError(err)) {
      try {
        return await listFolderWith(await anonymousS3Client(), bucket, prefix);
      } catch {
        // (not a public bucket: the first error says what to do)
      }
    }
    throw s3ListError(err, `s3://${bucket}/${prefix}`, profile);
  }
};

const listFolderWith = async (client: S3Client, bucket: string, prefix: string): Promise<S3Listing> => {
  const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
  const folders: S3Entry[] = [];
  const files: S3Entry[] = [];
  let token: string | undefined = undefined;
  do {
    const out: any = await client.send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, Delimiter: "/", ContinuationToken: token })
    );
    for (const p of out.CommonPrefixes ?? []) {
      const name = (p.Prefix ?? "").slice(prefix.length).replace(/\/$/, "");
      if (name !== "") {
        folders.push({ name, isFolder: true });
      }
    }
    for (const o of out.Contents ?? []) {
      const name = (o.Key ?? "").slice(prefix.length);
      if (name !== "") {
        files.push({ name, isFolder: false });
      }
    }
    token = out.IsTruncated ? out.NextContinuationToken : undefined;
  } while (token !== undefined && folders.length + files.length < S3_MAX_ENTRIES);
  return { entries: folders.concat(files), truncated: token !== undefined };
};

/** The entries of a node in the tree under a browsed root: buckets, or a folder's contents. */
export const listS3 = async (root: string, names: string[], profile?: string): Promise<S3Listing> => {
  const { bucket, key } = placeOf(root, names);
  if (bucket === null) {
    return { entries: (await listS3Buckets(profile)).map((name) => ({ name, isFolder: true })), truncated: false };
  }
  return listS3Folder(bucket, key === "" || key.endsWith("/") ? key : key + "/", profile);
};
