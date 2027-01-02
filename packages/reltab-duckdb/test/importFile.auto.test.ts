import { DuckDBInstance } from "@duckdb/node-api";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as reltab from "reltab";
import { DbDataSource } from "reltab";
import * as reltabDuckDB from "../src/reltab-duckdb";

let db: DuckDBInstance;
let dir: string;

const rows = async (sql: string) => {
  const conn = await db.connect();
  try {
    return (await conn.runAndReadAll(sql)).getRowObjectsJS();
  } finally {
    conn.closeSync();
  }
};
const columns = async (table: string) =>
  (await rows(`DESCRIBE ${table}`)).map((r) => `${r["column_name"]}:${r["column_type"]}`);
const count = async (table: string) => Number((await rows(`SELECT count(*) AS n FROM ${table}`))[0]["n"]);
const write = (name: string, text: string) => {
  const p = path.join(dir, name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
};
const writeFormat = async (format: string, p: string, sql: string) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const conn = await db.connect();
  await conn.run(`COPY (${sql}) TO ${reltabDuckDB.sqlString(p)} (FORMAT ${format})`);
  conn.closeSync();
  return p;
};
const writeParquet = (p: string, sql: string) => writeFormat("parquet", p, sql);
const writeAvro = (p: string, sql: string) => writeFormat("avro", p, sql);

beforeAll(async () => {
  db = await DuckDBInstance.create(":memory:");
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-import-"));
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test("file names that are SQL keywords, or have quotes in them (#260)", async () => {
  // (Windows doesn't allow " in file names.)
  const names = ["all.csv", "order.csv", "left.csv", "it's here.csv", ...(process.platform === "win32" ? [] : ['say "hi".csv'])];
  for (const name of names) {
    const p = write(name, "a,b\n1,2\n");
    const table = await reltabDuckDB.importFile(db, p);
    expect(table).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
    expect(await count(table)).toBe(1);
  }
  const t = await reltabDuckDB.importFile(db, path.join(dir, "all.csv"));
  expect(t.startsWith("t_all")).toBe(true);
});

test("rows with more fields than the header (#119)", async () => {
  const p = write("uneven.csv", "a,b,c,d\n1,2,3,4\n5,6,7,8,extra1,extra2\n9,10,11,12\n");
  const table = await reltabDuckDB.importFile(db, p);
  const cols = await columns(table);
  expect(cols.slice(0, 4)).toEqual(["a:BIGINT", "b:BIGINT", "c:BIGINT", "d:BIGINT"]);
  expect(cols.length).toBe(6);
  expect(await count(table)).toBe(3);
});

test("CSV options: NULL strings (#202), header, delimiter, types (#70)", async () => {
  const p = write("na.csv", "n;zip\nNA;02139\n8;94110\n");
  const table = await reltabDuckDB.nativeCSVImport(db, p, undefined, {
    nullstr: ["NA"],
    delim: ";",
    types: { zip: "VARCHAR" },
  });
  expect(await columns(table)).toEqual(["n:BIGINT", "zip:VARCHAR"]);
  expect((await rows(`SELECT zip FROM ${table} ORDER BY zip`)).map((r) => r["zip"])).toEqual(["02139", "94110"]);
  const noHeader = await reltabDuckDB.nativeCSVImport(db, write("nohead.csv", "1,2\n3,4\n"), undefined, { header: false });
  expect(await count(noHeader)).toBe(2);
});

test("a file that isn't UTF-8 is read as Latin-1 (#265)", async () => {
  const p = path.join(dir, "latin1.csv");
  fs.writeFileSync(p, Buffer.from("name,city\nJos\xe9,M\xfcnchen\nAnn,Paris\n", "latin1"));
  const table = await reltabDuckDB.importFile(db, p);
  expect((await rows(`SELECT * FROM ${table}`)).map((r) => r["city"])).toEqual(["München", "Paris"]);
});

test("JSON and newline-delimited JSON (#86)", async () => {
  const a = await reltabDuckDB.importFile(db, write("a.json", '[{"x": 1, "s": "a"}, {"x": 2, "s": "b"}]'));
  expect(await columns(a)).toEqual(["x:BIGINT", "s:VARCHAR"]);
  const b = await reltabDuckDB.importFile(db, write("b.ndjson", '{"x": 1}\n{"x": 2}\n{"x": 3}\n'));
  expect(await count(b)).toBe(3);
});

test("Avro files: one, by its contents, and a folder of them", async () => {
  const a = await writeAvro(
    path.join(dir, "events.avro"),
    `SELECT 1::INTEGER AS id, 'it''s' AS name, {'x': 1, 'y': 'z'} AS nested, [1, 2] AS arr,
       TIMESTAMP '2024-01-02 03:04:05.123456' AS ts
     UNION ALL SELECT 2, NULL, NULL, [], NULL`
  );
  expect(reltabDuckDB.formatFromName(a)).toBe("avro");
  const t = await reltabDuckDB.importFile(db, a);
  expect(t.startsWith("events")).toBe(true);
  expect(await columns(t)).toEqual([
    "id:INTEGER",
    "name:VARCHAR",
    "nested:STRUCT(x INTEGER, y VARCHAR)",
    "arr:INTEGER[]",
    "ts:TIMESTAMP",
  ]);
  expect((await rows(`SELECT id, name FROM ${t} ORDER BY id`)).map((r) => [r["id"], r["name"]])).toEqual([
    [1, "it's"],
    [2, null],
  ]);

  // An Avro file whose name doesn't say:
  const noExt = await writeAvro(path.join(dir, "events.bin"), "SELECT range AS i FROM range(4)");
  expect(await reltabDuckDB.sniffFormat(noExt)).toBe("avro");
  expect(await count(await reltabDuckDB.importFile(db, noExt))).toBe(4);

  // A folder of them, as one table:
  const folder = path.join(dir, "avro-parts");
  await writeAvro(path.join(folder, "part-0.avro"), "SELECT range AS i FROM range(3)");
  await writeAvro(path.join(folder, "part-1.avro"), "SELECT range AS i, 'x' AS extra FROM range(2)");
  const f = await reltabDuckDB.importFile(db, folder);
  expect(await count(f)).toBe(5);
  expect(await columns(f)).toEqual(["i:BIGINT", "extra:VARCHAR"]);
});

test("a file's format from its contents when its name doesn't say (#299)", async () => {
  const pq = await writeParquet(path.join(dir, "data.pqt"), "SELECT range AS i FROM range(5)");
  expect(await reltabDuckDB.sniffFormat(pq)).toBe("parquet");
  expect(await count(await reltabDuckDB.importFile(db, pq))).toBe(5);
  expect(await reltabDuckDB.sniffFormat(write("noext", "a,b\n1,2\n"))).toBe("csv");
  expect(await reltabDuckDB.sniffFormat(write("j.data", '{"a": 1}\n'))).toBe("json");
  expect(reltabDuckDB.formatFromName("x.PQ")).toBe("parquet");
  expect(reltabDuckDB.formatFromName("x.tsv.gz")).toBe("csv");
  expect(reltabDuckDB.formatFromName("x.unknown")).toBe(null);
});

test("a directory or a glob of Parquet files as one table (#261)", async () => {
  const spark = path.join(dir, "events.parquet");
  await writeParquet(path.join(spark, "part-0.parquet"), "SELECT range AS i FROM range(3)");
  await writeParquet(path.join(spark, "part-1.parquet"), "SELECT range AS i, 'x' AS extra FROM range(4)");
  write(path.join("events.parquet", "_SUCCESS"), "");
  const t = await reltabDuckDB.importFile(db, spark);
  expect(t.startsWith("events")).toBe(true);
  expect(await count(t)).toBe(7);
  expect(await columns(t)).toEqual(["i:BIGINT", "extra:VARCHAR"]);
  const g = await reltabDuckDB.importFile(db, path.join(spark, "*.parquet"));
  expect(await count(g)).toBe(7);

  // Several files chosen together (#200):
  const list = reltabDuckDB.makePathList([path.join(spark, "part-0.parquet"), path.join(spark, "part-1.parquet")]);
  expect(reltabDuckDB.isPathList(list)).toBe(true);
  expect(reltabDuckDB.isGlobPath(list)).toBe(false);
  const l = await reltabDuckDB.importFile(db, list);
  expect(l.startsWith("part_0")).toBe(true);
  expect(await count(l)).toBe(7);
  expect(reltabDuckDB.makePathList(["one.csv"])).toBe("one.csv");

  // Partitioned Hive style:
  const hive = path.join(dir, "sales");
  await writeParquet(path.join(hive, "year=2024", "a.parquet"), "SELECT 1 AS x");
  await writeParquet(path.join(hive, "year=2025", "b.parquet"), "SELECT 2 AS x");
  expect(await reltabDuckDB.datasetDirFormat(hive)).toBe("parquet");
  expect(await reltabDuckDB.datasetDirFormat(spark)).toBe("parquet");
  expect(await reltabDuckDB.datasetDirFormat(dir)).toBe(null);
  const h = await reltabDuckDB.importFile(db, hive);
  expect(await columns(h)).toEqual(["x:INTEGER", "year:BIGINT"]);

  // A single file in a partition's folder is just itself (#286):
  const one = await writeParquet(path.join(dir, "parts", "date=2024-01-01", "f.parquet"), "SELECT 'a' AS id, '2024-01-01' AS date");
  expect(await columns(await reltabDuckDB.importFile(db, one))).toEqual(["id:VARCHAR", "date:VARCHAR"]);
  const oneCsv = write(path.join("parts", "k=7", "f.csv"), "a\n1\n");
  expect(await columns(await reltabDuckDB.importFile(db, oneCsv))).toEqual(["a:BIGINT"]);
});

test("database files: by name, or by their first bytes", async () => {
  expect(reltabDuckDB.isDatabaseFile("x.sqlite")).toBe(true);
  expect(reltabDuckDB.isDatabaseFile(path.join(dir, "all.csv"))).toBe(false);
  const ddb = path.join(dir, "made.db");
  const other = await DuckDBInstance.create(ddb);
  const conn = await other.connect();
  await conn.run("CREATE SCHEMA s2; CREATE TABLE s2.t AS SELECT 1 AS x; CREATE TABLE m AS SELECT 2 AS y");
  conn.closeSync();
  other.closeSync();
  expect(reltabDuckDB.isDatabaseFile(ddb)).toBe(true);

  // Tables from every schema (#248), with names that work in a query:
  const dsConn = (await reltab.getConnection({ providerName: "duckdb", resourceId: ddb })) as DbDataSource;
  const driver = dsConn.db as reltabDuckDB.DuckDBDriver;
  const children = await driver.getChildren({ sourceId: driver.sourceId, path: [] });
  expect(children.map((c) => c.displayName)).toEqual(["m", "s2.t"]);
  for (const c of children) {
    const name = await driver.getTableName({ sourceId: driver.sourceId, path: [c.id] });
    expect((await driver.runSqlQuery(`SELECT count(*) AS n FROM ${name}`))[0]["n"]).toEqual(BigInt(1));
  }
});

test("an in-memory database spills to the system's temp folder (#156, #187)", async () => {
  const dsConn = (await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" })) as DbDataSource;
  const driver = dsConn.db as reltabDuckDB.DuckDBDriver;
  const rows = await driver.runSqlQuery("SELECT current_setting('temp_directory') AS t");
  expect(String(rows[0]["t"]).startsWith(os.tmpdir())).toBe(true);
});

test("timestamps keep their microseconds and nanoseconds (#221)", async () => {
  const dsConn = (await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" })) as DbDataSource;
  const q = reltab.sqlQuery(
    `SELECT TIMESTAMP '2024-05-01 12:00:00.123456' AS us, '2024-05-01 12:00:00.123456789'::TIMESTAMP_NS AS ns,
       TIMESTAMP '1960-01-01 00:00:00.000001' AS old, TIMESTAMP '2024-05-01 12:00:00.5' AS ms`
  );
  const res = await dsConn.evalQuery(q);
  const row = res.rowData[0];
  expect(row["us"]).toBe("2024-05-01T12:00:00.123456Z");
  expect(row["ns"]).toBe("2024-05-01T12:00:00.123456789Z");
  expect(row["old"]).toBe("1960-01-01T00:00:00.000001Z");
  expect(row["ms"]).toBeInstanceOf(Date);
  const render = (cid: string) => res.schema.columnType(cid).stringRender(row[cid]);
  expect(render("us")).toBe("2024-05-01T12:00:00.123456Z");
  expect(render("ms")).toBe("2024-05-01T12:00:00.500Z");
});

test("a database file that can't be read says why, without calling SQLite files DuckDB's", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tad-db-"));
  const file = (name: string, data: string | Buffer) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, data as any);
    return f;
  };
  const noise = Buffer.from(Array.from({ length: 8192 }, (_, i) => (i * 167 + (i >> 3) * 13) % 256));
  const open = (resourceId: string) => reltab.getConnection({ providerName: "duckdb", resourceId });
  try {
    await expect(open(file("locked.sqlite", noise))).rejects.toThrow(/locked\.sqlite isn't a SQLite database.*may be encrypted/);
    await expect(open(file("locked.duckdb", noise))).rejects.toThrow(/isn't a DuckDB database/);
    const broken = Buffer.concat([Buffer.from("SQLite format 3\u0000"), noise]);
    await expect(open(file("broken.sqlite", broken))).rejects.toThrow(/isn't a SQLite database.*damaged/);
    await expect(open(file("empty.sqlite", ""))).rejects.toThrow("empty.sqlite is empty.");
    const missing = path.join(dir, "moved.sqlite");
    await expect(open(missing)).rejects.toThrow(/There's no file at .*moved\.sqlite/);
    expect(fs.existsSync(missing)).toBe(false);
    // x.db could be anything: a database if it isn't text.
    expect(reltabDuckDB.isDatabaseFile(file("locked.db", noise))).toBe(true);
    expect(reltabDuckDB.isDatabaseFile(file("text.db", "a,b\n1,2\n"))).toBe(false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
