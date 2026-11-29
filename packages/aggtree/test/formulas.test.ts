/*
 * Formulas over aggregates in the tree (doc/direct-plan.md, phase 6), on
 * DuckDB (which checks them): a calculated column's "Of the totals" in row
 * pivots, the totals row and a column pivot, and a column pivot's values
 * shown as the change from the previous key.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as reltab from "reltab";
import { aggFormula, aggSlot, DataSourceConnection, DbDataSource, QueryExp, Schema, sqlExp } from "reltab";
import * as reltabDuckDB from "reltab-duckdb";
import * as aggtree from "../src/aggtree";
import { PathTree } from "../src/PathTree";

let conn: DataSourceConnection;
let base: QueryExp;
let schema: Schema;

// region, quarter, profit, sales
const ROWS: [string, string, number, number][] = [
  ["East", "Q1", 10, 100],
  ["East", "Q1", 30, 100],
  ["East", "Q2", 5, 50],
  ["West", "Q1", -10, 200],
  ["West", "Q2", 20, 100],
  ["West", "Q2", 40, 100],
];
const sum = (f: (r: (typeof ROWS)[0]) => boolean, k: 2 | 3) => ROWS.filter(f).reduce((a, r) => a + r[k], 0);

beforeAll(async () => {
  conn = await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" });
  const driver = (conn as DbDataSource).db as reltabDuckDB.DuckDBDriver;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aggtree-")), "store.csv");
  fs.writeFileSync(file, ["region,quarter,profit,sales", ...ROWS.map((r) => r.join(","))].join("\n") + "\n");
  const table = await reltabDuckDB.importFile(driver.db, file);
  base = reltab.tableQuery(table).extend("margin", sqlExp(`profit / sales`, "DOUBLE"));
  schema = await aggtree.getBaseSchema(conn, base, false);
});

const ofTotals = aggFormula(`${aggSlot(0)} / ${aggSlot(1)}`, [["sum", "profit"], ["sum", "sales"]], "DOUBLE");
const aggMapWith = (extra: aggtree.AggSpecMap, s: Schema = schema): aggtree.AggSpecMap => {
  const m: aggtree.AggSpecMap = {};
  s.columns.forEach((c) => (m[c] = s.columnType(c).kind === "string" ? "uniq" : "sum"));
  return { ...m, ...extra };
};

test("Of the totals: each group's formula of its inputs' totals, and the leaf rows' own", async () => {
  const tree = aggtree.vpivot(conn, base, schema, ["region"], null, true, [], aggMapWith({ margin: ofTotals }), false);
  const res = await conn.evalQuery(tree.getSortedTreeQuery(new PathTree().open(["East"])));
  const at = (label: string | null, depth: number) =>
    res.rowData.filter((r) => r._tad_depth === depth && (depth === 0 || r._tad_pivot === label)).map((r) => Number(r.margin));
  expect(at(null, 0)[0]).toBeCloseTo(sum(() => true, 2) / sum(() => true, 3));
  expect(at("East", 1)[0]).toBeCloseTo(sum((r) => r[0] === "East", 2) / sum((r) => r[0] === "East", 3));
  expect(at("West", 1)[0]).toBeCloseTo(sum((r) => r[0] === "West", 2) / sum((r) => r[0] === "West", 3));
  // East's rows: each its own margin.
  const leaves = res.rowData.filter((r) => r._tad_depth === 2).map((r) => Number(r.margin)).sort();
  expect(leaves).toEqual(ROWS.filter((r) => r[0] === "East").map((r) => r[2] / r[3]).sort());
  // Sorting by it sorts the groups by it (East's 45/250 above West's 50/400;
  // summing the rows' margins would put West first):
  const sorted = aggtree.vpivot(conn, base, schema, ["region"], null, false, [["margin", false]], aggMapWith({ margin: ofTotals }), false);
  const order = (await conn.evalQuery(sorted.getSortedTreeQuery(new PathTree()))).rowData.map((r) => r._tad_pivot);
  expect(order).toEqual(["East", "West"]);
});

/** Regions down the side, quarters across, `values`; each row's label and values by sort id. */
const crosstab = async (
  values: string[],
  extra: aggtree.AggSpecMap,
  showAs: { [v: string]: aggtree.ShowAs } = {},
  newestFirst = false
) => {
  const { keys } = await aggtree.getPivotKeys(conn, base, schema, ["quarter"], newestFirst, 24);
  const cols = aggtree.spreadColumns(values, ["quarter"], keys, { subtotals: false, totals: true, valuesBelow: false });
  const aggMap = aggMapWith(extra);
  const q = aggtree.spreadQuery(base, schema, ["quarter"], cols, { aggMap, showAs, newestFirst });
  const s = await aggtree.getBaseSchema(conn, q, false);
  const tree = aggtree.vpivot(
    conn,
    q,
    s,
    ["region"],
    null,
    true,
    [],
    aggtree.spreadAggMap(aggMapWith(aggMap, s), cols, { showAs, schema: s, newestFirst }),
    false
  );
  // (East open, for its leaf rows.)
  const res = await conn.evalQuery(tree.getSortedTreeQuery(new PathTree().open(["East"])));
  return res.rowData.map((r) => {
    const out: any = { label: r._tad_depth === 0 ? "Total" : r._tad_depth === 2 ? "leaf" : r._tad_pivot };
    cols.forEach((c) => (out[c.sortId] = r[c.id] == null ? null : Number(r[c.id])));
    return out;
  });
};

test("Of the totals under a column pivot: each key's own inputs", async () => {
  const rows = await crosstab(["margin"], { margin: ofTotals });
  const east = rows.find((r) => r.label === "East");
  // (A leaf row has its own margin, under its key.)
  expect(rows.filter((r) => r.label === "leaf").map((r) => r['margin@["Q1"]'] ?? r['margin@["Q2"]'])).toEqual(
    ROWS.filter((r) => r[0] === "East").map((r) => r[2] / r[3])
  );
  const f = (q: string) => sum((r) => r[0] === "East" && r[1] === q, 2) / sum((r) => r[0] === "East" && r[1] === q, 3);
  expect(east['margin@["Q1"]']).toBeCloseTo(f("Q1"));
  expect(east['margin@["Q2"]']).toBeCloseTo(f("Q2"));
  expect(east.margin).toBeCloseTo(sum((r) => r[0] === "East", 2) / sum((r) => r[0] === "East", 3));
});

test("shown as the change, or % change, from the previous key; the total stays a total", async () => {
  const q = (reg: string | null, qu: string) => sum((r) => (reg === null || r[0] === reg) && r[1] === qu, 3);
  const change = await crosstab(["sales"], {}, { sales: "change" });
  for (const reg of ["East", "West", null]) {
    const row = change.find((r) => r.label === (reg ?? "Total"));
    expect(row['sales@["Q1"]']).toBeNull();
    expect(row['sales@["Q2"]']).toBe(q(reg, "Q2") - q(reg, "Q1"));
    expect(row.sales).toBe(q(reg, "Q1") + q(reg, "Q2"));
  }
  // A change has no value in a leaf row:
  for (const leaf of change.filter((r) => r.label === "leaf")) {
    expect([leaf['sales@["Q1"]'], leaf['sales@["Q2"]']]).toEqual([null, null]);
  }
  // With the newest first, the previous key is the column to the right:
  const back = await crosstab(["sales"], {}, { sales: "change" }, true);
  const total = back.find((r) => r.label === "Total");
  expect(total['sales@["Q2"]']).toBe(q(null, "Q2") - q(null, "Q1"));
  expect(total['sales@["Q1"]']).toBeNull();
  const pct = await crosstab(["sales"], {}, { sales: "pctChange" });
  const west = pct.find((r) => r.label === "West");
  expect(west['sales@["Q2"]']).toBeCloseTo((q("West", "Q2") - q("West", "Q1")) / q("West", "Q1"));
  // Of a formula: its change, from each key's own inputs (a loss to a profit, over its size):
  const m = await crosstab(["margin"], { margin: ofTotals }, { margin: "pctChange" });
  const mw = m.find((r) => r.label === "West");
  const mq = (qu: string) => sum((r) => r[0] === "West" && r[1] === qu, 2) / q("West", qu);
  expect(mw['margin@["Q2"]']).toBeCloseTo((mq("Q2") - mq("Q1")) / Math.abs(mq("Q1")));
});
