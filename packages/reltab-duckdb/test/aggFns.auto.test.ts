import * as reltab from "reltab";
import { DbDataSource } from "reltab";
import "../src/reltab-duckdb";

test("median and percentiles (#297)", async () => {
  const dsConn = (await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" })) as DbDataSource;
  const base = reltab.sqlQuery("SELECT range AS x, range % 2 AS odd FROM range(1, 101)");
  const byOdd = await dsConn.evalQuery(base.groupBy(["odd"], [["median", "x"]]).sort([["odd", true]]));
  expect(byOdd.rowData[0]["x"]).toBe(51); // the median of 2, 4, ..., 100
  const p99 = await dsConn.evalQuery(base.groupBy([], [["p99", "x"]]));
  expect(p99.rowData[0]["x"]).toBeCloseTo(99.01);
  const all = await dsConn.evalQuery(base.groupBy([], [["p75", "x"]]));
  expect(all.rowData[0]["x"]).toBeCloseTo(75.25);
  expect(all.schema.columnType("x").kind).toBe("real");
  const med = await dsConn.evalQuery(base.groupBy([], [["median", "x"]]));
  expect(med.rowData[0]["x"]).toBeCloseTo(50.5);
  expect(reltab.aggQuantile("p95")).toBe(0.95);
});
