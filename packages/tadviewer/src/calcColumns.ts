/*
 * Calculated columns (doc/direct-plan.md, phase 3): SQL expressions over the
 * table's columns, kept in the view (ViewParams.calcColumns).
 *
 * The view's base query is the table's, extended with its calculated columns
 * in order, before the filters, so that filters, pivots and value lists can
 * use them. A column that doesn't check (its SQL is refused, or names a
 * column the table no longer has) is "broken": it's left out of the base
 * query, and so are the columns that use it, and the view still opens.
 *
 * Expressions name columns as SQL does: plainly when the name is a plain
 * word, otherwise in double quotes (quoteId). Renaming a column renames the
 * references to it in the other expressions, token by token.
 */
import * as reltab from "reltab";
import { DateGrain, formatDateAs, GRAIN_FORMATS } from "./DateFormatOptions";
import { col, constVal, DataSourceConnection, QueryExp, Schema, sqlExp } from "reltab";
import type { CalcColumn } from "./ViewParams";
import { getNumberLocale } from "./numberLocale";

/** The id of the formula bar's new column, while it's a preview. */
export const FX_ID = "__fx";

/** DuckDB's reserved words: a column with one of these names is quoted. */
const RESERVED = new Set([
  "ALL", "ANALYSE", "ANALYZE", "AND", "ANY", "ARRAY", "AS", "ASC", "ASYMMETRIC", "BOTH", "CASE", "CAST",
  "CHECK", "COLLATE", "COLUMN", "CONSTRAINT", "CREATE", "DEFAULT", "DEFERRABLE", "DESC", "DESCRIBE",
  "DISTINCT", "DO", "ELSE", "END", "EXCEPT", "FALSE", "FETCH", "FOR", "FOREIGN", "FROM", "GROUP", "HAVING",
  "IN", "INITIALLY", "INTERSECT", "INTO", "LAMBDA", "LATERAL", "LEADING", "LIMIT", "NOT", "NULL", "OFFSET",
  "ON", "ONLY", "OR", "ORDER", "PIVOT", "PIVOT_LONGER", "PIVOT_WIDER", "PLACING", "PRIMARY", "QUALIFY",
  "REFERENCES", "RETURNING", "SELECT", "SHOW", "SOME", "SUMMARIZE", "SYMMETRIC", "TABLE", "THEN", "TO",
  "TRAILING", "TRUE", "UNION", "UNIQUE", "UNPIVOT", "USING", "VARIADIC", "WHEN", "WHERE", "WINDOW", "WITH",
  // (Those that can name a type or a function, but not a column:)
  "ANTI", "ASOF", "AT", "AUTHORIZATION", "BINARY", "BY", "COLLATION", "CONCURRENTLY", "CROSS", "FREEZE",
  "FULL", "GLOB", "ILIKE", "INNER", "IS", "ISNULL", "JOIN", "LEFT", "LIKE", "NATURAL", "NOTNULL", "OUTER",
  "OVERLAPS", "POSITIONAL", "RIGHT", "SEMI", "SIMILAR", "TABLESAMPLE", "UNPACK", "VERBOSE",
]);

/** A column's name as an expression writes it: plain, or in double quotes. */
export const quoteId = (name: string): string =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !RESERVED.has(name.toUpperCase())
    ? name
    : '"' + name.replace(/"/g, '""') + '"';

// --- Tokens ---

export type TokenKind = "id" | "str" | "num" | "op" | "punct" | "comment";

export interface Token {
  t: TokenKind;
  /** The text (for a quoted name, without its quotes). */
  v: string;
  /** Where it is: [s, e) in the expression. */
  s: number;
  e: number;
  /** A name in double quotes. */
  quoted?: boolean;
  /** A text value, quoted name or comment that's missing its end. */
  open?: boolean;
}

/**
 * The expression's tokens, for renaming and the editor. Unterminated quotes
 * and comments run to the end; nothing throws.
 */
export const tokenize = (src: string): Token[] => {
  const toks: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const s = i;
    if (/\s/.test(ch)) {
      i++;
    } else if (ch === "-" && src[i + 1] === "-") {
      const j = src.indexOf("\n", i);
      i = j < 0 ? src.length : j;
      toks.push({ t: "comment", v: src.slice(s, i), s, e: i });
    } else if (ch === "/" && src[i + 1] === "*") {
      const j = src.indexOf("*/", i + 2);
      i = j < 0 ? src.length : j + 2;
      toks.push({ t: "comment", v: src.slice(s, i), s, e: i, open: j < 0 });
    } else if (ch === "'") {
      i++;
      while (i < src.length && !(src[i] === "'" && src[i + 1] !== "'")) {
        i += src[i] === "'" ? 2 : 1;
      }
      const open = i >= src.length;
      i = Math.min(src.length, i + 1);
      toks.push({ t: "str", v: src.slice(s + 1, open ? i : i - 1).replace(/''/g, "'"), s, e: i, open });
    } else if (ch === '"') {
      i++;
      while (i < src.length && !(src[i] === '"' && src[i + 1] !== '"')) {
        i += src[i] === '"' ? 2 : 1;
      }
      const open = i >= src.length;
      i = Math.min(src.length, i + 1);
      toks.push({ t: "id", v: src.slice(s + 1, open ? i : i - 1).replace(/""/g, '"'), s, e: i, quoted: true, open });
    } else if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      while (i < src.length && /[0-9._eE]/.test(src[i])) {
        i++;
      }
      toks.push({ t: "num", v: src.slice(s, i), s, e: i });
    } else if (/[A-Za-z_]/.test(ch)) {
      while (i < src.length && /[A-Za-z0-9_$]/.test(src[i])) {
        i++;
      }
      toks.push({ t: "id", v: src.slice(s, i), s, e: i });
    } else if ("(),[]{}".includes(ch)) {
      i++;
      toks.push({ t: "punct", v: ch, s, e: i });
    } else {
      while (i < src.length && /[-+*/%<>=!|&^~@:.]/.test(src[i]) && !(src[i] === "-" && src[i + 1] === "-")) {
        i++;
      }
      if (i === s) {
        i++;
      }
      toks.push({ t: "op", v: src.slice(s, i), s, e: i });
    }
  }
  return toks;
};

/** Whether token k is a function's name (a plain word before "("), not a column. */
const isCall = (toks: Token[], k: number) =>
  !toks[k].quoted && toks[k + 1]?.t === "punct" && toks[k + 1].v === "(";

/** The columns an expression names (as they're written, unquoted), of `names`. */
export const referencedColumns = (sql: string, names: readonly string[]): string[] => {
  const toks = tokenize(sql);
  const found = new Set<string>();
  toks.forEach((tk, k) => {
    if (tk.t !== "id" || isCall(toks, k)) {
      return;
    }
    const n = names.find((c) => (tk.quoted ? c === tk.v : c.toLowerCase() === tk.v.toLowerCase()));
    if (n !== undefined) {
      found.add(n);
    }
  });
  return names.filter((n) => found.has(n));
};

/** The expression with its references to column `from` naming `to` instead. */
export const renameRefs = (sql: string, from: string, to: string): string => {
  const toks = tokenize(sql);
  let out = sql;
  for (let k = toks.length - 1; k >= 0; k--) {
    const tk = toks[k];
    if (tk.t !== "id" || isCall(toks, k)) {
      continue;
    }
    const same = tk.quoted ? tk.v === from : tk.v.toLowerCase() === from.toLowerCase();
    if (same) {
      out = out.slice(0, tk.s) + quoteId(to) + out.slice(tk.e);
    }
  }
  return out;
};

// --- Of the totals (phase 6) ---

/**
 * A calculated column's formula worked out from its inputs' totals ("Of the
 * totals"): Margin = Profit / Sales as sum(Profit) / sum(Sales).
 */
export interface TotalsFormula {
  /** The SQL, with reltab's slot for each input's total. */
  sql: string;
  /** Each input: summed. */
  inputs: [reltab.AggFn, string][];
  /** As the menus show it: "sum(Profit) / sum(Sales)". */
  display: string;
}

/**
 * The formula of `sql` over its inputs' totals, or null if it has none: it
 * names no column, names one that isn't a number (only numbers are summed),
 * or is a window (which already looks across rows).
 */
export const totalsFormula = (sql: string, schema: Schema): TotalsFormula | null => {
  if (reltab.sqlHasWindow(sql)) {
    return null;
  }
  const toks = tokenize(sql);
  const inputs: string[] = [];
  const refs: { k: number; i: number }[] = [];
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    if (tk.t !== "id" || isCall(toks, k)) {
      continue;
    }
    const c = schema.columns.find((n) => (tk.quoted ? n === tk.v : n.toLowerCase() === tk.v.toLowerCase()));
    if (c === undefined) {
      continue;
    }
    const kind = schema.columnType(c).kind;
    if (kind !== "integer" && kind !== "real") {
      return null;
    }
    if (!inputs.includes(c)) {
      inputs.push(c);
    }
    refs.push({ k, i: inputs.indexOf(c) });
  }
  if (inputs.length === 0) {
    return null;
  }
  let out = sql;
  let display = sql;
  for (const { k, i } of [...refs].reverse()) {
    const tk = toks[k];
    out = out.slice(0, tk.s) + reltab.aggSlot(i) + out.slice(tk.e);
    display = display.slice(0, tk.s) + `sum(${sql.slice(tk.s, tk.e)})` + display.slice(tk.e);
  }
  return { sql: out, inputs: inputs.map((c): [reltab.AggFn, string] => ["sum", c]), display: display.trim() };
};

/** `name`, or name_2, name_3 … if a column (of `taken`) has it, ignoring case. */
export const uniqueName = (name: string, taken: readonly string[]): string => {
  const has = (x: string) => taken.some((c) => c.toLowerCase() === x.toLowerCase());
  if (!has(name)) {
    return name;
  }
  for (let i = 2; ; i++) {
    if (!has(`${name}_${i}`)) {
      return `${name}_${i}`;
    }
  }
};

/** The calculated columns that use `id`, directly or through others, in order. */
export const dependents = (calcs: readonly CalcColumn[], id: string): string[] => {
  const out = new Set<string>([id]);
  for (const c of calcs) {
    if (c.id !== id && referencedColumns(c.sql, Array.from(out)).length > 0) {
      out.add(c.id);
    }
  }
  out.delete(id);
  return Array.from(out);
};

// --- The base query ---

/** The table's query with the working calculated columns (not the broken ones). */
export const calcBaseQuery = (
  tableQuery: QueryExp,
  calcs: readonly CalcColumn[],
  broken: { readonly [id: string]: string }
): QueryExp =>
  calcs.reduce((q, c) => (c.id in broken ? q : q.extend(c.id, sqlExp(c.sql, c.type))), tableQuery);

/** The table's schema (with the row count) with the working calculated columns after it. */
export const calcBaseSchema = (
  tableSchema: Schema,
  calcs: readonly CalcColumn[],
  broken: { readonly [id: string]: string }
): Schema => {
  const ok = calcs.filter((c) => !(c.id in broken) && !tableSchema.columns.includes(c.id));
  if (ok.length === 0) {
    return tableSchema;
  }
  const dialect = tableSchema.dialect;
  const meta = { ...tableSchema.columnMetadata };
  for (const c of ok) {
    reltab.ensureDialectColumnType(dialect, c.type);
    meta[c.id] = { displayName: c.id, columnType: c.type };
  }
  return new Schema(dialect, tableSchema.columns.concat(ok.map((c) => c.id)), meta);
};

/**
 * Check each calculated column against the table and the columns before it,
 * as a view opens: each gets the type the data source gives it now
 * (decision 4), or is broken, with the reason. A column that uses a broken
 * one is broken too.
 */
export const checkCalcColumns = async (
  dbc: DataSourceConnection,
  tableQuery: QueryExp,
  calcs: readonly CalcColumn[],
  explain: (error: string, sql: string, calcsBefore: string[]) => string = (e) => e
): Promise<{ calcs: CalcColumn[]; broken: { [id: string]: string } }> => {
  const broken: { [id: string]: string } = {};
  const out: CalcColumn[] = [];
  for (const c of calcs) {
    const uses = referencedColumns(
      c.sql,
      Object.keys(broken)
    );
    if (uses.length > 0) {
      broken[c.id] = `It uses ${uses.join(", ")}, which doesn’t work`;
      out.push(c);
      continue;
    }
    const base = calcBaseQuery(tableQuery, out, broken);
    const d = await dbc.describeExpr(base, c.sql);
    if (d.error !== undefined) {
      broken[c.id] = explain(d.error, c.sql, out.filter((x) => !(x.id in broken)).map((x) => x.id));
      out.push(c);
    } else {
      out.push(d.sqlType === c.type ? c : { ...c, type: d.sqlType });
    }
  }
  return { calcs: out, broken };
};

/**
 * The calculated columns in an order each can be calculated in: after the
 * ones it uses, otherwise as they were. (A column that uses one after it, as
 * an edit can make, moves after it.) Columns in a cycle stay where they are.
 */
export const orderCalcs = (calcs: readonly CalcColumn[]): CalcColumn[] => {
  const ids = calcs.map((c) => c.id);
  const uses = new Map(calcs.map((c) => [c.id, referencedColumns(c.sql, ids).filter((r) => r !== c.id)]));
  const placed = new Set<string>();
  const out: CalcColumn[] = [];
  let rest = calcs.slice();
  while (rest.length > 0) {
    const k = rest.findIndex((c) => uses.get(c.id)!.every((r) => placed.has(r)));
    if (k < 0) {
      return out.concat(rest);
    }
    placed.add(rest[k].id);
    out.push(rest[k]);
    rest = rest.slice(0, k).concat(rest.slice(k + 1));
  }
  return out;
};

/**
 * A name for a column from a partial template, once its expression is
 * finished: revenue / quantity gives revenue_per_quantity (as in the mock-up).
 */
export const autoNameFor = (expr: string): string | null => {
  let m = /^\s*([A-Za-z_]\w*)\s*([-+*/])\s*([A-Za-z_]\w*)\s*$/.exec(expr);
  if (m) {
    return m[1] + "_" + ({ "+": "plus", "-": "minus", "*": "times", "/": "per" } as Record<string, string>)[m[2]] + "_" + m[3];
  }
  m = /^\s*([A-Za-z_]\w*)\s*\|\|\s*'[^']*'\s*\|\|\s*([A-Za-z_]\w*)\s*$/.exec(expr);
  if (m) {
    return m[1] + "_" + m[2];
  }
  m = /^\s*contains\(\s*([A-Za-z_]\w*)\s*,\s*'([^']+)'\s*\)\s*$/i.exec(expr);
  if (m) {
    const w = m[2].toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return w ? m[1] + "_has_" + w : null;
  }
  return null;
};

// --- What a column holds ---

/** The date parts whose numbers show plainly (2026, not 2,026). */
const PLAIN_PARTS = ["year", "quarter", "month", "day", "week", "isodow", "hour"] as const;
export type DatePart = (typeof PLAIN_PARTS)[number];
export type { DateGrain };
const GRAINS: DateGrain[] = ["year", "quarter", "month", "week", "day"];

export interface CalcInfo {
  /** A date's part, as a number: year(d), month(d) … */
  part?: DatePart;
  /** A date rounded down: date_trunc('month', d) … */
  grain?: DateGrain;
  /** Ranges of a number: floor(x / 500) * 500. */
  range?: number;
}

/** What an expression's values are, if it's one of the mock-up's labels. */
export const calcInfo = (sql: string): CalcInfo => {
  const toks = tokenize(sql).filter((t) => t.t !== "comment");
  const callOf = (name: string) =>
    toks.length >= 3 &&
    toks[0].t === "id" &&
    !toks[0].quoted &&
    toks[0].v.toLowerCase() === name &&
    toks[1].v === "(" &&
    toks[toks.length - 1].v === ")";
  // (A moment's part in UTC, year(timezone('UTC', d)), is one too: see templatesFor.)
  const arg = toks.slice(2, -1);
  const inZone =
    arg.length === 6 && arg[0].v.toLowerCase() === "timezone" && arg[2].t === "str" && arg[4].t === "id" && arg[5].v === ")";
  for (const p of PLAIN_PARTS) {
    if (callOf(p) && (inZone || !arg.some((t) => t.v === "(" || t.v === ","))) {
      return { part: p };
    }
  }
  if (callOf("date_trunc") && toks[2].t === "str" && toks[3]?.v === ",") {
    const g = toks[2].v.toLowerCase() as DateGrain;
    if (GRAINS.includes(g)) {
      return { grain: g };
    }
  }
  const r = /^\s*floor\s*\((.+)\/\s*(\d+(?:\.\d+)?)\s*\)\s*\*\s*(\d+(?:\.\d+)?)\s*$/i.exec(sql);
  if (r !== null && Number(r[2]) === Number(r[3]) && Number(r[2]) > 0) {
    return { range: Number(r[2]) };
  }
  return {};
};

// --- Templates (as in the mock-up's templatesFor) ---

export interface CalcTemplate {
  label: string;
  /** The new column's name (unique among the columns). */
  name: string;
  sql: string;
  /** Opens unfinished, for the other column or the text, named as it's written. */
  partial?: boolean;
  /** Where the caret goes (for an unfinished one), from the start. */
  caret?: number;
  /** A display format to start with: names for a part, or a range's step. */
  format?: { names?: boolean; rangeStep?: number };
  /** An example value, when the template says it (High or low's cut). */
  example?: string;
}

export type TemplateItem =
  | { kind: "template"; t: CalcTemplate }
  | { kind: "ops"; ops: { sym: string; op: string; title: string }[] }
  | { kind: "sep" };

/** The range of a number column's values, for its templates' steps and cut. */
export interface NumberStats {
  lo: number;
  hi: number;
  mid: number;
}

/** A step for ranges of about `raw`: 1, 2 or 5 times a power of ten. */
export const niceStep = (raw: number): number => {
  if (!(raw > 0)) {
    return 1;
  }
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
};

const isIdName = (c: string) => /(^|_)id$/i.test(c);

/**
 * The ready-made ways to make a column from column `c` of `kind`, as the
 * mock-up has them: a date's parts and periods; arithmetic with another
 * column, ranges, and high or low for numbers; parts of text; and so on.
 * `taken` are the names in use; `stats`, a number column's range, if known.
 * `urls`: whether the text column holds URLs. `rowColumns`, the table's own
 * columns, for counting a row's repeats (phase 6), whichever column it's from.
 * `utc`: a column of moments that shows in UTC, whose months and hours do too.
 */
export const templatesFor = (
  c: string,
  kind: reltab.ColumnKind,
  taken: readonly string[],
  stats: NumberStats | null,
  urls: boolean,
  rowColumns: readonly string[] = [],
  utc: boolean = false
): TemplateItem[] => {
  const q = utc ? `timezone('UTC', ${quoteId(c)})` : quoteId(c);
  const base = /_date$/.test(c) ? c.replace(/_date$/, "") : c;
  const list: TemplateItem[] = [];
  const add = (label: string, suffix: string, sql: string, more: Partial<CalcTemplate> = {}) =>
    list.push({ kind: "template", t: { label, name: uniqueName(base + "_" + suffix, taken), sql, ...more } });
  const sep = () => list.push({ kind: "sep" });
  if (kind === "date" || kind === "timestamp") {
    add("Year", "year", `year(${q})`);
    add("Quarter", "quarter", `date_trunc('quarter', ${q})`);
    add("Month", "month", `date_trunc('month', ${q})`);
    add("Week (from Monday)", "week", `date_trunc('week', ${q})`);
    sep();
    add("Quarter of the year", "quarter_of_year", `quarter(${q})`, { format: { names: true } });
    add("Month of the year", "month_of_year", `month(${q})`, { format: { names: true } });
    add("Day of the week", "weekday", `isodow(${q})`, { format: { names: true } });
    if (kind === "timestamp") {
      // (Beyond the mock-up, whose dates have no times: journey 5's hour of pickup.)
      add("Hour of the day", "hour", `hour(${q})`);
    }
    sep();
    add("Days since", "age_days", kind === "date" ? `today() - ${q}` : `today() - CAST(${q} AS DATE)`);
  } else if ((kind === "integer" || kind === "real") && !isIdName(c)) {
    list.push({
      kind: "ops",
      ops: [
        { sym: "+", op: "+", title: "Plus another column" },
        { sym: "−", op: "-", title: "Minus another column" },
        { sym: "×", op: "*", title: "Times another column" },
        { sym: "÷", op: "/", title: "Divided by another column" },
      ],
    });
    if (stats !== null) {
      const step = niceStep((stats.hi - stats.lo) / 8);
      const cut = Math.max(step, Math.round(stats.mid / step) * step);
      const n = (x: number) => x.toLocaleString(getNumberLocale());
      add(`Ranges of ${n(step)}`, "range", `floor(${q} / ${step}) * ${step}`, { format: { rangeStep: step } });
      add("High or low", "level", `CASE WHEN ${q} >= ${cut} THEN 'High' ELSE 'Low' END`, { example: `over ${n(cut)}` });
    }
  } else if (kind === "string") {
    if (urls) {
      add("Domain", "domain", `split_part(${q}, '/', 3)`);
    } else {
      add("First word", "first_word", `split_part(${q}, ' ', 1)`);
      add("Joined with another column…", "joined", `${q} || ' ' || `, { partial: true });
    }
    const ce = `contains(${q}, '')`;
    add("Contains…", "has", ce, { partial: true, caret: ce.length - 2 });
  } else if (kind === "boolean") {
    add("As 1 or 0", "n", `CASE WHEN ${q} THEN 1 ELSE 0 END`);
  }
  if (rowColumns.length > 0) {
    if (list.length > 0) {
      sep();
    }
    list.push({ kind: "template", t: repeatsTemplate(rowColumns, taken) });
  }
  return list;
};

/**
 * "Times this row appears" (phase 6, proposal 4): how many rows of the table
 * have the same values in every column, as a window. Filtering it to more
 * than 1 shows the repeated rows; pivoting by it counts them.
 */
export const repeatsTemplate = (rowColumns: readonly string[], taken: readonly string[]): CalcTemplate => ({
  label: "Times this row appears",
  name: uniqueName("copies", taken),
  sql: `count(*) OVER (PARTITION BY ${rowColumns.map(quoteId).join(", ")})`,
  example: "1 if it's unique",
});

// --- Queries for the formula bar and the templates ---

const num = (v: any): number | null =>
  typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : v == null ? null : Number(v);

/** A number column's range and middle (its average), for its templates. */
export const numberStats = async (
  dbc: DataSourceConnection,
  base: QueryExp,
  c: string
): Promise<NumberStats | null> => {
  const q = base
    .extend("_lo", col(c))
    .extend("_tad_hi", col(c))
    .extend("_mid", col(c))
    .groupBy([], [["min", "_lo"], ["max", "_tad_hi"], ["avg", "_mid"]]);
  const r = (await dbc.evalQuery(q)).rowData[0];
  const [lo, hi, mid] = [num(r?.["_lo"]), num(r?.["_tad_hi"]), num(r?.["_mid"])];
  return lo === null || hi === null || mid === null ? null : { lo, hi, mid };
};

/** Whether a text column's values are URLs (going by a few of them). */
export const holdsUrls = async (dbc: DataSourceConnection, base: QueryExp, c: string): Promise<boolean> => {
  const q = base.filter(reltab.and().isNotNull(col(c))).project([c]);
  const rows = (await dbc.evalQuery(q, 0, 20)).rowData;
  return rows.length > 0 && rows.some((r) => /^https?:\/\//.test(String(r[c])));
};

/**
 * Each template's value for the row with column `c`'s middle value, for the
 * menu's examples (as in the mock-up), by template SQL. Templates that don't
 * check are left out.
 */
export const templateExamples = async (
  dbc: DataSourceConnection,
  base: QueryExp,
  c: string,
  sqls: string[]
): Promise<{ values: { [sql: string]: any }; schema: Schema | null }> => {
  const withVal = base.filter(reltab.and().isNotNull(col(c)));
  const n = await dbc.rowCount(withVal);
  if (n === 0 || sqls.length === 0) {
    return { values: {}, schema: null };
  }
  const described = await Promise.all(sqls.map((sql) => dbc.describeExpr(base, sql)));
  const ok = sqls.filter((_, i) => described[i].error === undefined);
  const types = described.filter((d) => d.error === undefined).map((d) => d.sqlType!);
  let q = withVal.sort([[c, true]]);
  ok.forEach((sql, i) => (q = q.extend(`_tad_t${i}`, sqlExp(sql, types[i]))));
  q = q.project(ok.map((_, i) => `_tad_t${i}`));
  const res = await dbc.evalQuery(q, Math.floor(n / 2), 1);
  const row = res.rowData[0] ?? {};
  return { values: Object.fromEntries(ok.map((sql, i) => [sql, row[`_tad_t${i}`]])), schema: res.schema };
};

/** What a draft column holds, for the formula bar's status line. */
export type ExprSummary =
  | { kind: "empty"; nNull: number }
  | { kind: "bool"; nTrue: number; nFalse: number; nNull: number }
  | { kind: "text"; nDistinct: number; samples: any[]; nNull: number }
  | { kind: "range"; lo: any; hi: any; nNull: number };

/** Summarize expression `sql` (of type `type`) over `base`'s rows. */
export const summarizeExpr = async (
  dbc: DataSourceConnection,
  base: QueryExp,
  sql: string,
  type: string,
  kind: reltab.ColumnKind
): Promise<ExprSummary> => {
  const q = base.extend("_tad_v", sqlExp(sql, type));
  if (kind === "boolean") {
    const rows = (await dbc.evalQuery(q.extend("_tad_n", constVal(1)).groupBy(["_tad_v"], [["sum", "_tad_n"]]))).rowData;
    const count = (v: boolean | null) =>
      rows.filter((r) => (v === null ? r["_tad_v"] == null : r["_tad_v"] === v)).reduce((s, r) => s + (num(r["_tad_n"]) ?? 0), 0);
    const [nTrue, nFalse, nNull] = [count(true), count(false), count(null)];
    return nTrue + nFalse === 0 ? { kind: "empty", nNull } : { kind: "bool", nTrue, nFalse, nNull };
  }
  const counts = q
    .extend("_tad_n", col("_tad_v"))
    .extend("_tad_d", col("_tad_v"))
    .extend("_tad_hi", col("_tad_v"))
    .extend("_tad_rows", constVal(1));
  const aggs: reltab.AggColSpec[] =
    kind === "string"
      ? [["count", "_tad_n"], ["countDistinct", "_tad_d"], ["sum", "_tad_rows"]]
      : [["count", "_tad_n"], ["min", "_tad_v"], ["max", "_tad_hi"], ["sum", "_tad_rows"]];
  const r = (await dbc.evalQuery(counts.groupBy([], aggs))).rowData[0] ?? {};
  const nVal = num(r["_tad_n"]) ?? 0;
  const nNull = (num(r["_tad_rows"]) ?? 0) - nVal;
  if (nVal === 0) {
    return { kind: "empty", nNull };
  }
  if (kind === "string") {
    const samples = (
      await dbc.evalQuery(q.filter(reltab.and().isNotNull(col("_tad_v"))).distinct("_tad_v").sort([["_tad_v", true]]), 0, 3)
    ).rowData.map((x) => x["_tad_v"]);
    return { kind: "text", nDistinct: num(r["_tad_d"]) ?? 0, samples, nNull };
  }
  return { kind: "range", lo: r["_tad_v"], hi: r["_tad_hi"], nNull };
};

/** The status line's words for a summary; `show` formats a value as the column does. */
export const summaryText = (s: ExprSummary, show: (v: any) => string): string => {
  let txt: string;
  switch (s.kind) {
    case "empty":
      txt = "every value is NULL";
      break;
    case "bool":
      txt = `${s.nTrue} true, ${s.nFalse} false`;
      break;
    case "text":
      txt = `${s.nDistinct} ${s.nDistinct === 1 ? "value" : "values"}, like ${s.samples.map(show).join(", ")}`;
      break;
    case "range":
      txt = `from ${show(s.lo)} to ${show(s.hi)}`;
      break;
  }
  return s.kind !== "empty" && s.nNull > 0 ? `${txt}; ${s.nNull} NULL` : txt;
};

// --- Labels: how a calculated column's values show ---

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A part's number as its name (as in the mock-up), or null if it has none. */
export const partName = (part: DatePart | undefined, v: number): string | null => {
  if (part === "month" && v >= 1 && v <= 12) {
    return MONTHS[v - 1];
  }
  if (part === "isodow" && v >= 1 && v <= 7) {
    return WEEKDAYS[v - 1];
  }
  if (part === "quarter" && v >= 1 && v <= 4) {
    return "Q" + v;
  }
  return null;
};

/** Whether a part's numbers have names (month, weekday, quarter). */
export const hasPartNames = (part: DatePart | undefined) => part === "month" || part === "isodow" || part === "quarter";

const RANGE_NUM = (x: number) => x.toLocaleString(getNumberLocale(), { maximumFractionDigits: 6 });

/** A range's start shown as the range: 500–1,000 (or 5–9 for whole numbers). */
export const rangeLabel = (v: number, step: number, whole: boolean): string =>
  RANGE_NUM(v) + "–" + RANGE_NUM(whole ? v + step - 1 : v + step);

/** A date (as text, 2026-03-01…) in its grain's default format: 2026-03, 2026-Q1, 2026. */
export const grainLabel = (s: string, grain: DateGrain): string => formatDateAs(s, GRAIN_FORMATS[grain][0]);

/** Whether a calculated column's values are labels (in pivot rows, their one value, not a sum). */
export const isLabelColumn = (sql: string, own: { names?: boolean; rangeStep?: number | null } | undefined): boolean => {
  const info = calcInfo(sql);
  return info.part !== undefined || info.grain !== undefined || info.range !== undefined || !!own?.rangeStep;
};

/**
 * How a calculated column's values show, when it's one of the mock-up's
 * labels, or null for the usual formatter: a date part's number plainly
 * (2026) or as a name (Mar), a range (500–1,000), a period by its grain
 * (2026-Q1). `own` is the column's own format; `render`, the type's
 * rendering (for dates).
 */
export const calcFormatter = (
  sql: string,
  own: { names?: boolean; rangeStep?: number | null } | undefined,
  kind: reltab.ColumnKind,
  render: (v: any) => string
): ((v: any) => string | null) | null => {
  const info = calcInfo(sql);
  const n = (v: any) => (typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : Number(v));
  if (own?.rangeStep && (kind === "integer" || kind === "real")) {
    const step = own.rangeStep;
    return (v) => (v == null ? null : rangeLabel(n(v), step, kind === "integer"));
  }
  if (info.part !== undefined && (own === undefined || own.names)) {
    const names = !!own?.names && hasPartNames(info.part);
    return (v) => (v == null ? null : (names ? partName(info.part, n(v)) : null) ?? String(v));
  }
  if (info.grain !== undefined && own === undefined && (kind === "date" || kind === "timestamp")) {
    const g = info.grain;
    return (v) => (v == null ? null : grainLabel(render(v), g));
  }
  return null;
};
