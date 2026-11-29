/*
 * The safety check for calculated columns' SQL (doc/direct-plan.md, phase 3).
 * A view can come from someone else, and its calculated columns' SQL runs
 * when it's opened. So each expression must be one scalar expression over
 * the table's columns, using only allowed functions: no subqueries, no FROM,
 * nothing that reads files, the environment or the catalog. Windows (`count(*)
 * OVER (PARTITION BY …)`) are allowed, with the functions in WINDOW_FUNCTIONS. The data source parses `SELECT (sql)` (on DuckDB, with
 * json_serialize_sql) and this reads the parse.
 */
import { QueryRep } from "./QueryRep";
import { fillAggSlots } from "./AggFn";

/** The SQL text a data source parses to check `sql` (see checkParsedExpr). */
export const exprCheckSql = (sql: string): string => `SELECT (${sql})`;

/** The refusal of a function that isn't allowed. */
export const refusedFunctionMessage = (name: string) => `Tad doesn’t allow ${name}() in a calculated column`;

/** The function a refusal names (see refusedFunctionMessage), if it names one. */
export const refusedFunction = (message: string): string | null =>
  /^Tad doesn’t allow (.+)\(\) in a calculated column$/.exec(message)?.[1] ?? null;

/**
 * The functions a calculated column may use with OVER: the usual aggregates,
 * and the ranking and offset functions (phase 6: counting a row's repeats).
 */
export const WINDOW_FUNCTIONS: ReadonlySet<string> = new Set([
  "count", "count_star", "sum", "avg", "mean", "min", "max", "median", "mode", "first", "last",
  "any_value", "arg_min", "arg_max", "bool_and", "bool_or", "stddev", "stddev_pop", "stddev_samp",
  "var_pop", "var_samp", "variance", "quantile_cont", "quantile_disc", "product", "string_agg",
  "row_number", "rank", "dense_rank", "percent_rank", "cume_dist", "ntile", "lag", "lead",
  "first_value", "last_value", "nth_value",
]);

const qualified = (n: any) => (n.catalog ?? "") !== "" || ((n.schema ?? "") !== "" && n.schema !== "main");

const checkNode = (n: any, allowed: ReadonlySet<string>): string | null => {
  if (Array.isArray(n)) {
    for (const x of n) {
      const why = checkNode(x, allowed);
      if (why) {
        return why;
      }
    }
    return null;
  }
  if (n == null || typeof n !== "object") {
    return null;
  }
  switch (n.class) {
    case "SUBQUERY":
      return "A calculated column can’t have a subquery";
    case "WINDOW": {
      // Then its arguments, partitions, orders and frame are checked as usual.
      const name = String(n.function_name ?? "");
      if (qualified(n) || !WINDOW_FUNCTIONS.has(name.toLowerCase())) {
        return `Tad doesn’t allow ${name}() with OVER in a calculated column`;
      }
      break;
    }
    case "STAR":
      return "A calculated column is one value: it can’t use *";
    case "PARAMETER":
      return "A calculated column can’t have parameters";
    case "FUNCTION": {
      const name = String(n.function_name ?? "");
      if (!n.is_operator && (qualified(n) || !allowed.has(name.toLowerCase()))) {
        return refusedFunctionMessage(name);
      }
      break;
    }
    default:
      break;
  }
  for (const v of Object.values(n)) {
    const why = checkNode(v, allowed);
    if (why) {
      return why;
    }
  }
  return null;
};

/**
 * Whether the parse of `SELECT (sql)` (DuckDB's json_serialize_sql, as JSON
 * text) is one expression that uses only `allowed` functions: null if it is,
 * otherwise why not.
 */
export const checkParsedExpr = (parsed: string, allowed: ReadonlySet<string>): string | null => {
  let ast: any;
  try {
    ast = JSON.parse(parsed);
  } catch (e) {
    return "Tad couldn’t read the expression";
  }
  if (ast.error) {
    return ast.error_message ?? "This isn’t an expression";
  }
  const statements = ast.statements ?? [];
  if (statements.length !== 1) {
    return "A calculated column is one expression";
  }
  const node = statements[0].node;
  const plain =
    node?.type === "SELECT_NODE" &&
    node.select_list?.length === 1 &&
    node.from_table?.type === "EMPTY" &&
    node.where_clause == null &&
    (node.group_expressions?.length ?? 0) === 0 &&
    node.having == null &&
    node.qualify == null &&
    node.sample == null &&
    (node.modifiers?.length ?? 0) === 0 &&
    (node.cte_map?.map?.length ?? 0) === 0;
  if (!plain) {
    return "A calculated column is one expression over the table’s columns";
  }
  return checkNode(node.select_list[0], allowed);
};

/** The SQL of every calculated column (SqlExp) in a query. */
/** Whether SQL is only numbers, NULLs, + - * /, parentheses, nullif() and abs(). */
export const isPlainArithmetic = (sql: string): boolean =>
  /^[\s()+\-*\/,0-9.]*$/.test(sql.replace(/\b(nullif|abs|null)\b/gi, " "));

export const querySqlExps = (rep: QueryRep): string[] => {
  const acc: string[] = [];
  const walk = (n: any) => {
    if (n == null || typeof n !== "object") {
      return;
    }
    if (n.expType === "SqlExp") {
      acc.push(n.sql);
      return;
    }
    if (n.expType === "AggFormula") {
      // (Its aggregates are Tad's own, from the inputs: the rest is checked,
      // unless it's plain arithmetic, as a column pivot's changes are, which
      // any data source can run.)
      const sql = fillAggSlots(String(n.sql), () => "NULL");
      if (!isPlainArithmetic(sql)) {
        acc.push(sql);
      }
      return;
    }
    for (const v of Array.isArray(n) ? n : Object.values(n)) {
      walk(v);
    }
  };
  walk(rep);
  return acc;
};
