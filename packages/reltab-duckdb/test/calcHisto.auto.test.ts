/*
 * Queries over calculated columns (SQL extends) that a later step narrows:
 * the column histograms (profit = gross - budget, on the movie data), and a
 * calculated column that uses another, without that one.
 */
import * as reltab from "reltab";
import { DbDataSource, getColumnHistogramMap, sqlExp } from "reltab";
import * as reltabDuckDB from "../src/reltab-duckdb";
import "../src/reltab-duckdb"; // (registers the provider)

const MOVIES = "../tad-app/csv/movie_metadata.csv";

const open = async () => {
  const dbc = (await reltab.getConnection({ providerName: "duckdb", resourceId: ":memory:" })) as DbDataSource;
  const driver = dbc.db as reltabDuckDB.DuckDBDriver;
  const table = await reltabDuckDB.nativeCSVImport(driver.db, MOVIES);
  const tq = reltab.tableQuery(table);
  const type = (await dbc.getSchema(tq)).columnType("gross").sqlTypeName;
  return { dbc, driver, table, tq, type };
};

test("histograms of a table with a calculated column", async () => {
  const { dbc, driver, table, tq, type } = await open();
  const base = tq.extend("profit", sqlExp("gross - budget", type));
  const schema = await dbc.getSchema(base);
  const statsMap = await dbc.getColumnStatsMap(base);
  const histoMap = await getColumnHistogramMap(dbc, base, schema, statsMap);
  const counted = histoMap.profit.binData.reduce((a, n) => a + n, 0);
  const [{ n }] = await driver.runSqlQuery(
    `SELECT count(*) AS n FROM ${table} WHERE gross IS NOT NULL AND budget IS NOT NULL`
  );
  expect(counted).toBe(Number(n));
  expect(histoMap.gross).toBeDefined();
});

test("a calculated column that uses another, without that one", async () => {
  const { dbc, tq, type } = await open();
  const q = tq
    .extend("profit", sqlExp("gross - budget", type))
    .extend("profit2", sqlExp("profit * 2", type))
    .project(["movie_title", "profit2"]);
  const res = await dbc.evalQuery(q.filter(reltab.and().isNotNull(reltab.col("profit2"))), 0, 1);
  expect(Object.keys(res.rowData[0]).sort()).toEqual(["movie_title", "profit2"]);
});
