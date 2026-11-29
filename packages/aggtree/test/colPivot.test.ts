/*
 * Column pivots on SQLite (doc/direct-plan.md, phase 4): the spread columns'
 * aggregates per key, NULL keys, subtotals and totals, and sorting by a key.
 */
import * as sqlite3 from "sqlite3";
import * as reltab from "reltab";
import * as reltabSqlite from "reltab-sqlite";
import "reltab-sqlite"; // (registers the provider)
import { DataSourceConnection, DbDataSource, getConnection, QueryExp, Schema } from "reltab";
import * as aggtree from "../src/aggtree";
import { PathTree } from "../src/PathTree";

let conn: DataSourceConnection;
const base = reltab.tableQuery("orders");
let schema: Schema;

const ROWS = [
  [1, "East", "Q1", "A", 10, 1.5],
  [2, "East", "Q2", "A", 5, 2.5],
  [3, "West", "Q1", "B", 7, 1.0],
  [4, "West", "Q1", "A", 3, 3.0],
  [5, null, "Q2", "B", 4, 2.0],
  [6, "East", "Q1", "B", 2, 4.0],
];

beforeAll(async () => {
  conn = await getConnection({ providerName: "sqlite", resourceId: ":memory:" });
  const db = ((conn as DbDataSource).db as reltabSqlite.SqliteDriver).db as sqlite3.Database;
  const lit = (v: any) => (v === null ? "NULL" : typeof v === "string" ? `'${v}'` : String(v));
  const sql =
    "CREATE TABLE orders (id INTEGER, region TEXT, quarter TEXT, product TEXT, qty INTEGER, price REAL);" +
    ROWS.map((r) => `INSERT INTO orders VALUES (${r.map(lit).join(", ")});`).join("\n");
  await new Promise<void>((resolve, reject) => db.exec(sql, (err) => (err ? reject(err) : resolve())));
  schema = await aggtree.getBaseSchema(conn, base, false);
});

const opts = { subtotals: false, totals: true, valuesBelow: false };

/** The spread of `values` by `colPivot`, pivoted by `rows`: each row's label and values, by sort id. */
const crosstab = async (
  rows: string[],
  colPivot: string[],
  values: string[],
  aggMap: { [c: string]: reltab.AggFn },
  o = opts,
  sortKey: [string, boolean][] = []
) => {
  const { keys } = await aggtree.getPivotKeys(conn, base, schema, colPivot, false, 24);
  const cols = aggtree.spreadColumns(values, colPivot, keys, o);
  const q = aggtree.spreadQuery(base, schema, colPivot, cols);
  const s = await aggtree.getBaseSchema(conn, q, false);
  const fullAggs: { [c: string]: reltab.AggFn } = {};
  s.columns.forEach((c) => (fullAggs[c] = s.columnType(c).kind === "string" ? "uniq" : "sum"));
  const tree = aggtree.vpivot(
    conn,
    q,
    s,
    rows,
    null,
    true,
    sortKey.map(([id, asc]) => [cols.find((c) => c.sortId === id)?.id ?? id, asc]),
    aggtree.spreadAggMap({ ...fullAggs, ...aggMap }, cols),
    false
  );
  const res = await conn.evalQuery(tree.getSortedTreeQuery(new PathTree()));
  return {
    keys,
    cols,
    rows: res.rowData.map((r) => {
      const out: any = { label: r._tad_depth === 0 ? "Total" : r._tad_pivot };
      cols.forEach((c) => (out[c.sortId] = r[c.id]));
      return out;
    }),
  };
};

test("sums per key, with the total column", async () => {
  const t = await crosstab(["region"], ["quarter"], ["qty"], { qty: "sum" });
  expect(t.keys).toEqual([["Q1"], ["Q2"]]);
  expect(t.cols.map((c) => c.sortId)).toEqual(['qty@["Q1"]', 'qty@["Q2"]', "qty"]);
  expect(t.rows).toEqual([
    { label: "Total", 'qty@["Q1"]': 22, 'qty@["Q2"]': 9, qty: 31 },
    { label: null, 'qty@["Q1"]': null, 'qty@["Q2"]': 4, qty: 4 },
    { label: "East", 'qty@["Q1"]': 12, 'qty@["Q2"]': 5, qty: 17 },
    { label: "West", 'qty@["Q1"]': 10, 'qty@["Q2"]': null, qty: 10 },
  ]);
});

test("counts, averages, Uniq and the distinct count, per key", async () => {
  const at = async (v: string, fn: reltab.AggFn) =>
    (await crosstab(["region"], ["quarter"], [v], { [v]: fn })).rows.find((r) => r.label === "East");
  expect(await at("qty", "count")).toMatchObject({ 'qty@["Q1"]': 2, 'qty@["Q2"]': 1, qty: 3 });
  expect(await at("price", "avg")).toMatchObject({ 'price@["Q1"]': 2.75, 'price@["Q2"]': 2.5 });
  expect(await at("product", "uniq")).toMatchObject({ 'product@["Q1"]': null, 'product@["Q2"]': "A" });
  expect(await at("product", "countDistinct")).toMatchObject({ 'product@["Q1"]': 2, 'product@["Q2"]': 1, product: 2 });
});

test("a NULL key goes last, and its column has the NULL rows", async () => {
  const t = await crosstab(["quarter"], ["region"], ["qty"], { qty: "sum" });
  expect(t.keys).toEqual([["East"], ["West"], [null]]);
  expect(t.rows.find((r) => r.label === "Q2")).toEqual({
    label: "Q2",
    'qty@["East"]': 5,
    'qty@["West"]': null,
    "qty@[null]": 4,
    qty: 9,
  });
});

test("two levels: a subtotal after each outer key; values above or below", async () => {
  const o = { subtotals: true, totals: true, valuesBelow: false };
  const t = await crosstab([], ["region", "quarter"], ["qty"], { qty: "sum" }, o);
  expect(t.cols.map((c) => c.sortId)).toEqual([
    'qty@["East","Q1"]',
    'qty@["East","Q2"]',
    'qty@Σ["East"]',
    'qty@["West","Q1"]',
    'qty@Σ["West"]',
    'qty@[null,"Q2"]',
    "qty@Σ[null]",
    "qty",
  ]);
  expect(t.rows[0]).toMatchObject({ 'qty@Σ["East"]': 17, 'qty@Σ["West"]': 10, "qty@Σ[null]": 4, qty: 31 });
  const below = aggtree.spreadColumns(["qty", "price"], ["quarter"], [["Q1"], ["Q2"]], { ...o, valuesBelow: true });
  expect(below.map((c) => c.sortId)).toEqual(['qty@["Q1"]', 'price@["Q1"]', 'qty@["Q2"]', 'price@["Q2"]', "qty", "price"]);
  const above = aggtree.spreadColumns(["qty", "price"], ["quarter"], [["Q1"], ["Q2"]], o);
  expect(above.map((c) => c.sortId)).toEqual(['qty@["Q1"]', 'qty@["Q2"]', "qty", 'price@["Q1"]', 'price@["Q2"]', "price"]);
});

test("sorting by a key's column", async () => {
  const t = await crosstab(["region"], ["quarter"], ["qty"], { qty: "sum" }, opts, [['qty@["Q1"]', false]]);
  expect(t.rows.map((r) => r.label)).toEqual(["Total", "East", "West", null]);
  expect(aggtree.sortIdValue('qty@["Q1"]')).toBe("qty");
  expect(aggtree.sortIdValue('qty@Σ["East"]')).toBe("qty");
  expect(aggtree.sortIdValue("user@example.com")).toBeNull();
});

test("the cap, and how many keys there are", async () => {
  const k = await aggtree.getPivotKeys(conn, base, schema, ["id"], true, 4);
  expect(k.keys.map((x) => Number(x[0]))).toEqual([6, 5, 4, 3]);
  expect(k.total).toBe(6);
});
