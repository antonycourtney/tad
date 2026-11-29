/*
 * Calculated columns (doc/direct-plan.md, phase 3): SQL expressions as
 * extends, the describe call, and the safety check that every query's
 * calculated SQL goes through.
 */
import * as reltab from "reltab";
import { DataSourceConnection, DbDataSource, deserializeQueryReq, sqlExp } from "reltab";
import * as reltabDuckDB from "../src/reltab-duckdb";

let conn: DataSourceConnection;
const bart = reltab.tableQuery("barttest");

beforeAll(async () => {
  conn = await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" });
  const driver = (conn as DbDataSource).db as reltabDuckDB.DuckDBDriver;
  await reltabDuckDB.nativeCSVImport(driver.db, "test/support/barttest.csv");
});

test("a calculated column is an extend with its SQL and type", async () => {
  const q = bart.extend("double_tcoe", sqlExp(`"TCOE" * 2`, "DOUBLE")).project(["TCOE", "double_tcoe"]);
  const res = await conn.evalQuery(q, 0, 5);
  expect(res.schema.columnType("double_tcoe").kind).toBe("real");
  for (const r of res.rowData) {
    expect(Number(r["double_tcoe"])).toBeCloseTo(Number(r["TCOE"]) * 2);
  }
});

test("a calculated column can use another (DuckDB's lateral aliases)", async () => {
  const q = bart
    .extend("a", sqlExp(`"TCOE" + 1`, "DOUBLE"))
    .extend("b", sqlExp(`"a" * 10`, "DOUBLE"))
    .project(["TCOE", "a", "b"]);
  const res = await conn.evalQuery(q, 0, 3);
  for (const r of res.rowData) {
    expect(Number(r["b"])).toBeCloseTo((Number(r["TCOE"]) + 1) * 10);
  }
  // ...and be grouped by, and filtered on:
  const initials = bart.extend("family_initial", sqlExp(`left("Job Family", 1)`, "VARCHAR"));
  const all = await conn.evalQuery(initials.groupBy(["family_initial"], ["TCOE"]));
  expect(all.rowData.length).toBeGreaterThan(1);
  const first = String(all.rowData[0]["family_initial"]);
  const one = await conn.evalQuery(
    initials
      .filter(reltab.and().eq(reltab.col("family_initial"), reltab.constVal(first)))
      .groupBy(["family_initial"], ["TCOE"])
  );
  expect(one.rowData.length).toBe(1);
});

test("a window counts every row, whatever filters the view has", async () => {
  // Rows like each row's Job Family, in the whole table:
  const q = bart.extend("n", sqlExp(`count(*) OVER (PARTITION BY "Job Family")`, "BIGINT"));
  const all = await conn.evalQuery(bart.groupBy(["Job Family"], [["count", "TCOE"]]));
  const perFamily = new Map(all.rowData.map((r) => [String(r["Job Family"]), Number(r["TCOE"])]));
  // A filter on another column doesn't change the counts (it isn't applied before the window):
  const top = await conn.evalQuery(q.filter(reltab.and().gt(reltab.col("TCOE"), reltab.constVal(300000))));
  expect(top.rowData.length).toBeGreaterThan(0);
  for (const r of top.rowData) {
    expect(Number(r["n"])).toBe(perFamily.get(String(r["Job Family"])));
  }
  // And a filter on the count works:
  const big = Math.max(...perFamily.values());
  const most = await conn.evalQuery(q.filter(reltab.and().eq(reltab.col("n"), reltab.constVal(big))));
  const families = [...perFamily.values()].filter((n) => n === big).length;
  expect(most.rowData.length).toBe(big * families);
});

describe("formulas over aggregates (phase 6)", () => {
  const { aggFormula, aggSlot } = reltab;
  const ratio = aggFormula(`${aggSlot(0)} / ${aggSlot(1)}`, [["sum", "TCOE"], ["count", "TCOE"]], "DOUBLE");

  test("a group's value is the formula of its inputs' aggregates", async () => {
    const q = bart.groupBy(["Job Family"], [["avg", "TCOE"], { id: "per_row", formula: ratio }]);
    const res = await conn.evalQuery(q);
    expect(res.schema.columnType("per_row").kind).toBe("real");
    expect(res.rowData.length).toBeGreaterThan(1);
    for (const r of res.rowData) {
      expect(Number(r["per_row"])).toBeCloseTo(Number(r["TCOE"]));
    }
    // With no grouping columns, the table's (the totals row):
    const all = await conn.evalQuery(bart.groupBy([], [{ id: "TCOE", formula: ratio }]));
    const avg = await conn.evalQuery(bart.groupBy([], [["avg", "TCOE"]]));
    expect(Number(all.rowData[0]["TCOE"])).toBeCloseTo(Number(avg.rowData[0]["TCOE"]));
  });

  test("it crosses the wire, and its SQL is checked", async () => {
    const q = bart.groupBy([], [{ id: "x", formula: ratio }]);
    const back = deserializeQueryReq(JSON.stringify({ query: q })).query as reltab.QueryExp;
    const res = await conn.evalQuery(back);
    expect(Number(res.rowData[0]["x"])).toBeGreaterThan(0);
    const bad = aggFormula(`length(current_setting('home_directory')) + ${aggSlot(0)}`, [["sum", "TCOE"]], "DOUBLE");
    await expect(conn.evalQuery(bart.groupBy([], [{ id: "x", formula: bad }]))).rejects.toThrow(/didn’t run/);
  });
});

test("the SQL crosses the wire (the query reviver)", () => {
  const q = bart.extend("x", sqlExp(`"TCOE" / 2`, "DOUBLE"));
  const back = deserializeQueryReq(JSON.stringify({ query: q })).query as reltab.QueryExp;
  expect(back.sqlExps()).toEqual([`"TCOE" / 2`]);
  expect(back.toJS()).toContain(`sqlExp("\\"TCOE\\" / 2", "DOUBLE")`);
});

test("describeExpr gives the type, or DuckDB's error", async () => {
  expect(await conn.describeExpr(bart, `"TCOE" / 2`)).toEqual({ sqlType: "DOUBLE" });
  expect(await conn.describeExpr(bart, `year(current_date)`)).toEqual({ sqlType: "BIGINT" });
  const bad = await conn.describeExpr(bart, `"TCEO" * 2`);
  expect(bad.error).toMatch(/TCEO/);
  // A suggestion, from DuckDB's candidate bindings:
  expect(bad.error).toMatch(/TCOE/);
});

describe("the safety check", () => {
  const refused = async (sql: string) => (await conn.describeExpr(bart, sql)).error;

  test("expressions over the columns, with the usual functions, pass", async () => {
    for (const sql of [
      `"TCOE" + 1`,
      `upper("Job Family")`,
      `CASE WHEN "TCOE" > 100000 THEN 'High' ELSE 'Low' END`,
      `date_trunc('month', DATE '2026-01-15')`,
      `split_part("Title", ' ', 1)`,
      `list_transform([1, 2], lambda x: x + 1)`,
      `"Title" LIKE '%Manager%'`,
      `count(*) OVER (PARTITION BY "Job Family", "Title")`,
      `rank() OVER (ORDER BY "TCOE" DESC)`,
      `sum("TCOE") OVER (ORDER BY "TCOE" ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)`,
    ]) {
      expect({ sql, why: await refused(sql) }).toEqual({ sql, why: undefined });
    }
  });

  test("subqueries, FROM, other statements and unlisted functions are refused", async () => {
    expect(await refused(`(SELECT 1)`)).toMatch(/subquery/);
    expect(await refused(`1) FROM read_csv('/etc/passwd') --`)).toMatch(/one expression over/);
    expect(await refused(`1); DROP TABLE barttest; SELECT (1`)).toBeDefined();
    expect(await refused(`current_setting('home_directory')`)).toMatch(/current_setting\(\)/);
    expect(await refused(`nextval('s')`)).toMatch(/nextval\(\)/);
    expect(await refused(`sum("TCOE")`)).toMatch(/^sum\(\) combines many rows into one/);
    expect(await refused(`row_number()`)).toMatch(/^row_number\(\) looks across rows/);
    expect(await refused(`lenght("Title")`)).toBe("There’s no function called “lenght”.");
    expect(await refused(`json_group_array("TCOE") OVER ()`)).toMatch(/json_group_array\(\) with OVER/);
    expect(await refused(`lag("TCOE", 1, (SELECT 1)) OVER ()`)).toMatch(/subquery/);
    expect(await refused(`count(*) OVER (PARTITION BY current_setting('home_directory'))`)).toMatch(/current_setting/);
    expect(await refused(`"TCOE" +`)).toMatch(/syntax error/);
  });

  test("a query with refused SQL isn't run", async () => {
    const q = bart.extend("x", sqlExp(`current_setting('home_directory')`, "VARCHAR"));
    await expect(conn.evalQuery(q)).rejects.toThrow(/didn’t run a calculated column’s SQL/);
    await expect(conn.rowCount(q)).rejects.toThrow(/didn’t run/);
  });
});
