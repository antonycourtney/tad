/*
 * Interrupting the queries for work that's no longer wanted (a view's
 * earlier settings): queries tagged with it fail, others run on, and the
 * interrupted connections aren't used again.
 */
import * as reltab from "reltab";
import { DbDataSource } from "reltab";
import * as reltabDuckDB from "../src/reltab-duckdb";
import "../src/reltab-duckdb"; // (registers the provider)

const SLOW = "SELECT count(*) AS n FROM range(1000000000000)";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("interrupt stops a tag's running queries, and only those", async () => {
  const dsConn = (await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" })) as DbDataSource;
  const driver = dsConn.db as reltabDuckDB.DuckDBDriver;

  const stale = driver.runSqlQuery(SLOW, "view1");
  stale.catch(() => {});
  const wanted = driver.runSqlQuery("SELECT 42 AS n", "view2");
  await pause(200);

  const start = Date.now();
  await dsConn.interrupt("view1");
  await expect(stale).rejects.toThrow(/interrupt/i);
  expect(Date.now() - start).toBeLessThan(4000);
  expect(Number((await wanted)[0].n)).toBe(42);

  // An unknown tag is nothing to interrupt; the next queries work:
  await dsConn.interrupt("view0");
  for (let i = 0; i < 3; i++) {
    expect(Number((await driver.runSqlQuery(`SELECT ${i} AS n`, "view2"))[0].n)).toBe(i);
  }
});

test("a tag goes with evalQuery and rowCount", async () => {
  const dsConn = (await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" })) as DbDataSource;
  const q = reltab.sqlQuery(SLOW);
  const stale = dsConn.rowCount(q, { tag: "t" });
  stale.catch(() => {});
  await pause(200);
  await dsConn.interrupt("t");
  await expect(stale).rejects.toThrow(/interrupt/i);
});
