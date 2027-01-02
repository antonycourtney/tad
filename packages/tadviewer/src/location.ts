/*
 * What's typed or pasted into File › Open Location: an address DuckDB reads
 * (s3://, https://, gs://...), a path, or a link copied from the AWS S3
 * console, which becomes its s3:// address so that it's read with the AWS
 * credentials Tad has rather than as a public web page.
 */
export type LocationResult = { location: string } | { error: string };

const NO_ADDRESS = "Enter an address, such as s3://bucket/folder/file.parquet.";

/** An S3 URL's key, which S3 writes with "+" for a space. */
const s3Key = (encoded: string): string => decodeURIComponent(encoded.replace(/\+/g, " "));

/** Query parameters that let anyone with a link read it: S3's (and its older kind), Google's and Azure's signatures, tokens. */
const SIGNATURE_PARAMS = /^(x-amz-(signature|credential|security-token)|x-goog-signature|signature|sig|.*token|.*key)$/i;

/** Whether an address is a secret in itself: a presigned link, or one with a password. */
export const isSecretLocation = (location: string): boolean => {
  try {
    const url = new URL(location);
    return url.password !== "" || Array.from(url.searchParams.keys()).some((k) => SIGNATURE_PARAMS.test(k));
  } catch {
    return false; // (a path)
  }
};

/** A link to S3 on the web, as an s3:// address, or null if it isn't one. */
const s3AddressOfUrl = (url: URL): string | null => {
  const host = url.hostname.toLowerCase();
  // The S3 console's page for a file (…/s3/object/bucket?prefix=key) or a bucket or folder (…/s3/buckets/bucket?prefix=folder/):
  if (host === "console.aws.amazon.com" || host.endsWith(".console.aws.amazon.com")) {
    const m = /^\/s3\/(object|buckets)\/([^/]+)\/?$/.exec(url.pathname);
    return m ? `s3://${decodeURIComponent(m[2])}/${url.searchParams.get("prefix") ?? ""}` : null;
  }
  // A presigned address carries its own credentials, so it's read as it is:
  if (!/\.amazonaws\.com(\.cn)?$/.test(host) || isSecretLocation(url.href)) {
    return null;
  }
  // bucket.s3.region.amazonaws.com/key:
  const vhost = /^(.+)\.s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com(?:\.cn)?$/.exec(host);
  if (vhost) {
    return `s3://${vhost[1]}/${s3Key(url.pathname.slice(1))}`;
  }
  // s3.region.amazonaws.com/bucket/key:
  if (/^s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com(?:\.cn)?$/.test(host)) {
    const [bucket, ...key] = url.pathname.slice(1).split("/");
    return bucket ? `s3://${bucket}/${s3Key(key.join("/"))}` : null;
  }
  return null;
};

/** The address to open for what was typed, or why it can't be opened. */
export const normalizeLocation = (text: string): LocationResult => {
  let s = text.trim();
  if (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) {
    s = s.slice(1, -1).trim();
  }
  if (s === "") {
    return { error: NO_ADDRESS };
  }
  // The S3 console's Copy ARN:
  const arn = /^arn:aws[a-z-]*:s3:::(.+)$/i.exec(s);
  if (arn) {
    return { location: `s3://${arn[1]}` };
  }
  if (/^https?:\/\//i.test(s) || /^file:\/\//i.test(s)) {
    let url: URL;
    let s3: string | null;
    try {
      url = new URL(s);
      if (url.protocol === "file:") {
        // (/C:/data/x.csv, on Windows)
        return { location: decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:)/i, "") };
      }
      s3 = s3AddressOfUrl(url);
    } catch {
      // (Not a URL, or a % that isn't an encoded character, as while typing one.)
      return { error: `${s} isn't an address Tad can read.` };
    }
    if (s3 !== null) {
      return { location: s3 };
    }
    if (/(^|\.)console\.aws\.amazon\.com$/i.test(url.hostname)) {
      return {
        error:
          "That's an AWS console page, but not an S3 bucket, folder or file. " +
          "In the S3 console, select a file and choose Copy S3 URI.",
      };
    }
    return { location: s };
  }
  // s3://, gs://, az:// and the like, which DuckDB reads:
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    return { location: s };
  }
  // A path (the main process expands "~"):
  if (s.startsWith("/") || s === "~" || s.startsWith("~/") || /^[a-z]:[\\/]/i.test(s) || s.startsWith("\\\\")) {
    return { location: s };
  }
  return {
    error: `Tad can't tell where "${s}" is. Enter an address starting with s3:// or https://, or a full path.`,
  };
};

const RECENT_KEY = "tad.recentLocations";
const MAX_RECENT = 10;

/** The addresses opened lately, latest first (kept in the window's local storage, but for presigned links). */
export const recentLocations = (): string[] => {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
};

export const rememberLocation = (location: string): void => {
  if (isSecretLocation(location)) {
    return;
  }
  try {
    const next = [location, ...recentLocations().filter((l) => l !== location)].slice(0, MAX_RECENT);
    globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // (No local storage: nothing is remembered.)
  }
};
