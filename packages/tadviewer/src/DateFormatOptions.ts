/*
 * How a date column's values show (doc/direct-plan.md, phase 3): in a format
 * that suits its grain, as on the mock-up. A day as 2026-03-14, Mar 14, 2026,
 * 14 Mar 2026 or Sat 14 Mar; a month as 2026-03, Mar 2026, March 2026 or
 * Mar; a quarter as 2026-Q1, Q1 2026, Q1 '26, 1Q26 or Q1; a year as 2026.
 * The values stay dates, so they sort in order.
 */
import * as Immutable from "immutable";
import { CellFormatter, ClickHandler, FormatOptions } from "./FormatOptions";

/** The formats, as strftime patterns (%q is the quarter). */
export const DATE_FORMATS = {
  iso: "%Y-%m-%d",
  mdy: "%b %-d, %Y",
  dmy: "%-d %b %Y",
  wdm: "%a %-d %b",
  ym: "%Y-%m",
  my: "%b %Y",
  mfull: "%B %Y",
  mon: "%b",
  yq: "%Y-Q%q",
  qy: "Q%q %Y",
  qyy: "Q%q '%y",
  nqyy: "%qQ%y",
  q: "Q%q",
  y: "%Y",
} as const;

export type DateFormatId = keyof typeof DATE_FORMATS;

export type DateGrain = "year" | "quarter" | "month" | "week" | "day";

/** The formats that suit each grain; the first is the grain's default. */
export const GRAIN_FORMATS: Record<DateGrain, DateFormatId[]> = {
  day: ["iso", "mdy", "dmy", "wdm"],
  week: ["iso", "mdy", "dmy", "wdm"],
  month: ["ym", "my", "mfull", "mon"],
  quarter: ["yq", "qy", "qyy", "nqyy", "q"],
  year: ["y", "iso"],
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A date, as Tad shows it (2026-03-14, perhaps with a time after it), in
 * format `id`. Text that doesn't start with a date is left as it is.
 */
export const formatDateAs = (s: string, id: DateFormatId): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m === null) {
    return s;
  }
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const fields: Record<string, string> = {
    Y: m[1],
    y: m[1].slice(2),
    m: m[2],
    d: m[3],
    "-d": String(d),
    b: MONTHS[mo - 1].slice(0, 3),
    B: MONTHS[mo - 1],
    a: WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()],
    q: String(Math.floor((mo - 1) / 3) + 1),
  };
  return DATE_FORMATS[id].replace(/%(-?[a-zA-Z])/g, (_, f) => fields[f] ?? "");
};

/** A Date as Tad's text for it (2026-03-14), by its UTC fields (as DuckDB gives dates). */
const isoOf = (v: any): string =>
  v instanceof Date ? `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}` : String(v);

export interface DateFormatOptionsProps {
  type: string;
  dateFormat: DateFormatId;
}

const defaultDateFormatOptionsProps: DateFormatOptionsProps = {
  type: "DateFormatOptions",
  dateFormat: "iso",
};

export class DateFormatOptions
  extends Immutable.Record(defaultDateFormatOptionsProps)
  implements DateFormatOptionsProps, FormatOptions
{
  public readonly type!: string;
  public readonly dateFormat!: DateFormatId;

  /** The formatter for values as they come (see ViewParams.getColumnFormatter for the column type's). */
  getFormatter(): CellFormatter {
    const id = this.dateFormat;
    return (v?: any) => (v == null ? null : formatDateAs(isoOf(v), id));
  }

  /** The formatter, given the column type's rendering of a value as text. */
  formatterFor(render: (v: any) => string): CellFormatter {
    const id = this.dateFormat;
    return (v?: any) => (v == null ? null : formatDateAs(render(v), id));
  }

  getClassName(): string | null {
    return null;
  }

  getClickHandler(): ClickHandler | null {
    return null;
  }
}
