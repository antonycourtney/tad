import { isS3BrowsePath, normalizeS3BrowsePath, s3BrowseDisplayName, s3FilePath, s3ListError } from "../src/s3browse";

test("what's browsed: buckets, a bucket, a folder; not a file or a pattern", () => {
  for (const p of ["s3://", "s3://kk-bucket", "s3://kk-bucket/", "s3://kk-bucket/data/", "S3://kk-bucket/data/"]) {
    expect(isS3BrowsePath(p)).toBe(true);
  }
  for (const p of ["s3://kk-bucket/data/x.parquet", "s3://kk-bucket/data/*.parquet", "s3://b/*/", "/tmp/", "https://b/"]) {
    expect(isS3BrowsePath(p)).toBe(false);
  }
  expect(normalizeS3BrowsePath("s3://kk-bucket")).toBe("s3://kk-bucket/");
  expect(normalizeS3BrowsePath("s3://kk-bucket/data/")).toBe("s3://kk-bucket/data/");
  expect(normalizeS3BrowsePath("s3://")).toBe("s3://");
});

test("names in the tree", () => {
  expect(s3BrowseDisplayName("s3://")).toBe("Amazon S3");
  expect(s3BrowseDisplayName("s3://kk-bucket")).toBe("kk-bucket");
  expect(s3BrowseDisplayName("s3://kk-bucket/data/berry=true/")).toBe("berry=true");
});

test("the file at a path in the tree (which starts with '.', the root)", () => {
  expect(s3FilePath("s3://", [".", "kk-bucket", "data", "x.parquet"])).toBe("s3://kk-bucket/data/x.parquet");
  expect(s3FilePath("s3://kk-bucket", [".", "data", "x.parquet"])).toBe("s3://kk-bucket/data/x.parquet");
  expect(s3FilePath("s3://kk-bucket/data/", [".", "berry=true", "x.parquet"])).toBe("s3://kk-bucket/data/berry=true/x.parquet");
  expect(s3FilePath("s3://kk-bucket/", [".", "top.csv"])).toBe("s3://kk-bucket/top.csv");
});

test("listing errors say what to do", () => {
  const saved = process.env.AWS_PROFILE;
  process.env.AWS_PROFILE = "sa";
  try {
    const expired = s3ListError(
      Object.assign(new Error("Token is expired. To refresh this SSO session run 'aws sso login'"), { name: "CredentialsProviderError" }),
      "the S3 buckets"
    );
    expect(expired.message).toMatch(/^Couldn't list the S3 buckets: Token is expired/);
    expect(expired.message).toMatch(/aws sso login/);
    const denied = s3ListError(Object.assign(new Error("Access Denied"), { name: "AccessDenied" }), "s3://other/");
    expect(denied.message).toMatch(/The AWS profile sa can't list this/);
    const other = s3ListError(new Error("socket hang up"), "s3://b/");
    expect(other.message).toBe("Couldn't list s3://b/: socket hang up");
  } finally {
    if (saved === undefined) {
      delete process.env.AWS_PROFILE;
    } else {
      process.env.AWS_PROFILE = saved;
    }
  }
});
