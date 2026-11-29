import * as Immutable from "immutable";
import {
  CellFormatter,
  CellLinker,
  ClickHandler,
  ClickHandlerAppContext,
  FormatOptions,
} from "./FormatOptions";

export interface TextFormatOptionsProps {
  type: string;
  urlsAsHyperlinks: boolean;
}

const defaultTextFormatOptionsProps: TextFormatOptionsProps = {
  type: "TextFormatOptions",
  urlsAsHyperlinks: true,
};

/**
 * The web address a value is, or null: an http or https URL, written with
 * its scheme and without spaces. (Only these are shown as links and opened.)
 */
export const webLink = (val: unknown): string | null => {
  if (typeof val !== "string" || !/^https?:\/\/\S+$/i.test(val)) {
    return null;
  }
  try {
    const u = new URL(val);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "" ? u.href : null;
  } catch {
    return null;
  }
};

/** A value as text: lists and structs as JSON. */
export function stringify(value: any): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  switch (typeof value) {
    case "string":
      return value;
    case "object":
      return JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
    default:
      return String(value);
  }
}

export class TextFormatOptions
  extends Immutable.Record(defaultTextFormatOptionsProps)
  implements TextFormatOptionsProps, FormatOptions
{
  public readonly type!: string;
  public readonly urlsAsHyperlinks!: boolean;

  /** The text of a value, as written. (The grid shows links as links: see getLinker.) */
  getFormatter(): CellFormatter {
    return (val?: any) => stringify(val);
  }

  getLinker(): CellLinker | null {
    return this.urlsAsHyperlinks ? webLink : null;
  }

  getClassName(): string | null {
    return null;
  }

  getClickHandler(): ClickHandler {
    const ch = (
      appContext: ClickHandlerAppContext,
      row: number,
      column: number,
      val: any
    ) => {
      const link = this.urlsAsHyperlinks ? webLink(val) : null;
      if (link !== null) {
        appContext.openURL(link);
      }
    };
    return ch;
  }
}
