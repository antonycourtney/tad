/*
 * The grid's props (DomDataGrid), and the types they use.
 */
import type * as React from "react";
import type * as reltab from "reltab";
import type { ColumnColoring } from "../colorScales";
import type { StackedHeader } from "../colPivots";
import type { CellFormatter, CellLinker } from "../FormatOptions";
import type { DataRow, PagedDataView } from "../PagedDataView";
import type { Cell } from "./SelectionChangeData";
import type { SimpleClipboard } from "./SimpleClipboard";

export type OpenURLFn = (url: string) => void;

/** A panel shown in place of a header menu, such as "format". */
export type HeaderPanel = string;

export interface DataGridProps {
  dataView: PagedDataView | null | undefined;
  showColumnHistograms?: boolean;
  histoMap?: reltab.ColumnHistogramMap;
  getColumnFormatter: (schema: reltab.Schema, cid: string) => CellFormatter;
  /** Which of a column's values are links (see FormatOptions.getLinker). */
  getColumnLinker?: (schema: reltab.Schema, cid: string) => CellLinker | null;
  getColumnCssClassName: (schema: reltab.Schema, cid: string) => string | null;
  pivotColumnDisplayName?: string;
  isPivoted?: boolean;
  showHiddenColumns: boolean;
  displayColumns: string[];
  showLoadingModal: boolean;
  clipboard: SimpleClipboard;
  onViewportChanged?: (top: number, bottom: number) => void;
  onHistogramBrushRange?: (
    colId: string,
    range: [number, number] | null
  ) => void;
  onHistogramBrushFilter?: (
    colId: string,
    range: [number, number] | null
  ) => void;
  sortKey?: [string, boolean][];
  onSetSortKey?: (sortKey: [string, boolean][]) => void;
  /** The columns the view filters on (their headers are marked). */
  filteredColumns?: string[];
  /** The column holding each pivot row's count of rows, shown in the pivot cell. */
  pivotCountColumn?: string;
  /**
   * The column header menu: the menu (Radix
   * DropdownMenu content) for a column, which can replace itself with a
   * panel (such as the format editor) through showPanel.
   */
  renderHeaderMenu?: (column: string, showPanel: (panel: HeaderPanel) => void) => JSX.Element;
  /** A header menu's panel (shown in a popover), from the current view. */
  renderHeaderPanel?: (column: string, panel: HeaderPanel, close: () => void) => JSX.Element | null;
  onGridClick?: (
    row: number,
    column: number,
    dataRow: DataRow,
    columnId: string,
    cellVal: any
  ) => void;
  onGridSelectionChange?: (
    anchor: Cell,
    focus: Cell,
    columns: string[],
    items: any[][]
  ) => void;
  onSetColumnOrder?: (displayColumns: string[]) => void;
  /** The selected columns: their headers and cells are tinted. */
  selectedColumns?: readonly string[];
  /**
   * ⌘-click (Ctrl-click) on a header adds or removes its column from the
   * selection ("toggle"); Shift-click selects the run from the last one
   * ("run", in the headers' order). Without it, Shift-click adds a sort key.
   */
  onSelectColumn?: (column: string, how: "toggle" | "run", order: string[]) => void;
  /** Colours by value: how a column is coloured, or null. */
  columnColoring?: (column: string) => ColumnColoring | null;
  /**
   * The pivot column's labels: how the labels at a
   * depth are coloured (the pivoted column's colours; a leaf row's, the leaf
   * label column's), or null.
   */
  labelColoring?: (depth: number, isLeaf: boolean) => ColumnColoring | null;
  /**
   * A pivot row's label, from its key (text), at a depth: in the pivoted
   * column's format (#268). Without it, the key as it is.
   */
  pivotLabel?: (depth: number, isLeaf: boolean, key: unknown) => string;
  /** What the pivot column's header says of its labels' colours: a "by" tag for each source, and a legend. */
  labelHeader?: { tags: { by: string; title: string }[]; gradient: string; legendTitle: string };
  /** The pivot column's Row labels popover (with row pivots), from its header's name. */
  renderRowLabelOptions?: (close: () => void) => React.ReactNode;
  /**
   * The formula bar's preview column: its header
   * is marked and named `label`, and it has no menu if `menu` is false.
   */
  previewColumn?: { id: string; label: string; menu: boolean };
  /**
   * A column pivot's stacked header: the spread
   * columns' header rows, and the button at the top of the pivot column that
   * opens the header options (`colPivotTitle`, `renderColPivotOptions`).
   */
  stacked?: StackedHeader | null;
  colPivotTitle?: string;
  renderColPivotOptions?: (close: () => void) => React.ReactNode;
  /** Calculated columns: marked ƒx in their headers, with why one doesn't work. */
  calcColumn?: (column: string) => { broken: string | null } | null;
  openURL: OpenURLFn;
  embedded: boolean;
}
