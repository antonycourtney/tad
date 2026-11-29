import * as Immutable from "immutable";
import { CellFormatter, ClickHandler, FormatOptions } from "./FormatOptions";
import { getNumberLocale } from "./numberLocale";

/**
 * How numbers are formatted:
 * - "auto" (Automatic): up to AUTO_SIGNIFICANT_DIGITS significant digits,
 *   with thousands separators if `commas` is set. Hides floating point noise
 *   (e.g. 0.1 + 0.2 = 0.30000000000000004) without fixing the number of
 *   decimal places, and switches to scientific notation for very large or
 *   very small magnitudes.
 * - "toString" (Full Precision): JavaScript's toString(), i.e. the shortest
 *   representation that round trips.
 * - "toLocaleString" (Custom): `decimalPlaces`, `commas` and `exponential`.
 *
 * With `percent` (phase 6), a value shows as a percentage with
 * `decimalPlaces` (0.125 as 12.5%), whatever the method.
 */
export type FormatMethod = "auto" | "toLocaleString" | "toString";

export interface NumFormatOptionsProps {
  type: string;
  commas: boolean;
  decimalPlaces: number | undefined;
  exponential: boolean;
  formatMethod: FormatMethod;
  /**
   * A calculated column's labels (phase 3): a month, weekday or quarter
   * number as its name, or each value as the range of `rangeStep` it starts
   * (see calcColumns.ts's calcFormatter).
   */
  names: boolean;
  rangeStep: number | null;
  /** As a percentage: the value × 100, with `decimalPlaces`, and "%". */
  percent: boolean;
}

const defaultNumFormatOptionsProps: NumFormatOptionsProps = {
  type: "NumFormatOptions",
  commas: true,
  decimalPlaces: 2,
  exponential: false,
  formatMethod: "auto",
  names: false,
  rangeStep: null,
  percent: false,
};

const AUTO_SIGNIFICANT_DIGITS = 12;
// Use scientific notation for magnitudes outside [MIN, MAX):
const AUTO_EXPONENTIAL_MIN = 1e-6;
const AUTO_EXPONENTIAL_MAX = 1e15;

/** To the nearest whole number, halves away from zero (as Custom rounds). */
const roundWhole = (v: number): number => {
  const r = Math.sign(v) * Math.round(Math.abs(v));
  return r === 0 ? 0 : r; // (not -0, which shows as "-0")
};

const autoFormat = (val: any, useGrouping: boolean): string => {
  if (typeof val === "bigint") {
    // integer values are exact; don't round them
    return val.toLocaleString(getNumberLocale(), { useGrouping });
  }
  if (typeof val !== "number") {
    return val.toString();
  }
  const abs = Math.abs(val);
  if (
    abs !== 0 &&
    (abs < AUTO_EXPONENTIAL_MIN || abs >= AUTO_EXPONENTIAL_MAX)
  ) {
    return val.toLocaleString(getNumberLocale(), {
      notation: "scientific",
      maximumSignificantDigits: AUTO_SIGNIFICANT_DIGITS,
    });
  }
  // Round to AUTO_SIGNIFICANT_DIGITS, but never within the integer part:
  return val.toLocaleString(getNumberLocale(), {
    maximumSignificantDigits: AUTO_SIGNIFICANT_DIGITS,
    maximumFractionDigits: 0,
    roundingPriority: "morePrecision",
    useGrouping,
  });
};

export class NumFormatOptions
  extends Immutable.Record(defaultNumFormatOptionsProps)
  implements NumFormatOptionsProps, FormatOptions
{
  public readonly type!: string;
  public readonly commas!: boolean;
  public readonly decimalPlaces!: number | undefined;
  public readonly exponential!: boolean;
  public readonly names!: boolean;
  public readonly rangeStep!: number | null;
  public readonly percent!: boolean;

  /**
   * `kind` is the column's type. Automatic shows an integer column's values
   * as whole numbers, its averages included, so that the rows of a column
   * line up and the longer number is the bigger one; Custom decimals or %
   * show an average's fraction.
   */
  getFormatter(kind?: string): CellFormatter {
    const whole = kind === "integer" && this.formatMethod === "auto";
    const fmtOpts = {
      minimumFractionDigits: this.decimalPlaces,
      maximumFractionDigits: this.decimalPlaces,
      useGrouping: this.commas,
    };

    const ff = (val?: any): string | undefined | null => {
      if (val == null) {
        return null;
      }

      let ret: string;

      if (this.percent) {
        const n = typeof val === "bigint" ? Number(val) : val;
        ret = typeof n === "number" ? (n * 100).toLocaleString(getNumberLocale(), fmtOpts) + "%" : String(val);
      } else if (this.formatMethod === "auto") {
        ret = autoFormat(whole && typeof val === "number" ? roundWhole(val) : val, this.commas);
      } else if (this.formatMethod === "toString") {
        ret = val.toString();
      } else {
        if (this.exponential) {
          const expFmtOpts: BigIntToLocaleStringOptions = {
            notation: "scientific",
          };
          if (this.decimalPlaces) {
            expFmtOpts.minimumFractionDigits = this.decimalPlaces as any;
            expFmtOpts.maximumFractionDigits = this.decimalPlaces as any;
          }
          ret = val.toLocaleString(getNumberLocale(), expFmtOpts);
        } else {
          ret = val.toLocaleString(getNumberLocale(), fmtOpts);
        }
      }
      return ret;
    };

    return ff;
  }

  getClassName(): string | null {
    return "data-cell-numeric";
  }

  getClickHandler(): ClickHandler | null {
    return null;
  }
}
