export type CellFormatter = (val?: any) => string | undefined | null;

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
}
