import { ColumnType, CoreColumnTypes, ColumnTypeMap } from "../ColumnType";
import { BaseSQLDialect } from "../BaseSQLDialect";
import { isNode } from "../util/environ";

const intCT = new ColumnType("INTEGER", "integer");
const realCT = new ColumnType("DOUBLE", "real");
const textCT = new ColumnType("VARCHAR", "string");
const boolCT = new ColumnType("BOOL", "boolean");

interface DuckDBStringRenderer {
  toDuckDBString(): string;
}

function isDuckDBStringRenderer(val: any): val is DuckDBStringRenderer {
  return (
    val != null &&
    typeof val === "object" &&
    !!(val as DuckDBStringRenderer).toDuckDBString
  );
}

const createTimestampStringRenderer = (dateOnly = false) => ({
  stringRender: (val: any) => {
    if (val == null) {
      return "";
    }
    if (isDuckDBStringRenderer(val)) {
      return val.toDuckDBString();
    }
    // Past the millisecond, which a Date would drop (#221):
    if (typeof val === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{4,9}Z$/.test(val)) {
      return dateOnly ? val.split("T")[0] : val;
    }
    let retStr: string;
    try {
      retStr = new Date(val).toISOString();
      if (dateOnly) retStr = retStr.split("T")[0];
    } catch (err) {
      if (err instanceof RangeError) {
        console.info(
          "*** DuckDbDialect: Error converting Invalid time value: ",
          val
        );
      } else {
        console.warn(
          "*** DuckDbDialect: Error converting timestamp: ",
          val,
          err
        );
      }
      // Not a lot of great choices here; we'll render as the raw numeric timestamp value
      retStr = String(val);
    }
    return retStr;
  },
});

/** Whether a type's values are moments, which read differently in each time zone. */
export const hasTimeZone = (ct: ColumnType): boolean => /^TIMESTAMP(TZ| WITH TIME ZONE)/i.test(ct.sqlTypeName);

/** A moment in UTC: 2024-07-01T12:00:00.000Z. */
export const utcTimeString = createTimestampStringRenderer().stringRender;

/**
 * A moment in this computer's time zone, with its offset from UTC:
 * 2024-07-01T05:00:00.000-07:00. DuckDB uses that time zone too, for a
 * moment's month or hour, or as text, so they agree.
 */
export const localTimeString = (val: any): string => {
  const utc = utcTimeString(val);
  const m = /^.*T\d\d:\d\d:\d\d(\.\d+)Z$/.exec(utc);
  const t = m === null ? NaN : Date.parse(utc);
  if (m === null || isNaN(t)) {
    return utc;
  }
  const offset = -new Date(t).getTimezoneOffset(); // (minutes)
  const wall = new Date(t + offset * 60_000).toISOString();
  const abs = Math.abs(offset);
  const pad = (n: number) => String(n).padStart(2, "0");
  // (The fraction as it was: a Date stops at the millisecond.)
  return (
    wall.replace(/\.\d+Z$/, m[1]) + (offset < 0 ? "-" : "+") + pad(Math.floor(abs / 60)) + ":" + pad(Math.floor(abs % 60))
  );
};

// see https://duckdb.org/docs/sql/data_types/timestamp
// for timestamp type coverage.
const timestampCT = new ColumnType(
  "TIMESTAMP",
  "timestamp",
  createTimestampStringRenderer()
);

const timestampNSCT = new ColumnType(
  "TIMESTAMP_NS",
  "timestamp",
  createTimestampStringRenderer()
);

const timestampSCT = new ColumnType(
  "TIMESTAMP_S",
  "timestamp",
  createTimestampStringRenderer()
);

const timestampMSCT = new ColumnType(
  "TIMESTAMP_MS",
  "timestamp",
  createTimestampStringRenderer()
);

const datetimeCT = new ColumnType(
  "DATETIME",
  "timestamp",
  createTimestampStringRenderer()
);

const timesWithTimeZoneCT = new ColumnType(
  "TIME WITH TIME ZONE",
  "timestamp",
  createTimestampStringRenderer()
);

const timestampWithTimeZoneCT = new ColumnType(
  "TIMESTAMP WITH TIME ZONE",
  "timestamp",
  { stringRender: localTimeString }
);

const timestampTZCT = new ColumnType(
  "TIMESTAMPTZ",
  "timestamp",
  { stringRender: localTimeString }
);

const dateCT = new ColumnType(
  "DATE",
  "date",
  createTimestampStringRenderer(true)
);

const blobCT = new ColumnType("BLOB", "blob", {
  stringRender: (val: any) => {
    if (val == null) {
      return "";
    }
    if (isDuckDBStringRenderer(val)) {
      return val.toDuckDBString();
    }
    if (isNode() && val instanceof Buffer) {
      return val.toString();
    }
    if (val instanceof Uint8Array) {
      const decoder = new TextDecoder();
      return decoder.decode(val);
    }
    return JSON.stringify(val);
  },
});

export class DuckDBDialectClass extends BaseSQLDialect {
  ppAggQuantile(q: number, subExpStr: string): string {
    return `quantile_cont(${subExpStr}, ${q})`;
  }

  private static instance: DuckDBDialectClass;
  readonly dialectName: string = "duckdb";
  readonly requireSubqueryAlias: boolean = false;
  readonly allowNonConstExtend: boolean = true;
  readonly coreColumnTypes: CoreColumnTypes = {
    integer: intCT,
    real: realCT,
    string: textCT,
    boolean: boolCT,
  };

  readonly columnTypes: ColumnTypeMap = {
    BIGINT: intCT,
    BOOL: boolCT,
    BOOLEAN: boolCT,
    BLOB: blobCT,
    DATE: dateCT,
    DATETIME: datetimeCT,
    DECIMAL: realCT,
    DOUBLE: realCT,
    FLOAT: realCT,
    HUGEINT: intCT,
    INTEGER: intCT,
    REAL: realCT,
    SMALLINT: intCT,
    TINYINT: intCT,
    TEXT: textCT,
    TIME: timestampCT,
    "TIME WITH TIME ZONE": timesWithTimeZoneCT,
    TIMESTAMP: timestampCT,
    TIMESTAMPTZ: timestampTZCT,
    "TIMESTAMP WITH TIME ZONE": timestampWithTimeZoneCT,
    TIMESTAMP_NS: timestampNSCT,
    TIMESTAMP_S: timestampSCT,
    TIMESTAMP_MS: timestampMSCT,
    UBIGINT: intCT,
    UINTEGER: intCT,
    USMALLINT: intCT,
    UTINYINT: intCT,
    VARCHAR: textCT,
  };

  static getInstance(): DuckDBDialectClass {
    if (!DuckDBDialectClass.instance) {
      DuckDBDialectClass.instance = new DuckDBDialectClass();
    }
    return DuckDBDialectClass.instance;
  }
}

export const DuckDBDialect = DuckDBDialectClass.getInstance();
