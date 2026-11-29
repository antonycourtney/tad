/**
 * A value as the grid and the rest of the UI show it: plain text, never
 * markup (the grid sets it as text).
 */
export type CellFormatter = (val?: any) => string | undefined | null;

/** The web address a cell's value links to, or null if it's not a link. */
export type CellLinker = (val: any) => string | null;

export interface ClickHandlerAppContext {
  openURL: (url: string) => void;
}

export type ClickHandler = (
  appContext: ClickHandlerAppContext,
  row: number,
  column: number,
  val: any
) => void;

export interface FormatOptions {
  /** `kind` is the type of the column the values are from (when known). */
  getFormatter(kind?: string): CellFormatter;
  getClickHandler(): ClickHandler | null;
  getClassName(): string | null;
  /** Which values are links (text columns), if any can be. */
  getLinker?(): CellLinker | null;
}
