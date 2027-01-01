import * as Immutable from "immutable";
import * as _ from "lodash";
import { Path, PathTree } from "aggtree";
import type { AggSpec, ShowAs } from "aggtree";
import { QueryExp, ColumnType } from "reltab"; // eslint-disable-line
import * as reltab from "reltab"; // eslint-disable-line

import { stringify, TextFormatOptions } from "./TextFormatOptions";
import { DateFormatOptions } from "./DateFormatOptions";
import { TimeZoneFormatOptions } from "./TimeZoneFormatOptions";
import { NumFormatOptions } from "./NumFormatOptions";
import { calcFormatter, calcInfo, isLabelColumn, totalsFormula, TotalsFormula } from "./calcColumns";
import type { ViewAgg } from "./components/ui/aggs";

/** A date part's format, from its type's default: plain (2026, not 2,026), as in the mock-up. */
const plainPartFormat = (f: NumFormatOptions): NumFormatOptions => f.set("commas", false) as NumFormatOptions;
import {
  CellFormatter,
  CellLinker,
  ClickHandler,
  ClickHandlerAppContext,
  FormatOptions,
} from "./FormatOptions";

/**
 * Immutable representation of user-configurable view parameters
 *
 */

type AggMap = {
  [cid: string]: ViewAgg;
};

/** Aggregation functions by column kind (the type defaults). */
export type KindAggMap = Partial<Record<reltab.ColumnKind, reltab.AggFn>>;

/**
 * Colours by value, for a column or a type default. Each field set on a
 * column overrides the type default's on its own.
 */
export interface ColorSettings {
  /** Whether the cells are coloured. */
  on?: boolean;
  /** The palette's id (see colorScales.ts). */
  palette?: string;
  /** High values get the palette's light end. */
  reversed?: boolean;
  /** A diverging palette's centre: zero, or the average. */
  center?: "zero" | "mean";
  /** Colour by another column's values. */
  by?: string;
}

/** A calculated column: a SQL expression over the table's columns. */
export interface CalcColumn {
  /** The column's name, which other expressions use. */
  id: string;
  /** The expression, in the data source's SQL. */
  sql: string;
  /** The SQL type of its result, as the data source last described it. */
  type: string;
  /** For dates truncated to a grain (year, quarter, …), the grain. */
  grain?: string;
}

/** How a column pivot's headers look. */
export interface ColPivotOptions {
  /** The value names in a row above the keys, or below them. */
  valuesAt: "top" | "bottom";
  /** A total for each group of keys, in a multi-level column pivot. */
  subtotals: boolean;
  /** A total of each value over all the keys. */
  totals: boolean;
  /** The keys in descending order. */
  newestFirst: boolean;
  /** Names to show for the values, instead of their column names. */
  valueNames: { [cid: string]: string };
  /** The aggregation in the value names ("revenue · Sum"). */
  aggInNames: boolean;
  /** Columns for all the keys (up to CP_MAX), not just the first CP_CAP. */
  allKeys: boolean;
  /** How each value shows in its keys' columns, where it isn't as it is (phase 6). */
  showAs: { [cid: string]: ShowAs };
}

export const defaultColPivotOptions: ColPivotOptions = {
  valuesAt: "top",
  subtotals: true,
  totals: true,
  newestFirst: false,
  valueNames: {},
  aggInNames: true,
  allKeys: false,
  showAs: {},
};

type FormatsMap = Immutable.Map<string, FormatOptions>; // deserialize a formatter by examining its type member:

const deserializeFormatOptions = (
  jsObj: any
): FormatOptions | undefined | null => {
  let ret;

  if (jsObj.type === "TextFormatOptions") {
    ret = new TextFormatOptions(jsObj);
  } else if (jsObj.type === "NumFormatOptions") {
    ret = new NumFormatOptions(jsObj);
  } else if (jsObj.type === "DateFormatOptions") {
    ret = new DateFormatOptions(jsObj);
  } else if (jsObj.type === "TimeZoneFormatOptions") {
    ret = new TimeZoneFormatOptions(jsObj);
  } else {
    console.error("could not deserialize FormatOptions: ", jsObj);
    ret = null;
  }

  return ret;
};

// formatting defaults, keyed by column type:
export interface FormatDefaultsProps {
  [index: string]: FormatOptions; // index is really ColumnKind
  string: TextFormatOptions;
  integer: NumFormatOptions;
  real: NumFormatOptions;
  boolean: NumFormatOptions;
}

const defaultFormatDefaultProps: FormatDefaultsProps = {
  string: new TextFormatOptions(),
  // Automatic, as on the mock-up's boards: whole numbers show as they did
  // with 0 decimal places (Custom, before 2026-11), and Custom starts at 0.
  integer: new NumFormatOptions({
    decimalPlaces: 0,
    formatMethod: "auto",
  }),
  real: new NumFormatOptions({
    formatMethod: "auto",
  }),
  boolean: new NumFormatOptions({
    decimalPlaces: 0,
  }), // for now...
};

/** Tad's own default format for a column kind, if it has one. */
export const builtinDefaultFormat = (kind: string): FormatOptions | undefined =>
  (defaultFormatDefaultProps as any)[kind];

// Saved formats may lack fields (e.g. if saved by an older version of Tad).
// Missing fields get the default format for the column kind, rather than the
// generic NumFormatOptions / TextFormatOptions defaults.
const withKindDefaults = (kindDefault: FormatOptions, saved: any): any => ({
  ...(kindDefault as any).toJS(),
  ...(saved ?? {}),
});

class FormatDefaults extends Immutable.Record(defaultFormatDefaultProps) {
  static deserialize(jsObj: any) {
    const d = defaultFormatDefaultProps;
    const initMap = {
      string: new TextFormatOptions(withKindDefaults(d.string, jsObj?.string)),
      integer: new NumFormatOptions(withKindDefaults(d.integer, jsObj?.integer)),
      real: new NumFormatOptions(withKindDefaults(d.real, jsObj?.real)),
      boolean: new NumFormatOptions(withKindDefaults(d.boolean, jsObj?.boolean)),
    };
    return new FormatDefaults(initMap);
  }
}

/**
 * The .tad file format version in which the saved form of ViewParams last
 * changed. ViewParams saved in earlier versions are migrated when loaded (see
 * migrateSavedViewParams). tad-app's TAD_FILE_FORMAT_VERSION (in
 * src/openParams.ts), which it writes in saved files, must be at least this.
 *
 * 3: "auto" number format for real columns.
 * 4: filters can be nested (a FilterExp's opArgs can include FilterExps),
 *    which earlier versions of Tad can't load.
 * 5: the Direct design (doc/direct-plan.md): the column list's order,
 *    columns hidden by pivoting, calculated columns, column pivots, type
 *    defaults for aggregation and colours, and colours by value. All are new
 *    fields with defaults, so version 4 files need no migration; displayColumns
 *    is still written, so version 4 can open version 5 files (without the new
 *    features).
 */
export const VIEW_PARAMS_FORMAT_VERSION = 5;

// The built-in default format for real (floating point) columns before
// version 3: "toString", or no formatMethod at all in files saved before
// NumFormatOptions had one.
const isOldRealDefault = (f: any): boolean =>
  f != null &&
  (f.formatMethod === undefined || f.formatMethod === "toString") &&
  f.commas !== false &&
  f.decimalPlaces === 2 &&
  !f.exponential;

// Number formats saved before NumFormatOptions had a formatMethod were
// formatted with toLocaleString (i.e. what is now "Custom"):
const migrateNumFormat = (f: any): any =>
  f != null && f.formatMethod === undefined
    ? { ...f, formatMethod: "toLocaleString" }
    : f;

/**
 * Migrate ViewParams (in serialized form) saved in .tad file format version
 * `fileFormatVersion` to the current form.
 */
export function migrateSavedViewParams(js: any, fileFormatVersion: number): any {
  // Versions 4 (nested filters) and 5 (new fields, with defaults) need no
  // migration.
  return fileFormatVersion < 3 ? migrateFormatsToV3(js) : js;
}

/** Number and text formats saved before version 3. */
function migrateFormatsToV3(js: any): any {
  const defaultFormats = { ...(js.defaultFormats ?? {}) };
  // Version 3 changed the default format for real columns to "auto"; files
  // that still have the previous default get the new one:
  if (isOldRealDefault(defaultFormats.real)) {
    defaultFormats.real = { ...defaultFormats.real, formatMethod: "auto" };
  }
  for (const kind of ["integer", "real", "boolean"]) {
    if (defaultFormats[kind] !== undefined) {
      defaultFormats[kind] = migrateNumFormat(defaultFormats[kind]);
    }
  }
  // Older files have text formats under the "text" column kind:
  if (defaultFormats.string === undefined && defaultFormats.text !== undefined) {
    defaultFormats.string = defaultFormats.text;
  }
  delete defaultFormats.text;
  const columnFormats = _.mapValues(js.columnFormats ?? {}, (f: any) =>
    f?.type === "NumFormatOptions" ? migrateNumFormat(f) : f
  );
  return { ...js, defaultFormats, columnFormats };
}

export interface ViewParamsProps {
  showRoot: boolean;
  showColumnHistograms: boolean;
  displayColumns: Array<string>; // array of column ids to display, in order

  vpivots: Array<string>; // array of columns to pivot

  pivotLeafColumn: string | undefined | null;
  sortKey: Array<[string, boolean]>;
  openPaths: PathTree;
  aggMap: AggMap;
  defaultFormats: FormatDefaults;
  columnFormats: FormatsMap;
  showHiddenCols: boolean;
  filterExp: reltab.FilterExp; // toggle element membership in array:

  // Version 5:
  /**
   * Every column, calculated ones included, in the column list's order.
   * Empty until the order is changed: until then the order is displayColumns,
   * then the rest in table order (see orderedColumns).
   */
  columnOrder: Array<string>;
  /** Columns that pivoting hid; they're shown again when unpivoted. */
  pivotHidden: Array<string>;
  calcColumns: Array<CalcColumn>;
  /** The column pivot (the Columns shelf). */
  colPivot: Array<string>;
  /** The columns spread under the column pivot's keys (the Values shelf). */
  values: Array<string>;
  colPivotOptions: ColPivotOptions;
  /** Aggregation by column kind, where it isn't reltab's default. */
  defaultAggs: KindAggMap;
  /** Colours by value, by column kind. */
  defaultColors: Partial<Record<reltab.ColumnKind, ColorSettings>>;
  /** Each column's own colour settings. */
  columnColors: { [cid: string]: ColorSettings };
}

const defaultViewParamsProps: ViewParamsProps = {
  showRoot: false,
  showColumnHistograms: false,
  displayColumns: [],
  vpivots: [],
  pivotLeafColumn: null,
  sortKey: [],
  openPaths: new PathTree(),
  aggMap: {},
  // overrides of agg fns
  defaultFormats: new FormatDefaults(),
  columnFormats: Immutable.Map<string, FormatOptions>(),
  showHiddenCols: false,
  filterExp: new reltab.FilterExp(),
  columnOrder: [],
  pivotHidden: [],
  calcColumns: [],
  colPivot: [],
  values: [],
  colPivotOptions: defaultColPivotOptions,
  defaultAggs: {},
  defaultColors: {},
  columnColors: {},
};

/**
 * A value without a format of its own, as text: a list or struct as JSON
 * (a BLOB, interval or other type as the column type writes it).
 */
const defaultCellFormatter =
  (ct: ColumnType): CellFormatter =>
  (val?: any): string =>
    val != null && typeof val === "object" && (Array.isArray(val) || Object.getPrototypeOf(val) === Object.prototype)
      ? stringify(val) ?? ""
      : ct.stringRender(val);

const defaultClickHandler = (
  appContext: ClickHandlerAppContext,
  row: number,
  column: number,
  val: any
) => {};

export class ViewParams
  extends Immutable.Record(defaultViewParamsProps)
  implements ViewParamsProps
{
  public readonly showRoot!: boolean;
  public readonly showColumnHistograms!: boolean;
  public readonly displayColumns!: Array<string>; // array of column ids to display, in order

  public readonly vpivots!: Array<string>; // array of columns to pivot

  public readonly pivotLeafColumn!: string | undefined | null;
  public readonly sortKey!: Array<[string, boolean]>;
  public readonly openPaths!: PathTree;
  public readonly aggMap!: AggMap;
  public readonly defaultFormats!: FormatDefaults;
  public readonly columnFormats!: FormatsMap;
  public readonly showHiddenCols!: boolean;
  public readonly filterExp!: reltab.FilterExp; // toggle element membership in array:
  public readonly columnOrder!: Array<string>;
  public readonly pivotHidden!: Array<string>;
  public readonly calcColumns!: Array<CalcColumn>;
  public readonly colPivot!: Array<string>;
  public readonly values!: Array<string>;
  public readonly colPivotOptions!: ColPivotOptions;
  public readonly defaultAggs!: KindAggMap;
  public readonly defaultColors!: Partial<Record<reltab.ColumnKind, ColorSettings>>;
  public readonly columnColors!: { [cid: string]: ColorSettings };

  /**
   * `columns` (the table's columns and the calculated ones) in the column
   * list's order: columnOrder, or before it's set, displayColumns. Columns
   * missing from it follow in the order given.
   */
  orderedColumns(columns: Array<string>): Array<string> {
    const order = this.columnOrder.length > 0 ? this.columnOrder : this.displayColumns;
    const known = new Set(columns);
    const placed = new Set<string>();
    const ret: string[] = [];
    for (const c of order) {
      if (known.has(c) && !placed.has(c)) {
        ret.push(c);
        placed.add(c);
      }
    }
    for (const c of columns) {
      if (!placed.has(c)) {
        ret.push(c);
        placed.add(c);
      }
    }
    return ret;
  }

  toggleArrElem(propName: string, cid: string): ViewParams {
    const arr = this.get(propName as keyof ViewParamsProps) as any[];
    const idx = arr.indexOf(cid);
    let nextArr;

    if (idx === -1) {
      // not shown, so add it:
      nextArr = arr.concat([cid]);
    } else {
      // otherwise remove it:
      nextArr = arr.slice();
      nextArr.splice(idx, 1);
    }

    return this.set(propName as keyof ViewParamsProps, nextArr) as ViewParams;
  }

  toggleShown(cid: string): ViewParams {
    return this.toggleArrElem("displayColumns", cid);
  }

  togglePivot(cid: string): ViewParams {
    const oldPivots = this.vpivots;
    return this.toggleArrElem("vpivots", cid).trimOpenPaths(oldPivots);
  }

  setVPivots(newPivots: Array<string>): ViewParams {
    const oldPivots = this.vpivots;
    return (this.set("vpivots", newPivots) as ViewParams).trimOpenPaths(
      oldPivots
    );
  }
  /*
   * after updating vpivots, trim openPaths
   */

  trimOpenPaths(oldPivots: Array<string>): ViewParams {
    const matchDepth = _.findIndex(
      _.zip(this.vpivots, oldPivots),
      ([p1, p2]) => p1 !== p2
    );

    return this.set(
      "openPaths",
      this.openPaths.trimToDepth(matchDepth)
    ) as ViewParams;
  }

  toggleSort(cid: string): ViewParams {
    const arr = this.sortKey;
    const idx = arr.findIndex((entry) => entry[0] === cid);
    let nextArr;

    if (idx === -1) {
      // not shown, so add it:
      nextArr = arr.concat([[cid, true]]);
    } else {
      // otherwise remove it:
      nextArr = arr.slice();
      nextArr.splice(idx, 1);
    }

    return this.set("sortKey", nextArr) as ViewParams;
  }

  setSortDir(cid: string, asc: boolean): ViewParams {
    const arr = this.sortKey;
    const idx = arr.findIndex((entry) => entry[0] === cid);
    let nextArr: [string, boolean][];

    if (idx === -1) {
      console.warn("viewParam.setSortDir: called for non-sort col ", cid);
      return this;
    } else {
      // otherwise remove it:
      nextArr = arr.slice();
      nextArr[idx] = [cid, asc];
    }

    return this.set("sortKey", nextArr!) as ViewParams;
  }

  openPath(path: Path): ViewParams {
    return this.set("openPaths", this.openPaths.open(path)) as ViewParams;
  }

  closePath(path: Path): ViewParams {
    return this.set("openPaths", this.openPaths.close(path)) as ViewParams;
  }

  getAggFn(schema: reltab.Schema, cid: string): ViewAgg {
    const aggFn = this.aggMap[cid];
    // (Of the totals, while the column's formula has them.)
    if (aggFn != null && (aggFn !== "ofTotals" || this.totalsFormula(schema, cid) !== null)) {
      return aggFn;
    }
    // Years, months, ranges and the like are labels: in pivot rows they show
    // their one value, not a sum (as in the mock-up).
    const calc = this.calcColumns.find((c) => c.id === cid);
    if (calc !== undefined && isLabelColumn(calc.sql, this.columnFormats.get(cid) as any)) {
      return "uniq";
    }
    return this.getDefaultAggFn(schema.columnType(cid));
  }

  /** A calculated column's formula over its inputs' totals, if it has one (see aggs.ts's ViewAgg). */
  totalsFormula(schema: reltab.Schema, cid: string): TotalsFormula | null {
    const calc = this.calcColumns.find((c) => c.id === cid);
    return calc !== undefined && schema.columns.includes(cid) ? totalsFormula(calc.sql, schema) : null;
  }

  /** How the tree aggregates a column: its aggregation function, or its formula of the totals. */
  getAggSpec(schema: reltab.Schema, cid: string): AggSpec {
    const agg = this.getAggFn(schema, cid);
    if (agg !== "ofTotals") {
      return agg;
    }
    const f = this.totalsFormula(schema, cid)!;
    return reltab.aggFormula(f.sql, f.inputs, schema.columnType(cid).sqlTypeName);
  }

  /** How a column pivot's value shows in its keys' columns. */
  showAs(cid: string): ShowAs {
    return this.colPivotOptions.showAs?.[cid] ?? "value";
  }

  /** The aggregation function a column of this type gets by default. */
  getDefaultAggFn(ct: reltab.ColumnType): reltab.AggFn {
    const kindAgg = this.defaultAggs[ct.kind];
    return kindAgg != null && reltab.aggFns(ct).includes(kindAgg)
      ? kindAgg
      : reltab.defaultAggFn(ct);
  }

  /** The column follows its type's default aggregation again. */
  clearAggFn(cid: string): ViewParams {
    if (!(cid in this.aggMap)) {
      return this;
    }
    const { [cid]: _removed, ...rest } = this.aggMap;
    return this.set("aggMap", rest) as ViewParams;
  }

  /** The aggregation for a column kind; null for reltab's default. */
  setDefaultAggFn(kind: reltab.ColumnKind, aggFn: reltab.AggFn | null): ViewParams {
    const next: KindAggMap = { ...this.defaultAggs };
    if (aggFn == null) {
      delete next[kind];
    } else {
      next[kind] = aggFn;
    }
    return this.set("defaultAggs", next) as ViewParams;
  }

  setAggFn(cid: string, cidAgg: ViewAgg): ViewParams {
    let nextAggMap: AggMap = {};
    Object.assign(nextAggMap, this.aggMap);
    nextAggMap[cid] = cidAgg;
    return this.set("aggMap", nextAggMap) as ViewParams;
  }

  /**
   * The type whose format a column takes. In a pivot an average is real, but
   * an average of an integer column (one that's integer in `baseSchema`, the
   * table's schema) keeps the integer format, as its column's values do.
   */
  formatKind(schema: reltab.Schema, cid: string, baseSchema?: reltab.Schema): reltab.ColumnKind {
    const kind = schema.columnType(cid).kind;
    if (kind === "real" && baseSchema !== undefined && baseSchema.columnIndex(cid) != null) {
      const own = baseSchema.columnType(cid).kind;
      if (own === "integer") {
        return own;
      }
    }
    return kind;
  }

  getColumnFormat(schema: reltab.Schema, cid: string, baseSchema?: reltab.Schema): FormatOptions {
    let formatOpts: FormatOptions | undefined = this.columnFormats.get(cid);

    if (formatOpts == null) {
      formatOpts = this.defaultFormats.get(
        this.formatKind(schema, cid, baseSchema)
      ) as FormatOptions;
      // A date's part (year(d) …) shows plainly: 2026, not 2,026.
      const calc = this.calcColumns.find((c) => c.id === cid);
      if (calc !== undefined && formatOpts instanceof NumFormatOptions && calcInfo(calc.sql).part !== undefined) {
        formatOpts = plainPartFormat(formatOpts);
      }
    }

    return formatOpts;
  }

  /** (`baseSchema`: the table's, for an average's format; see formatKind.) */
  getColumnFormatter(schema: reltab.Schema, cid: string, baseSchema?: reltab.Schema): CellFormatter {
    const cf = this.getColumnFormat(schema, cid, baseSchema);
    const ct = schema.columnType(cid);
    const calc = this.calcColumns.find((c) => c.id === cid);
    if (calc !== undefined) {
      const own = this.columnFormats.get(cid) as any;
      const special = calcFormatter(calc.sql, own, ct.kind, (v) => ct.stringRender(v));
      if (special !== null) {
        return special;
      }
    }
    if (cf instanceof DateFormatOptions) {
      return cf.formatterFor((v) => ct.stringRender(v));
    }
    const ff: CellFormatter =
      cf != null ? cf.getFormatter(this.formatKind(schema, cid, baseSchema)) : defaultCellFormatter(ct);
    return ff;
  }

  /** Whether a column is a date's year, quarter, month, week or day (date_trunc). */
  isDatePeriod(cid: string): boolean {
    const calc = this.calcColumns.find((c) => c.id === cid);
    return calc !== undefined && calcInfo(calc.sql).grain !== undefined;
  }

  /** Whether a column of moments shows in UTC, not this computer's time zone. */
  showsUTC(cid: string): boolean {
    const f = this.columnFormats.get(cid);
    return f instanceof TimeZoneFormatOptions && f.timeZone === "UTC";
  }

  /** Which of a column's values show as links (text columns with "URLs as links"), or null. */
  getColumnLinker(schema: reltab.Schema, cid: string): CellLinker | null {
    if (schema.columnType(cid).kind !== "string") {
      return null;
    }
    return this.getColumnFormat(schema, cid)?.getLinker?.() ?? null;
  }

  getColumnClassName(schema: reltab.Schema, cid: string, baseSchema?: reltab.Schema): string | null {
    const cf = this.getColumnFormat(schema, cid, baseSchema);
    return cf?.getClassName();
  }

  getClickHandler(schema: reltab.Schema, cid: string): ClickHandler {
    const cf = this.getColumnFormat(schema, cid);
    return cf?.getClickHandler() ?? defaultClickHandler;
  }

  setColumnFormat(cid: string, opts: any): ViewParams {
    const nextFmts = this.columnFormats.set(cid, opts);
    return this.set("columnFormats", nextFmts) as ViewParams;
  }

  /** The column goes back to the default format for its type. */
  clearColumnFormat(cid: string): ViewParams {
    return this.set("columnFormats", this.columnFormats.delete(cid)) as ViewParams;
  }

  /**
   * Deserialize ViewParams saved in .tad file format version
   * `fileFormatVersion` (by default, the current version).
   */
  static deserialize(
    savedJS: any,
    fileFormatVersion: number = VIEW_PARAMS_FORMAT_VERSION
  ): ViewParams {
    const js = migrateSavedViewParams(savedJS, fileFormatVersion);
    const { defaultFormats, openPaths, filterExp, columnFormats, colPivotOptions, ...rest } =
      js;
    const defaultFormatsObj = FormatDefaults.deserialize(defaultFormats);
    const openPathsObj = new PathTree(openPaths._rep);
    let filterExpObj;

    if (filterExp) {
      filterExpObj = reltab.FilterExp.deserialize(filterExp);
    } else {
      filterExpObj = new reltab.FilterExp();
    }

    const deserColumnFormats = _.mapValues(
      columnFormats,
      deserializeFormatOptions
    ); // drop column formats that we couldn't deserialize;
    // prevents us from falling over on older, malformed
    // saved per-column format options.

    const deserColumnFormatsNN = _.pickBy(deserColumnFormats);

    let columnFormatsMap = Immutable.Map(deserColumnFormatsNN);
    const baseVP = new ViewParams(rest);
    const retVP = baseVP
      .set("defaultFormats", defaultFormatsObj)
      .set("openPaths", openPathsObj)
      .set("filterExp", filterExpObj)
      .set("columnFormats", columnFormatsMap as FormatsMap)
      // Options missing from the file (e.g. ones added since) get defaults:
      .set("colPivotOptions", { ...defaultColPivotOptions, ...(colPivotOptions ?? {}) });
    return retVP as ViewParams;
  }
}
