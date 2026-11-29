/**
 * Quoting for the SQL that reltab-duckdb writes itself.
 */
import { DuckDBConnection } from "@duckdb/node-api";

/** A double-quoted SQL identifier: `all` becomes `"all"`. */
export const quoteIdent = (s: string): string => '"' + s.replace(/"/g, '""') + '"';

/** A single-quoted SQL string literal: `it's` becomes `'it''s'`. */
export const sqlString = (s: string): string => "'" + s.replace(/'/g, "''") + "'";

let keywords: Set<string> | null = null;

/**
 * DuckDB's keywords that can't be a bare table name (all but the
 * "unreserved" ones: `all`, `order`, `left`, `join`...), lower case.
 */
export async function nonUnreservedKeywords(conn: DuckDBConnection): Promise<Set<string>> {
  if (keywords === null) {
    const reader = await conn.runAndReadAll(
      `SELECT keyword_name FROM duckdb_keywords() WHERE keyword_category <> 'unreserved'`
    );
    keywords = new Set(reader.getRowObjectsJS().map((r) => String(r["keyword_name"]).toLowerCase()));
  }
  return keywords;
}
