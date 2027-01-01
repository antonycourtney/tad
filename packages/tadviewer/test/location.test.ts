import { isSecretLocation, normalizeLocation, recentLocations, rememberLocation } from "../src/location";

const opens = (text: string) => normalizeLocation(text);

test("addresses DuckDB reads are opened as they are", () => {
  for (const a of [
    "s3://kk-bucket/data/berry=true/part-0.parquet",
    "s3://kk-bucket/data/*.parquet",
    "s3://kk-bucket",
    "s3://kk-bucket/data/",
    "s3://",
    "gs://bucket/x.csv",
    "https://example.com/data/weather.avro",
  ]) {
    expect(opens(a)).toEqual({ location: a });
  }
});

test("quotes and spaces around a pasted address are dropped", () => {
  expect(opens('  "s3://b/k.parquet"  ')).toEqual({ location: "s3://b/k.parquet" });
  expect(opens("'s3://b/k.parquet'")).toEqual({ location: "s3://b/k.parquet" });
});

test("links from the S3 console become s3:// addresses", () => {
  // A file's page, a folder's, a bucket's:
  expect(
    opens(
      "https://ca-central-1.console.aws.amazon.com/s3/object/kk-iceberg?region=ca-central-1&bucketType=general&prefix=data%2F5aY2Nw%2Fberry%3Dtrue%2Fpart-0.parquet"
    )
  ).toEqual({ location: "s3://kk-iceberg/data/5aY2Nw/berry=true/part-0.parquet" });
  expect(
    opens("https://us-east-1.console.aws.amazon.com/s3/buckets/kk-iceberg?region=ca-central-1&prefix=metadata/&showversions=false")
  ).toEqual({ location: "s3://kk-iceberg/metadata/" });
  expect(opens("https://console.aws.amazon.com/s3/buckets/kk-iceberg")).toEqual({ location: "s3://kk-iceberg/" });
  // Its Object URL (S3 writes a space as "+"), and Copy ARN:
  expect(opens("https://kk-iceberg.s3.ca-central-1.amazonaws.com/data/my+file%2B1.parquet")).toEqual({
    location: "s3://kk-iceberg/data/my file+1.parquet",
  });
  expect(opens("https://my.dotted.bucket.s3.amazonaws.com/a/b.csv")).toEqual({ location: "s3://my.dotted.bucket/a/b.csv" });
  expect(opens("https://s3.us-west-2.amazonaws.com/kk-bucket/a/b.csv")).toEqual({ location: "s3://kk-bucket/a/b.csv" });
  expect(opens("arn:aws:s3:::kk-iceberg/metadata/m0.avro")).toEqual({ location: "s3://kk-iceberg/metadata/m0.avro" });
});

test("a presigned S3 link is read as it is: it carries its own credentials", () => {
  const presigned = "https://b.s3.amazonaws.com/k.parquet?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc";
  expect(opens(presigned)).toEqual({ location: presigned });
});

test("paths, and what isn't an address", () => {
  expect(opens("/Users/me/data/x.parquet")).toEqual({ location: "/Users/me/data/x.parquet" });
  expect(opens("~/data/x.parquet")).toEqual({ location: "~/data/x.parquet" });
  expect(opens("file:///Users/me/my%20data/x.csv")).toEqual({ location: "/Users/me/my data/x.csv" });
  expect(opens("C:\\data\\x.csv")).toEqual({ location: "C:\\data\\x.csv" });
  expect(opens("   ")).toHaveProperty("error");
  expect(opens("data/x.parquet")).toHaveProperty("error");
  expect((opens("https://us-east-1.console.aws.amazon.com/ec2/home") as { error: string }).error).toMatch(/Copy S3 URI/);
});

test("recent addresses: latest first, no repeats, at most 10", () => {
  const store: { [k: string]: string } = {};
  (globalThis as any).localStorage = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
  };
  try {
    expect(recentLocations()).toEqual([]);
    for (let i = 0; i < 12; i++) {
      rememberLocation(`s3://b/${i}.parquet`);
    }
    rememberLocation("s3://b/5.parquet");
    const recent = recentLocations();
    expect(recent).toHaveLength(10);
    expect(recent[0]).toBe("s3://b/5.parquet");
    expect(recent[1]).toBe("s3://b/11.parquet");
    expect(recent.filter((r) => r === "s3://b/5.parquet")).toHaveLength(1);
  } finally {
    delete (globalThis as any).localStorage;
  }
  // Without local storage, nothing is remembered, and nothing fails:
  rememberLocation("s3://b/x.parquet");
  expect(recentLocations()).toEqual([]);
});

test("an address being typed, with half an encoded character, isn't one yet", () => {
  for (const a of ["https://b.s3.amazonaws.com/my%", "https://b.s3.amazonaws.com/my%2", "file:///tmp/100%"]) {
    expect(opens(a)).toHaveProperty("error");
  }
});

test("a file: address on Windows", () => {
  expect(opens("file:///C:/my%20data/x.csv")).toEqual({ location: "C:/my data/x.csv" });
});

test("presigned links are opened as they are, and not remembered", () => {
  const secret = [
    "https://b.s3.amazonaws.com/k.csv?X-Amz-Credential=a&X-Amz-Signature=abc",
    "https://b.s3.amazonaws.com/k.csv?AWSAccessKeyId=A&Expires=1&Signature=abc",
    "https://storage.googleapis.com/b/k.csv?X-Goog-Signature=abc",
    "https://a.blob.core.windows.net/c/k.csv?sv=2022&sig=abc",
    "https://me:password@example.com/k.csv",
    "https://example.com/k.csv?access_token=abc",
  ];
  const store: { [k: string]: string } = {};
  (globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => (store[k] = v) };
  try {
    for (const a of secret) {
      expect(opens(a)).toEqual({ location: a });
      rememberLocation(a);
    }
    expect(recentLocations()).toEqual([]);
  } finally {
    delete (globalThis as any).localStorage;
  }
  for (const a of ["https://example.com/k.csv?year=2024", "s3://b/k.csv", "/data/x.csv"]) {
    expect(isSecretLocation(a)).toBe(false);
  }
});
