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
    expect(await refused(`rank() OVER (ORDER BY "TCOE")`)).toMatch(/window/);
    expect(await refused(`"TCOE" +`)).toMatch(/syntax error/);
  });

  test("a query with refused SQL isn't run", async () => {
    const q = bart.extend("x", sqlExp(`current_setting('home_directory')`, "VARCHAR"));
    await expect(conn.evalQuery(q)).rejects.toThrow(/didn’t run a calculated column’s SQL/);
    await expect(conn.rowCount(q)).rejects.toThrow(/didn’t run/);
  });
});
