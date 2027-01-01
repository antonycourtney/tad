/*
 * Which buckets a data source path reads, and with which AWS profile: what
 * Tad asks about before it opens someone else's saved view (see tad-app's
 * savedSources.ts).
 */
import { DataSourcePath } from "reltab";
import { isS3Path, pathList } from "reltab-duckdb";
import { isS3BrowsePath, s3FilePath } from "./s3browse";
import { parseS3ConnectionId } from "./s3connection";

export interface S3Place {
  /** The AWS profile; without one, the default credentials. */
  profile?: string;
  /** "" for the list of buckets. */
  bucket: string;
}

export const s3PlacesOf = ({ sourceId, path }: DataSourcePath): S3Place[] => {
  let profile: string | undefined;
  let root: string;
  if (sourceId.providerName === "s3") {
    ({ profile, path: root } = parseS3ConnectionId(sourceId.resourceId));
  } else if (sourceId.providerName === "localfs") {
    root = sourceId.resourceId;
  } else {
    return [];
  }
  const files = isS3BrowsePath(root) ? [s3FilePath(root, path)] : pathList(root).filter(isS3Path);
  const buckets = new Set(files.map((f) => f.slice("s3://".length).split("/")[0]));
  return Array.from(buckets, (bucket) => ({ profile, bucket }));
};
