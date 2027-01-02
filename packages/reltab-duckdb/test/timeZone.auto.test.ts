/*
 * A moment (TIMESTAMP WITH TIME ZONE) reads the same in Tad as in DuckDB,
 * which takes its month, or its text, in this computer's time zone.
 */
import { DuckDBInstance } from "@duckdb/node-api";
import { localTimeString, utcTimeString } from "reltab";

const TIMES = [
  "2024-07-01T02:00:00.000Z",
  "2024-01-15T12:30:00.500Z",
  "2024-03-10T09:59:59.000Z", // around California's change to summer time
  "2024-03-10T10:00:00.000Z",
  "2024-11-03T09:30:00.000Z",
  "1970-01-01T00:00:00.000Z",
];

test("a moment in this computer's time zone is the same as DuckDB's", async () => {
  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  // (as the app has them: both follow the computer)
  await conn.run(`SET TimeZone = '${Intl.DateTimeFormat().resolvedOptions().timeZone}'`);
  for (const t of TIMES) {
    const r = await conn.runAndReadAll(
      `SELECT strftime(t, '%Y-%m-%dT%H:%M:%S.%g') AS wall, strftime(date_trunc('month', t), '%Y-%m') AS month
       FROM (SELECT '${t}'::TIMESTAMPTZ AS t)`
    );
    const { wall, month } = r.getRowObjectsJS()[0] as any;
    const s = localTimeString(new Date(t));
    expect(s.slice(0, -6)).toBe(wall);
    expect(s.slice(0, 7)).toBe(month);
    expect(new Date(s).getTime()).toBe(Date.parse(t));
  }
  conn.closeSync();
  db.closeSync();
});

test("digits past the millisecond are kept; what isn't a time is as it was", () => {
  const precise = "2024-07-01T12:00:00.123456Z";
  expect(localTimeString(precise)).toMatch(/:00\.123456[-+]\d\d:\d\d$/);
  expect(utcTimeString(precise)).toBe(precise);
  expect(localTimeString(null)).toBe("");
});
