/*
 * Column pivots (doc/direct-plan.md, query layer §2): a column for each key
 * of the column pivot, for each value column. Each is a conditional value,
 * `CASE WHEN cp = k THEN v END`, added to the base query before the usual
 * row pivot. aggtree aggregates it with v's aggregation, so it's correct at
 * every level and in the totals row (aggregates ignore the NULLs), and a
 * leaf row shows its value only under its own key.
 *
 * The columns come in the mock-up's order: for each key, then (with more
 * than one pivot column) a subtotal after each group of the outer keys, then
 * the total. With the values above, each value's columns are together; with
 * them below, each key's values are.
 */
import * as reltab from "reltab";
import type { AggSpec, AggSpecMap } from "./aggtree";
import {
  hasTimeZone,
  utcTimeString,
  aggAsFormula,
  aggFormula,
  aggResultKind,
  and,
  combineAggFormulas,
  cast,
  caseWhen,
  col,
  ColumnType,
  constVal,
  DataSourceConnection,
  ensureDialectColumnType,
  FilterExp,
  QueryExp,
  Scalar,
  Schema,
  ValExp,
} from "reltab";

/** A key: one value for each column of the column pivot (dates as text: 2026-03-01). */
export type PivotKey = Scalar[];

export type SpreadKind = "key" | "sub" | "tot";

/** A column of the spread. */
export interface SpreadColumn {
  /** The column's id in the query (the value's own id for a total). */
  id: string;
  /** The value column it spreads. */
  value: string;
  kind: SpreadKind;
  /** The key (for a subtotal, the outer keys it's the total of; for the total, []). */
  key: PivotKey;
  /** Its id in saved sort keys: revenue@["2026-01-01"], or revenue@Σ["East"]; for a total, the value's id. */
  sortId: string;
}

export interface SpreadOptions {
  /** A subtotal after each group of the outer keys (with more than one pivot column). */
  subtotals: boolean;
  /** A total column for each value. */
  totals: boolean;
  /** Each key's values together, rather than each value's keys. With one value, it makes no difference. */
  valuesBelow: boolean;
}

/** The key tuples of a column pivot, in order, and whether there are more. */
export interface PivotKeys {
  keys: PivotKey[];
  /** How many keys there are in all (more than keys.length when they were capped). */
  total: number;
}

/** A spread column's id in saved sort keys (see SpreadColumn.sortId). */
export const spreadSortId = (value: string, kind: SpreadKind, key: PivotKey): string =>
  kind === "tot" ? value : `${value}@${kind === "sub" ? "Σ" : ""}${JSON.stringify(key)}`;

/** The value column of a sort id, if it's a spread column's (see spreadSortId). */
export const sortIdValue = (sortId: string): string | null => {
  const i = sortId.indexOf("@");
  return i > 0 && /^@Σ?\[/.test(sortId.slice(i)) ? sortId.slice(0, i) : null;
};

/** A key's value as text, the way the keys query gives it (dates as text). */
const keyScalar = (v: any, ct: ColumnType): Scalar => {
  if (v == null) {
    return null;
  }
  if (hasTimeZone(ct)) {
    return utcTimeString(v); // (the same key in every time zone, as it's saved in sort keys)
  }
  if (v instanceof Date || ct.kind === "date" || ct.kind === "timestamp") {
    return ct.stringRender(v);
  }
  if (typeof v === "bigint") {
    // (DuckDB's BIGINTs, as in year(d): a number, if it fits.)
    return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  }
  return v;
};

/** A literal for a key's value, typed for dates and times. */
const keyLiteral = (v: Scalar, ct: ColumnType): ValExp =>
  (ct.kind === "date" || ct.kind === "timestamp" || ct.kind === "time") && typeof v === "string"
    ? cast(constVal(v), ct)
    : constVal(v);

/** The rows whose first key.length pivot columns have the key's values. */
export const keyCondition = (colPivot: string[], key: PivotKey, schema: Schema): FilterExp => {
  let cond = and();
  key.forEach((v, i) => {
    const c = colPivot[i];
    cond = v === null ? cond.isNull(col(c)) : cond.eq(col(c), keyLiteral(v, schema.columnType(c)));
  });
  return cond;
};

/** A query for the key tuples, A–Z (or newest first), with NULLs last. */
export const keysQuery = (base: QueryExp, colPivot: string[], newestFirst: boolean): QueryExp =>
  base.groupBy(colPivot, []).sort(colPivot.map((c) => [c, !newestFirst]));

const compareKeyVals = (x: Scalar, y: Scalar, dir: number): number => {
  if (x === y) {
    return 0;
  }
  if (x === null) {
    return 1;
  }
  if (y === null) {
    return -1;
  }
  return (x < y ? -1 : x > y ? 1 : 0) * dir;
};

/** The keys in order: each column A–Z (or newest first), NULLs last. */
export const sortKeys = (keys: PivotKey[], newestFirst: boolean): PivotKey[] => {
  const dir = newestFirst ? -1 : 1;
  return keys.slice().sort((a, b) => {
    for (let i = 0; i < a.length; i++) {
      const c = compareKeyVals(a[i], b[i], dir);
      if (c !== 0) {
        return c;
      }
    }
    return 0;
  });
};

/**
 * The column pivot's keys under `base` (filtered as the view is), up to
 * `cap` of them, and how many there are.
 */
export const getPivotKeys = async (
  rt: DataSourceConnection,
  base: QueryExp,
  schema: Schema,
  colPivot: string[],
  newestFirst: boolean,
  cap: number
): Promise<PivotKeys> => {
  const q = keysQuery(base, colPivot, newestFirst);
  const res = await rt.evalQuery(q, 0, cap + 1);
  let keys = res.rowData.map((r) => colPivot.map((c) => keyScalar(r[c], schema.columnType(c))));
  let total = keys.length;
  if (keys.length > cap) {
    total = await rt.rowCount(q);
    // (Where the database sorts NULLs first, the cap may have kept one; it goes last.)
    keys = keys.slice(0, cap);
  }
  return { keys: sortKeys(keys, newestFirst), total };
};

const keyString = (k: PivotKey) => JSON.stringify(k);

/**
 * The spread's columns, in order (see the top of this file). `keys` are in
 * order, as getPivotKeys gives them.
 */
export const spreadColumns = (
  values: string[],
  colPivot: string[],
  keys: PivotKey[],
  opts: SpreadOptions
): SpreadColumn[] => {
  const nDims = colPivot.length;
  // The keys, with the subtotals after each group of outer keys, and the total:
  const leaves: { kind: SpreadKind; key: PivotKey }[] = [];
  const group = (ks: PivotKey[], depth: number) => {
    if (depth === nDims - 1) {
      ks.forEach((k) => leaves.push({ kind: "key", key: k }));
      return;
    }
    let i = 0;
    while (i < ks.length) {
      const k = keyString([ks[i][depth]]);
      let j = i;
      while (j < ks.length && keyString([ks[j][depth]]) === k) {
        j++;
      }
      group(ks.slice(i, j), depth + 1);
      if (opts.subtotals) {
        leaves.push({ kind: "sub", key: ks[i].slice(0, depth + 1) });
      }
      i = j;
    }
  };
  if (nDims > 0 && keys.length > 0) {
    group(keys, 0);
  }
  if (opts.totals) {
    leaves.push({ kind: "tot", key: [] });
  }
  const ids = new Map<string, number>();
  values.forEach((v, i) => ids.set(v, i));
  const make = (v: string, L: { kind: SpreadKind; key: PivotKey }, j: number): SpreadColumn => ({
    id: L.kind === "tot" ? v : `_tad_cp${ids.get(v)}_${j}`,
    value: v,
    kind: L.kind,
    key: L.key,
    sortId: spreadSortId(v, L.kind, L.key),
  });
  const out: SpreadColumn[] = [];
  if (opts.valuesBelow && values.length > 1) {
    leaves.forEach((L, j) => values.forEach((v) => out.push(make(v, L, j))));
  } else {
    values.forEach((v) => leaves.forEach((L, j) => out.push(make(v, L, j))));
  }
  return out;
};

/** The column for a spread column's i-th formula input (see spreadQuery). */
export const spreadInputId = (scId: string, i: number): string => `${scId}_in${i}`;

/** How a column pivot's value is shown in its keys' columns (phase 6): as it is, or its change from the previous key. */
export type ShowAs = "value" | "change" | "pctChange";

/** How the spread's values are aggregated and shown (see spreadQuery and spreadAggMap). */
export interface SpreadAggOptions {
  /** Each value's (or a column that colours one's) aggregation, a formula's included. */
  aggMap?: AggSpecMap;
  /** How each value is shown; as it is, if it's not here. */
  showAs?: { [value: string]: ShowAs };
  /** The keys are in descending order (the previous key is the column to the right). */
  newestFirst?: boolean;
}

const showsChange = (o: SpreadAggOptions, sc: SpreadColumn): ShowAs | null => {
  const how = o.showAs?.[sc.value];
  return how != null && how !== "value" && sc.kind !== "tot" ? how : null;
};

/** The columns a key's or subtotal's column is aggregated from: a formula's inputs, or the value itself for a change. */
const spreadInputs = (o: SpreadAggOptions, sc: SpreadColumn): string[] => {
  const spec = o.aggMap?.[sc.value];
  if (sc.kind === "tot") {
    return [];
  }
  if (spec != null && typeof spec !== "string") {
    return spec.inputs.map(([, c]) => c);
  }
  return showsChange(o, sc) !== null ? [sc.value] : [];
};

/**
 * The base query with the spread's columns added (the totals are the values
 * themselves). Where a key's column is aggregated by a formula (a value's
 * own, or its change from the previous key), each of the formula's inputs
 * gets a column for the key too (spreadInputId), so that the key's column is
 * the formula of its own inputs' aggregates. A change has no value in a
 * single row (a leaf row), so there its column is NULL.
 */
export const spreadQuery = (
  base: QueryExp,
  schema: Schema,
  colPivot: string[],
  columns: SpreadColumn[],
  o: SpreadAggOptions = {}
): QueryExp => {
  let q = base;
  for (const sc of columns) {
    if (sc.kind !== "tot") {
      const cond = keyCondition(colPivot, sc.key, schema);
      spreadInputs(o, sc).forEach((input, i) => {
        q = q.extend(spreadInputId(sc.id, i), caseWhen(cond, col(input)), { displayName: spreadInputId(sc.id, i) });
      });
      const how = showsChange(o, sc);
      const exp =
        how === null
          ? caseWhen(cond, col(sc.value))
          : cast(constVal(null), ensureDialectColumnType(schema.dialect, changeType(o, sc.value, how, schema)));
      q = q.extend(sc.id, exp, { displayName: sc.id });
    }
  }
  return q;
};

/**
 * Each spread column's aggregation: its value's, from the key's own inputs
 * (see spreadQuery). With `showAs` a change, a key's or a subtotal's column
 * is its aggregate less the previous key's (as a fraction of the previous
 * one's size, for "pctChange"); the first key's is blank, and the total
 * stays a total. The previous key is the one before in the keys' order, so
 * with the newest first it's the column to the right.
 */
export const spreadAggMap = (
  aggMap: AggSpecMap,
  columns: SpreadColumn[],
  opts: Omit<SpreadAggOptions, "aggMap"> & { schema?: Schema } = {}
): AggSpecMap => {
  const o: SpreadAggOptions = { ...opts, aggMap };
  const out: AggSpecMap = { ...aggMap };
  // A key's column, aggregated from its own inputs:
  const own = (sc: SpreadColumn, sqlType: string): AggSpec | undefined => {
    const spec = aggMap[sc.value];
    if (sc.kind === "tot") {
      return spec;
    }
    if (spec != null && typeof spec !== "string") {
      return aggFormula(spec.sql, spec.inputs.map(([fn], i) => [fn, spreadInputId(sc.id, i)]), spec.sqlType);
    }
    return showsChange(o, sc) !== null ? aggAsFormula(spec ?? "sum", spreadInputId(sc.id, 0), sqlType) : spec;
  };
  for (const sc of columns) {
    const how = showsChange(o, sc);
    if (how === null) {
      const spec = own(sc, "");
      if (spec !== undefined) {
        out[sc.id] = spec;
      }
      continue;
    }
    const sqlType = changeType(o, sc.value, how, opts.schema);
    // The previous column of the same value and kind (a subtotal's, at its level):
    const same = columns.filter((c) => c.value === sc.value && c.kind === sc.kind && c.key.length === sc.key.length);
    const at = same.indexOf(sc);
    const prev = opts.newestFirst ? same[at + 1] : same[at - 1];
    if (prev === undefined) {
      out[sc.id] = aggFormula("NULL", [], sqlType);
      continue;
    }
    const x = own(sc, sqlType) as reltab.AggFormula;
    const y = own(prev, sqlType) as reltab.AggFormula;
    out[sc.id] = combineAggFormulas(
      x,
      y,
      how === "change" ? (a, b) => `${a} - ${b}` : (a, b) => `(${a} - ${b}) * 1.0 / nullif(abs(${b}), 0)`,
      sqlType
    );
  }
  return out;
};

/** The SQL type of a value's change (an integer's is an integer; a % change, a real). */
const changeType = (o: SpreadAggOptions, value: string, how: ShowAs, schema?: Schema): string => {
  const spec = o.aggMap?.[value];
  if (how === "pctChange") {
    return "DOUBLE";
  }
  if (spec != null && typeof spec !== "string") {
    return spec.sqlType;
  }
  const kind = (spec != null ? aggResultKind(spec) : null) ?? schema?.columnType(value).kind;
  return kind === "integer" ? "BIGINT" : "DOUBLE";
};
