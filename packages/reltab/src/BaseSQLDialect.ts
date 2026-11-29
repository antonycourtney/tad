import { SQLDialect } from "./dialect";
import { QueryRep } from "./QueryRep";
import { SQLQueryAST } from "./SQLQuery";
import { pagedQueryToSql } from "./toSql";
import { ColumnType, CoreColumnTypes, ColumnTypeMap } from "./ColumnType";
import { LeafSchemaMap } from "./TableRep";

function escapeQuotes(s: string): string {
  return s.replace(/"/g, '""');
}

export abstract class BaseSQLDialect implements SQLDialect {
  abstract readonly dialectName: string;
  readonly requireSubqueryAlias: boolean = false;
  readonly allowNonConstExtend: boolean = false;
  readonly nullSafeEq: string = "IS NOT DISTINCT FROM";

  quoteCol(cid: string): string {
    return '"' + escapeQuotes(cid) + '"';
  }

  ppAggNull(aggStr: string, subExpStr: string, expType: ColumnType): string {
    return "null";
  }

  // (Standard SQL's ordered-set aggregate.)
  ppAggQuantile(q: number, subExpStr: string): string {
    return `percentile_cont(${q}) WITHIN GROUP (ORDER BY ${subExpStr})`;
  }

  queryToSql(
    tableMap: LeafSchemaMap,
    query: QueryRep,
    offset?: number,
    limit?: number
  ): SQLQueryAST {
    return pagedQueryToSql(this, tableMap, query, offset, limit);
  }

  abstract readonly coreColumnTypes: CoreColumnTypes;
  abstract columnTypes: ColumnTypeMap;
}
