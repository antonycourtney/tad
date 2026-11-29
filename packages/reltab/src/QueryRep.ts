/*
 * Could almost use an intersection type of {id,type} & ColumnMetadata, but
 * properties are all optional here
 */

import { ColumnType } from "./ColumnType";
import { AggFn, AggFormula } from "./AggFn";
import { FilterExp } from "./FilterExp";
import { ColumnExtendExp } from "./defs";

// An AggColSpec is either a column name (for default aggregation based on column type
// or a pair of column name and AggFn, or a column worked out from aggregates
// (an AggFormula: phase 6).
export type AggColSpec = string | [AggFn, string] | { id: string; formula: AggFormula };

/** The output column of an AggColSpec. */
export const aggSpecColumn = (spec: AggColSpec): string =>
  typeof spec === "string" ? spec : Array.isArray(spec) ? spec[1] : spec.id;

export type ColumnMapInfo = {
  id?: string;
  displayName?: string;
};

export type ColumnExtendOptions = {
  displayName?: string;
  type?: ColumnType;
};

export interface SqlQueryRep {
  operator: "sql";
  sqlQuery: string;
}

export interface TableQueryRep {
  operator: "table";
  tableName: string;
}
export interface ProjectQueryRep {
  operator: "project";
  cols: string[];
  from: QueryRep;
}
export interface GroupByQueryRep {
  operator: "groupBy";
  cols: string[];
  aggs: AggColSpec[];
  from: QueryRep;
}
export interface FilterQueryRep {
  operator: "filter";
  fexp: FilterExp;
  from: QueryRep;
}
export interface MapColumnsQueryRep {
  operator: "mapColumns";
  cmap: { [colName: string]: ColumnMapInfo };
  from: QueryRep;
}
export interface MapColumnsByIndexQueryRep {
  operator: "mapColumnsByIndex";
  cmap: { [colIndex: number]: ColumnMapInfo };
  from: QueryRep;
}
export interface ConcatQueryRep {
  operator: "concat";
  target: QueryRep;
  from: QueryRep;
}
export interface SortQueryRep {
  operator: "sort";
  keys: [string, boolean][];
  from: QueryRep;
}
export interface ExtendQueryRep {
  operator: "extend";
  colId: string;
  colExp: ColumnExtendExp;
  opts: ColumnExtendOptions;
  from: QueryRep;
}
// Join types:  For now: only left outer
/**
 * "LeftOuterNullSafe" is a left outer join whose columns also match when
 * both are NULL (as a pivot tree's paths must: a NULL pivot key is a group).
 */
export type JoinType = "LeftOuter" | "LeftOuterNullSafe";
export interface JoinQueryRep {
  operator: "join";
  rhs: QueryRep;
  on: string | string[];
  joinType: JoinType;
  lhs: QueryRep;
}

export type QueryRep =
  | SqlQueryRep
  | TableQueryRep
  | ProjectQueryRep
  | GroupByQueryRep
  | FilterQueryRep
  | MapColumnsQueryRep
  | MapColumnsByIndexQueryRep
  | ConcatQueryRep
  | SortQueryRep
  | ExtendQueryRep
  | JoinQueryRep;

// A "leaf dependency" is either a SqlQuery or a table name
export type QueryLeafDep = SqlQueryRep | TableQueryRep;
