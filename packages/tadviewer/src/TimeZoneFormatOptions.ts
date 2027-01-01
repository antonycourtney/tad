/*
 * How a moment (a timestamp with a time zone) shows: in this computer's time
 * zone, or in UTC. Both say which.
 */
import * as Immutable from "immutable";
import { localTimeString, utcTimeString } from "reltab";
import { CellFormatter, ClickHandler, FormatOptions } from "./FormatOptions";

export type TimeZoneChoice = "local" | "UTC";

export interface TimeZoneFormatOptionsProps {
  type: string;
  timeZone: TimeZoneChoice;
}

const defaultProps: TimeZoneFormatOptionsProps = {
  type: "TimeZoneFormatOptions",
  timeZone: "local",
};

export class TimeZoneFormatOptions
  extends Immutable.Record(defaultProps)
  implements TimeZoneFormatOptionsProps, FormatOptions
{
  public readonly type!: string;
  public readonly timeZone!: TimeZoneChoice;

  getFormatter(): CellFormatter {
    const render = this.timeZone === "UTC" ? utcTimeString : localTimeString;
    return (v?: any) => (v == null ? null : render(v));
  }

  getClassName(): string | null {
    return null;
  }

  getClickHandler(): ClickHandler | null {
    return null;
  }
}

/**
 * A moment as DuckDB writes it (2024-07-01 05:00:00.5-07, as a pivot row's
 * key), as an ISO string; null if it isn't one.
 */
export const isoOfDuckDBTime = (s: string): string | null => {
  const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(\.\d+)?([-+]\d\d)(?::?(\d\d))?$/.exec(s);
  if (m === null) {
    return null;
  }
  const t = Date.parse(`${m[1]}T${m[2]}.000${m[4]}:${m[5] ?? "00"}`);
  return isNaN(t) ? null : new Date(t).toISOString().replace(".000Z", (m[3] ?? ".").padEnd(4, "0") + "Z");
};
