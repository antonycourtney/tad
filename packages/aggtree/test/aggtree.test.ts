import * as sqlite3 from "sqlite3";
import * as reltab from "reltab";
import * as aggtree from "../src/aggtree";
import { PathTree } from "../src/PathTree";
import * as reltabSqlite from "reltab-sqlite";
import { textSpanContainsPosition, textSpanContainsTextSpan } from "typescript";
import { delimiter } from "path";
import * as log from "loglevel";
import * as util from "./testUtils";
import { executionAsyncId } from "async_hooks";
import {
  DataSourceConnection,
  DataSourceId,
  DbDataSource,
  getConnection,
} from "reltab";

log.setLevel("info");

let testCtx: DataSourceConnection;

const importCsv = async (db: sqlite3.Database, path: string) => {
  const md = await reltabSqlite.fastImport(db, path);
};

const pcols = ["JobFamily", "Title", "Union", "Name", "Base", "TCOE"];
const q0 = reltab.tableQuery("barttest").project(pcols);

let tree0: aggtree.VPivotTree;

beforeAll(async (): Promise<DataSourceConnection> => {
  log.setLevel("info"); // use "debug" for even more verbosity
  const showQueries = true;
  const connKey: DataSourceId = {
    providerName: "sqlite",
    resourceId: ":memory:",
  };
  const ctx = await getConnection(connKey);

  testCtx = ctx;

  const dbds = testCtx as DbDataSource;
  const driver = dbds.db as reltabSqlite.SqliteDriver;
  const db = driver.db;

  await importCsv(db, "../reltab-sqlite/test/support/sample.csv");
  await importCsv(db, "../reltab-sqlite/test/support/barttest.csv");

  const schema = await aggtree.getBaseSchema(testCtx, q0);
  log.debug("got schema: ", schema);

  tree0 = aggtree.vpivot(
    testCtx,
    q0,
    schema,
    ["JobFamily", "Title"],
    "Name",
    true,
    []
  );

  return testCtx;
});

test("rootQuery Test", async () => {
  const rq0 = tree0.rootQuery;
  log.info("root query exp:\n", rq0?.toJS());

  const res0 = await testCtx.evalQuery(rq0!);
  log.info("root query result:");
  util.logTable(res0);
  expect(res0).toMatchSnapshot();
});

test("initial applyPath operations", async () => {
  const q1 = tree0.applyPath([]);
  log.info("open root query:");
  log.info(q1.toJS());
  const res1 = await testCtx.evalQuery(q1);
  util.logTable(res1);

  const expCols = [
    "JobFamily",
    "Title",
    "Union",
    "Name",
    "Base",
    "TCOE",
    aggtree.recordCountColumn,
    "_tad_depth",
    "_tad_pivot",
    "_tad_isRoot",
    "_tad_sortVal_0",
    "_tad_sortVal_1",
    "_tad_sortVal_2",
    "_tad_path0",
    "_tad_path1",
  ];

  expect(res1.schema.columns).toEqual(expCols);
  expect(res1.rowData.length).toBe(9);

  const actSum = util.columnSum(res1, "TCOE");

  expect(actSum).toBe(4691559);
});

test("open specific node", async () => {
  const q2 = tree0.applyPath(["Executive Management"]);

  // console.log("after opening node: q2: ", JSON.stringify(q2, null, 2));

  const res2 = await testCtx.evalQuery(q2);

  // console.log('after applying path ["Executive Management"]:');
  // util.logTable(res2);
  expect(res2).toMatchSnapshot();

  const q3 = tree0.applyPath(["Executive Management", "General Manager"]);
  const res3 = await testCtx.evalQuery(q3);

  // console.log("after applying path /Executive Management/General Manager:");
  // util.logTable(res3);
  expect(res3).toMatchSnapshot();

  const openPaths = new PathTree({ '"Executive Management"': {} });
  const q4 = tree0.getTreeQuery(openPaths);
  const res4 = await testCtx.evalQuery(q4);

  // console.log("after treeQuery for path /Executive Management: ");
  util.logTable(res4);
});

// Based on aggTreeTest1 from original Tad test suite:
test("basic sorted aggTree test", async () => {
  const q0 = reltab.tableQuery("barttest").project(pcols);
  const schema = await aggtree.getBaseSchema(testCtx, q0);
  const tree0 = aggtree.vpivot(
    testCtx,
    q0,
    schema,
    ["JobFamily", "Title"],
    "Name",
    true,
    [
      ["TCOE", false],
      ["Base", true],
      ["Title", true],
    ]
  );

  // console.log("vpivot initial promise resolved...");

  const sq1 = tree0.getSortQuery(1);

  const res = await testCtx.evalQuery(sq1);
  // console.log("sort query depth 1: ");
  // util.logTable(res);

  expect(res).toMatchSnapshot();

  const sq2 = tree0.getSortQuery(2);

  const res2 = await testCtx.evalQuery(sq2);
  // console.log("sort query depth 2: ");
  // util.logTable(res2);
  expect(res2).toMatchSnapshot();

  const q1 = tree0.applyPath([]);

  // console.log("got depth 1 query and sortQuery, joining...: ");
  const jq1 = q1.join(sq1, "_tad_path0");
  const jres = await testCtx.evalQuery(jq1);

  // console.log("result of join query: ");
  // util.logTable(jres);
  expect(jres).toMatchSnapshot();
});

test("async aggTree sortedTreeQuery test", async () => {
  const q0 = reltab.tableQuery("barttest").project(pcols);
  const schema = await aggtree.getBaseSchema(testCtx, q0);
  const tree0 = aggtree.vpivot(
    testCtx,
    q0,
    schema,
    ["JobFamily", "Title"],
    "Name",
    true,
    [
      ["TCOE", false],
      ["Base", true],
      ["Title", true],
    ]
  );
  const rtc = testCtx;
  const openPaths = new PathTree({
    '"Executive Management"': { '"General Manager"': {} },
    '"Safety"': {},
  });
  const q4 = tree0.getTreeQuery(openPaths);
  const res4 = await rtc.evalQuery(q4);

  // console.log("tree query after opening paths:");
  // util.logTable(res4, { maxRows: 50 });

  const sq1 = tree0.getSortQuery(1);

  const res = await testCtx.evalQuery(sq1);
  // console.log("sort query depth 1: ");
  // util.logTable(res);

  expect(res).toMatchSnapshot();
  const sq2 = tree0.getSortQuery(2);

  const res2 = await testCtx.evalQuery(sq2);
  // console.log("sort query depth 2: ");
  // util.logTable(res2);
  expect(res2).toMatchSnapshot();

  const jq4 = q4.join(sq1, ["_tad_path0"]).join(sq2, ["_tad_path0", "_tad_path1"]);
  const jres4 = await rtc.evalQuery(jq4);
  // This join has no ORDER BY, so its row order is unspecified (and varies
  // across SQLite versions); sort the rows so the snapshot is deterministic:
  jres4.rowData.sort((r1, r2) =>
    JSON.stringify(r1).localeCompare(JSON.stringify(r2))
  );

  // console.log("tree query after sort joins:");
  // util.logTable(jres4, { maxRows: 50 });
  expect(jres4).toMatchSnapshot();

  const stq = tree0.getSortedTreeQuery(openPaths);

  console.log("full sorted tree query:\n", stq.toJS());

  const sres = await rtc.evalQuery(stq);

  // console.log("result of sorted tree query:");
  // util.logTable(sres, { maxRows: 50 });
  expect(sres).toMatchSnapshot();
});

test("basic initial view test", async () => {
  const q0 = reltab.tableQuery("barttest").project(pcols);
  const schema = await aggtree.getBaseSchema(testCtx, q0);
  const tree0 = aggtree.vpivot(testCtx, q0, schema, [], null, false, []);
  const rtc = testCtx;
  const openPaths = new PathTree({});

  const stq = tree0.getSortedTreeQuery(openPaths);

  console.log("full sorted tree query:\n", stq.toJS());

  const sqlStr = await (rtc as DbDataSource).getSqlForQuery(stq);

  console.log("SQL query: ", sqlStr);

  const sres = await rtc.evalQuery(stq);

  // console.log("result of sorted tree query:");
  // util.logTable(sres, { maxRows: 50 });
  expect(sres).toMatchSnapshot();
});

// The ranges for colours by value: each level's, from the same aggregation
// as the tree, checked against groups made here in JS.
describe("level stats", () => {
  const expectRange = (stats: aggtree.LevelStats, values: number[]) => {
    expect(stats.count).toBe(values.length);
    expect(stats.lo).toBe(Math.min(...values));
    expect(stats.hi).toBe(Math.max(...values));
    expect(stats.mean).toBeCloseTo(values.reduce((a, b) => a + b, 0) / values.length, 6);
  };

  /** Sum (or average) `col` over the rows grouped by `by`. */
  const groupValues = (rows: any[], by: string[], col: string, agg: "sum" | "avg") => {
    const groups = new Map<string, number[]>();
    for (const r of rows) {
      if (r[col] == null) continue;
      const k = JSON.stringify(by.map((b) => r[b]));
      groups.set(k, [...(groups.get(k) ?? []), r[col]]);
    }
    return [...groups.values()].map((vs) =>
      agg === "sum" ? vs.reduce((a, b) => a + b, 0) : vs.reduce((a, b) => a + b, 0) / vs.length
    );
  };

  test("each level's range, aggregated as the tree is", async () => {
    const rows = (await testCtx.evalQuery(q0)).rowData;
    const schema = await aggtree.getBaseSchema(testCtx, q0);
    const tree = aggtree.vpivot(testCtx, q0, schema, ["JobFamily", "Title"], "Name", true, [], {
      Base: "avg",
      TCOE: "sum",
    });
    // Depth 1: the job families; 2: their titles; 3: the leaf rows.
    const d1 = await tree.getLevelStats(1, ["Base", "TCOE"]);
    expectRange(d1.TCOE, groupValues(rows, ["JobFamily"], "TCOE", "sum"));
    expectRange(d1.Base, groupValues(rows, ["JobFamily"], "Base", "avg"));
    const d2 = await tree.getLevelStats(2, ["TCOE"]);
    expectRange(d2.TCOE, groupValues(rows, ["JobFamily", "Title"], "TCOE", "sum"));
    const d3 = await tree.getLevelStats(3, ["TCOE"]);
    expectRange(
      d3.TCOE,
      rows.map((r: any) => r.TCOE).filter((v: any) => v != null)
    );
  });

  test("a column the level is grouped by has no range there", async () => {
    const schema = await aggtree.getBaseSchema(testCtx, q0);
    const tree = aggtree.vpivot(testCtx, q0, schema, ["TCOE"], null, false, []);
    expect(Object.keys(await tree.getLevelStats(1, ["TCOE", "Base"]))).toEqual(["Base"]);
    expect(Object.keys(await tree.getLevelStats(2, ["TCOE", "Base"]))).toEqual(["TCOE", "Base"]);
  });
});

test("a number pivot's rows are in numeric order, not text order", async () => {
  const db = ((testCtx as DbDataSource).db as reltabSqlite.SqliteDriver).db;
  const ns = [2, 10, 9, -1, 100, 23];
  const sql = `CREATE TABLE nums (n INTEGER, x INTEGER); INSERT INTO nums VALUES ${ns.map((n) => `(${n}, 1)`).join(", ")};`;
  await new Promise<void>((resolve, reject) => db.exec(sql, (err) => (err ? reject(err) : resolve())));
  const q = reltab.tableQuery("nums");
  const schema = await aggtree.getBaseSchema(testCtx, q);
  expect(schema.columnType("n").kind).toBe("integer");
  const tree = aggtree.vpivot(testCtx, q, schema, ["n"], null, false, []);
  const res = await testCtx.evalQuery(tree.getSortedTreeQuery(new PathTree({})));
  const keys = res.rowData.filter((r: any) => r._tad_depth === 1).map((r: any) => Number(r._tad_pivot));
  expect(keys).toEqual([-1, 2, 9, 10, 23, 100]);
});

test("a group whose pivot key is NULL is sorted with the others", async () => {
  const db = ((testCtx as DbDataSource).db as reltabSqlite.SqliteDriver).db;
  const rows: [string | null, number][] = [["a", 1], ["a", 2], [null, 50], ["b", 10], [null, 60], ["c", 5]];
  const vals = rows.map(([k, v]) => `(${k === null ? "NULL" : `'${k}'`}, ${v})`).join(", ");
  const sql = `CREATE TABLE nullkeys (k TEXT, v INTEGER); INSERT INTO nullkeys VALUES ${vals};`;
  await new Promise<void>((resolve, reject) => db.exec(sql, (err) => (err ? reject(err) : resolve())));
  const q = reltab.tableQuery("nullkeys");
  const schema = await aggtree.getBaseSchema(testCtx, q);
  const keys = async (desc: boolean) => {
    const aggMap: { [c: string]: reltab.AggFn } = { [aggtree.recordCountColumn]: "sum" };
    for (const c of schema.columns) {
      aggMap[c] = schema.columnType(c).defaultAggFn;
    }
    aggMap.v = "avg";
    const tree = aggtree.vpivot(testCtx, q, schema, ["k"], null, false, [["v", !desc]], aggMap);
    const res = await testCtx.evalQuery(tree.getSortedTreeQuery(new PathTree({})));
    return res.rowData.filter((r: any) => r._tad_depth === 1).map((r: any) => r._tad_pivot);
  };
  // Averages: NULL 55, b 10, c 5, a 1.5.
  expect(await keys(true)).toEqual([null, "b", "c", "a"]);
  expect(await keys(false)).toEqual(["a", "c", "b", null]);
});

test("the record count column is shown as Row count, and a table's own Rec, Rows and Row count are its own", async () => {
  const db = ((testCtx as DbDataSource).db as reltabSqlite.SqliteDriver).db;
  const sql = `CREATE TABLE counts ("Rec" INTEGER, "Rows" INTEGER, "Row count" INTEGER, k TEXT);
    INSERT INTO counts VALUES (5, 50, 500, 'a'), (6, 60, 600, 'b'), (7, 70, 700, 'a');`;
  await new Promise<void>((resolve, reject) => db.exec(sql, (err) => (err ? reject(err) : resolve())));
  const q = reltab.tableQuery("counts");
  const { schema, recordCount } = await aggtree.getTableSchema(testCtx, q);
  expect(recordCount).toBe(true);
  expect(schema.columns).toEqual(["Rec", "Rows", "Row count", "k", aggtree.recordCountColumn]);
  expect(schema.displayName(aggtree.recordCountColumn)).toBe(aggtree.recordCountName);
  // Pivoted by k: the table's own columns sum their values, and the record
  // count column counts each group's rows.
  const aggMap: { [c: string]: reltab.AggFn } = { Rec: "sum", Rows: "sum", "Row count": "sum", k: "uniq" };
  aggMap[aggtree.recordCountColumn] = "sum";
  const tree = aggtree.vpivot(testCtx, q, schema, ["k"], null, false, [], aggMap);
  const res = await testCtx.evalQuery(tree.getSortedTreeQuery(new PathTree({})));
  const a = res.rowData.find((r: any) => r._tad_depth === 1 && r._tad_pivot === "a")!;
  expect([a.Rec, a.Rows, a["Row count"], a[aggtree.recordCountColumn]].map(Number)).toEqual([12, 120, 1200, 2]);
});
