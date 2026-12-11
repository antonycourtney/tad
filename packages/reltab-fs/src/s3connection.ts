/*
 * S3 connections: Amazon S3 as an AWS profile sees it (all its buckets, or
 * one bucket or folder), as a data source of its own (provider "s3"). Any
 * number can be open at once, each with its own profile: what's opened from
 * one is read with that profile's credentials (see FSDriver.getTableName).
 */
import { DataSourceId } from "reltab";
import { awsProfiles, describeAwsProfile } from "./s3client";
import { isS3BrowsePath, normalizeS3BrowsePath, s3BrowseDisplayName } from "./s3browse";

export interface S3ConnectionSpec {
  /** The AWS profile; without one, the default credentials (AWS_PROFILE, or the environment's keys). */
  profile?: string;
  /** What it shows: `s3://`, all the buckets (the default), or a bucket or folder (`s3://bucket/folder/`). */
  path?: string;
}

/**
 * The S3 bucket or folder someone typed, as a path to browse: `s3://` for
 * nothing, and `s3://` added to a bare bucket name. Throws if it isn't one.
 */
export const s3ConnectionPath = (typed: string | undefined): string => {
  let text = (typed ?? "").trim();
  if (text === "") {
    return "s3://";
  }
  if (!/^s3:\/\//i.test(text)) {
    text = "s3://" + text.replace(/^\/+/, "");
  }
  const path = normalizeS3BrowsePath("s3://" + text.slice("s3://".length));
  if (!isS3BrowsePath(path) || /^s3:\/\/\//.test(path)) {
    throw new Error(`"${typed}" isn't an S3 bucket or folder (such as s3://bucket/folder/).`);
  }
  return path;
};

/** An S3 connection's data source id: the same connection always has the same id. */
export const s3ConnectionId = (spec: S3ConnectionSpec): DataSourceId => {
  const path = s3ConnectionPath(spec.path);
  // (keys in the same order, and only those set, so that the id is the same)
  const id: S3ConnectionSpec = {};
  if (spec.profile) {
    id.profile = spec.profile;
  }
  if (path !== "s3://") {
    id.path = path;
  }
  return { providerName: "s3", resourceId: JSON.stringify(id) };
};

/** An S3 connection's spec, from its data source id's resourceId. */
export const parseS3ConnectionId = (resourceId: string): { profile?: string; path: string } => {
  let spec: S3ConnectionSpec;
  try {
    spec = JSON.parse(resourceId === "" ? "{}" : resourceId);
  } catch {
    throw new Error(`Not an S3 connection: ${resourceId}`);
  }
  return { profile: spec.profile || undefined, path: s3ConnectionPath(spec.path) };
};

/** Its name in Data sources: "Amazon S3 (profile)", or the bucket's or folder's name and the profile. */
export const s3ConnectionName = (spec: { profile?: string; path: string }): string => {
  const place = s3BrowseDisplayName(spec.path);
  return spec.profile ? `${place} (${spec.profile})` : place;
};

/**
 * The line under its name: which credentials it uses (the profile, its
 * account, role and region), and where it starts, if not at all the buckets.
 */
export const s3ConnectionDetail = async (spec: { profile?: string; path: string }): Promise<string> => {
  const profileName = spec.profile ?? process.env.AWS_PROFILE;
  let who: string;
  if (profileName) {
    const profile = (await awsProfiles().catch(() => [])).find((p) => p.name === profileName);
    const detail = profile !== undefined ? describeAwsProfile(profile) : "not in ~/.aws/config";
    const fromEnv = spec.profile === undefined ? " (AWS_PROFILE)" : "";
    who = `AWS profile ${profileName}${fromEnv}${detail ? ` · ${detail}` : ""}`;
  } else if (process.env.AWS_ACCESS_KEY_ID) {
    who = "AWS access key from the environment (AWS_ACCESS_KEY_ID)";
  } else {
    who = "No AWS profile: public buckets only";
  }
  return spec.path === "s3://" ? who : `${spec.path} · ${who}`;
};
