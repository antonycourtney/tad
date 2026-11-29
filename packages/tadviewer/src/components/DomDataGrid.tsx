/**
 * Tad's default grid: built from ordinary DOM elements, virtualized with
 * TanStack Virtual (@tanstack/react-virtual) and styled after the DuckDB UI's
 * result grid. Implements the same DataGridProps as the SlickGrid DataGrid
 * and GlideDataGrid, which remain selectable for comparison (see GridPane).
 *
 * Layout: one scroll container (.tad-grid-scroller) holds a "sizer" as wide
 * as all the columns and as tall as the header plus the rows (capped, see
 * scaledScroll.ts). The header and the body inside it are position: sticky,
 * so they stay in view vertically but scroll horizontally with the content.
 * The body is exactly the height of the visible area, and the rows in it are
 * positioned from the *virtual* scroll offset, so tables of any length scroll.
 *
 * Rows are virtualized by TanStack using that virtual offset (we supply it
 * through observeElementOffset instead of letting TanStack read scrollTop).
 * Columns are virtualized horizontally by TanStack as usual; the pivot column
 * is always rendered and frozen with position: sticky.
 *
 * Not yet implemented: auto-scrolling while drag-selecting past the edge of
 * the grid, column histograms for the pivot column, a row number column.
 */
import { ColumnColoring, textOn } from "../colorScales";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import {
  defaultRangeExtractor,
  observeElementRect,
  Range,
  Rect,
  useVirtualizer,
  VirtualItem,
  Virtualizer,
} from "@tanstack/react-virtual";
import { isInternalColumn } from "aggtree";
import _ from "lodash";
import * as React from "react";
import * as reltab from "reltab";
import { DataRow, PagedDataView } from "../PagedDataView";
import { NumericColumnHistogram } from "./ColumnHistogram";
import { DataGridProps, HeaderPanel } from "./gridTypes";
import "./DomDataGrid.css";
import { LoadingOverlay } from "./ui/Dialogs";
import { Calendar, Check, CircleHelp, Clock } from "./ui/icons";
import type { StackedCell } from "../colPivots";
import type { CellLinker } from "../FormatOptions";
import {
  ArrowRightGlyph,
  ChevronDownGlyph,
  ChevronRightGlyph,
  FilledFilterGlyph,
  PivotGlyph,
  SortDownGlyph,
  SortUpGlyph,
} from "./ui/glyphs";
import * as ss from "./scaledScroll";
import { getNumberLocale } from "../numberLocale";

const ROW_HEIGHT = 28; // 27px of content plus a 1px grid line
const HEADER_HEIGHT = 28;
const HISTOGRAM_HEIGHT = 80;
const INDENT_PER_LEVEL = 15; // pixels, as in the SlickGrid DataGrid
const MIN_COL_WIDTH = 40;
const DEFAULT_COL_WIDTH = 120;
const ROW_OVERSCAN = 6;
const COL_OVERSCAN = 2;
const DRAG_THRESHOLD = 4; // pixels before a header press becomes a drag

interface CellPos {
  row: number;
  col: number;
}

interface Selection {
  anchor: CellPos;
  focus: CellPos;
}

interface ColumnMeta {
  cid: string;
  title: string;
  /** What a cell shows, for its tooltip (a column pivot's: "revenue in 2026-Q1"). */
  tipName: string;
  /** reltab ColumnKind, or "pivot" / "hidden" for Tad's own columns */
  kind: string;
  formatter: (val: any) => string | null | undefined;
  /** Which values are links, in a text column that shows links. */
  linker?: CellLinker | null;
  /** CSS class names for cells, from getColumnCssClassName */
  cellClass: string;
  /** Colours by value, if the column has them. */
  coloring?: ColumnColoring | null;
  /**
   * A column pivot's column: a leaf row's cell there is empty when the row
   * has another key, which isn't a NULL in the data.
   */
  spread?: boolean;
}

const DATE_KINDS = new Set(["date", "time", "datetime", "timestamp"]);

const displayKind = (ct: reltab.ColumnType): string => ct.kind;

/*
 * Column width estimates, from text measured in the grid's font.
 */
const CELL_PADDING = 16;
// Header cell: padding (16), type icon and gap (~23), sort indicator and gap
// (~16), and a little slack:
const HEADER_EXTRAS = 60;
const MAX_EST_WIDTH = 400;
const MAX_ROWS_MEASURED = 500;

let measureCtx: CanvasRenderingContext2D | null = null;
/**
 * Width of text in a font. The grid shows tabular digits ("tnum"), which a
 * canvas can't, so every digit is measured as a "0", plus 0.025em: Inter's
 * tabular digits are about 3% wider than its proportional zero.
 */
const measureText = (text: string, font: string): number => {
  if (measureCtx == null) {
    measureCtx = document.createElement("canvas").getContext("2d");
  }
  if (measureCtx == null) {
    return 7 * text.length;
  }
  measureCtx.font = font;
  const zeroed = text.replace(/[0-9]/g, "0");
  let digits = 0;
  for (let i = 0; i < zeroed.length; i++) {
    if (zeroed.charCodeAt(i) === 48) {
      digits++;
    }
  }
  const size = parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? "12");
  return measureCtx.measureText(zeroed).width + digits * 0.025 * size;
};

interface GridFonts {
  cell: string;
  header: string;
}

// Until the grid is mounted and we can read its computed font:
const DEFAULT_FONTS: GridFonts = {
  cell: '12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  header: '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
};

interface WidthEstimate {
  width: number;
  /**
   * Whether any of the rows measured had a value in the column. A column
   * with none (e.g. a leaf-only column while a pivot is collapsed) is
   * measured again when more rows are loaded.
   */
  hasValues: boolean;
  /**
   * Whether the rows measured included a pivot's totals. A column measured
   * on single rows only is measured again when totals appear, as they're
   * usually wider (a sum of millions of rows).
   */
  hasTotals: boolean;
}

function estimateColWidth(
  meta: ColumnMeta,
  dataView: PagedDataView,
  fonts: GridFonts,
  /** For the pivot column: the column its rows' counts are from, and another title it shows. */
  countColumn?: string,
  extraTitle?: string,
  /** For the pivot column: its labels' "by" tags, and whether its title opens the Row labels popover (a chevron). */
  labelTags: string[] = [],
  labelMenu = false,
  pivotText: PivotText = rawPivotText
): WidthEstimate {
  let width = 0;
  let hasValues = false;
  let hasTotals = false;
  const offset = dataView.getOffset();
  const end = offset + Math.min(dataView.getItemCount(), MAX_ROWS_MEASURED);
  for (let i = offset; i < end; i++) {
    const item = dataView.getItem(i);
    if (item == null) {
      continue;
    }
    if (meta.kind === "pivot") {
      const text = pivotText(item);
      const count = countColumn && !item._tad_isLeaf ? formatCount(item[countColumn]) : null;
      const w =
        (item._tad_depth ?? 0) * INDENT_PER_LEVEL +
        16 +
        measureText(text, item._tad_isLeaf ? fonts.cell : "600 " + fonts.cell) +
        (count !== null ? 6 + measureText(count, fonts.cell.replace(/[\d.]+px/, "10.5px")) : 0);
      width = Math.max(width, w);
      hasValues = true;
    } else {
      const val = item[meta.cid];
      if (val != null) {
        hasValues = true;
      }
      if (item._tad_isLeaf === false) {
        hasTotals = true;
      }
      const { text } = cellContent(meta, val, true);
      // (bold allows for aggregate rows)
      width = Math.max(width, measureText(text, "600 " + fonts.cell));
    }
  }
  // (A plain column's header widens for its "by X" tag.)
  const tagFont = fonts.header.replace(/[\d.]+px/, "10.5px");
  const byTag =
    (meta.coloring?.by ? 15 + measureText("by " + meta.coloring.by, tagFont) : 0) +
    labelTags.reduce((w, t) => w + 13 + measureText("by " + t, tagFont), 0) +
    (labelMenu ? 15 : 0);
  const headerWidth = Math.max(
    measureText(meta.title, fonts.header) + HEADER_EXTRAS + byTag,
    extraTitle ? measureText(extraTitle, fonts.header) + HEADER_EXTRAS : 0
  );
  return {
    width: Math.round(
      clamp(Math.max(width + CELL_PADDING + 2, headerWidth), 60, MAX_EST_WIDTH)
    ),
    hasValues,
    hasTotals,
  };
}

/** Whether the rows a width is measured on include a pivot's totals. */
const showsTotals = (dataView: PagedDataView): boolean => {
  const offset = dataView.getOffset();
  const end = offset + Math.min(dataView.getItemCount(), MAX_ROWS_MEASURED);
  for (let i = offset; i < end; i++) {
    if (dataView.getItem(i)?._tad_isLeaf === false) {
      return true;
    }
  }
  return false;
};

const rawText = (val: any): string => {
  if (val == null) {
    return "";
  }
  if (typeof val === "object") {
    return JSON.stringify(val, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v
    );
  }
  return String(val);
};

// Quote values containing tabs or newlines, for tab-separated copy:
const escapeTsv = (s: string): string =>
  /[\t\r\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;

/** What a cell shows: its text, and how (see CellText). */
interface CellContent {
  /** The text, as the column's format writes it (never markup). */
  text: string;
  /** Extra class names for the cell. */
  extraClass: string;
  /** A date or time, whose separators are dimmed. */
  isDate?: boolean;
  /** The web address the text links to. */
  link?: string | null;
}

/** A cell's content and extra class names. The formatters return text, which the grid only ever sets as text. */
const cellContent = (meta: ColumnMeta, val: any, isLeafRow: boolean): CellContent => {
  if (val == null) {
    // A NULL in a leaf row is a blank cell on a faint shade, as 0.14 left it
    // blank: told apart from an empty string, without "NULL" in every gap of
    // sparse data. An aggregate row's null usually means "no single value",
    // and a column pivot's that the row has another key: plain blanks.
    return { text: "", extraClass: isLeafRow && !meta.spread ? " tad-grid-null" : "" };
  }
  if (meta.kind === "boolean" && typeof val === "boolean") {
    return { text: String(val), extraClass: val ? " tad-grid-true" : " tad-grid-false" };
  }
  const text = meta.formatter(val) ?? "";
  return {
    text,
    extraClass: "",
    isDate: DATE_KINDS.has(meta.kind),
    link: text !== "" && meta.linker ? meta.linker(val) : null,
  };
};

/** A cell's content as elements: a link, or text (a date's separators dimmed). */
const CellText = ({ c }: { c: CellContent }) => {
  if (c.link) {
    return <a href={c.link}>{c.text}</a>;
  }
  if (c.isDate && /[-:]/.test(c.text)) {
    return (
      <>
        {c.text.split(/([-:])/).map((part, i) =>
          i % 2 === 1 ? (
            <span key={i} className="tad-grid-sep">
              {part}
            </span>
          ) : (
            part
          )
        )}
      </>
    );
  }
  return <>{c.text}</>;
};

const TypeIcon = ({ kind }: { kind: string }) => {
  switch (kind) {
    case "integer":
      return <span className="tad-grid-type-text">123</span>;
    case "real":
      return <span className="tad-grid-type-text">#</span>;
    case "string":
      return <span className="tad-grid-type-text">A</span>;
    case "boolean":
      return <Check size={11} strokeWidth={2.2} />;
    case "date":
      return <Calendar size={11} strokeWidth={2} />;
    case "time":
    case "datetime":
    case "timestamp":
      return <Clock size={11} strokeWidth={2} />;
    case "pivot":
      return <PivotGlyph size={13} />;
    default:
      return <CircleHelp size={11} strokeWidth={2} />;
  }
};

/**
 * A cell whose text is cut off shows all of it in a tooltip (#92), as the
 * pointer comes over it. (Only then is it measured; a cell with a tooltip
 * of its own, such as a coloured one's, keeps it.)
 */
const showCutOffText = (e: React.MouseEvent) => {
  const cell = (e.target as HTMLElement).closest?.('[role="gridcell"]') as HTMLElement | null;
  if (cell === null) {
    return;
  }
  if (cell.scrollWidth > cell.clientWidth + 1) {
    // (Set again each time: React reuses the cell for other rows' values.)
    if (!cell.title || cell.dataset.cutOff) {
      cell.title = cell.textContent ?? "";
      cell.dataset.cutOff = "1";
    }
  } else if (cell.dataset.cutOff) {
    // (A cell reused for another value, or a wider column.)
    cell.removeAttribute("title");
    delete cell.dataset.cutOff;
  }
};

/** The window event that copies the grid's selection with its columns' titles (#232). */
export const COPY_WITH_HEADERS = "tad-copy-with-headers";

/** A pivot row's label: its key, in its column's format when there's `pivotLabel` (#268). */
type PivotText = (item: DataRow) => string;
const rawPivotText: PivotText = (item) =>
  item._tad_depth === 0 ? "Total" : item._tad_pivot == null ? "" : String(item._tad_pivot);

/** A pivot row's count of rows, as the mock-up shows it (with 1,000s separators). */
const formatCount = (v: unknown): string | null =>
  typeof v === "number" || typeof v === "bigint" ? v.toLocaleString(getNumberLocale()) : null;

const PivotCellContent = ({ item, countColumn, text }: { item: DataRow; countColumn?: string; text: string }) => {
  const count = countColumn && !item._tad_isLeaf ? formatCount(item[countColumn]) : null;
  return (
    <>
      <span
        className="tad-grid-indent"
        style={{ width: (item._tad_depth ?? 0) * INDENT_PER_LEVEL }}
      />
      <span className="tad-grid-toggle">
        {item._tad_isLeaf || item._tad_depth === 0 ? null : item._tad_isOpen ? <ChevronDownGlyph /> : <ChevronRightGlyph />}
      </span>
      <span className="tad-grid-pivot-text">{text}</span>
      {count !== null ? (
        <span className="tad-grid-pivot-count" title={`${count} rows`}>
          {count}
        </span>
      ) : null}
    </>
  );
};

/**
 * Lay out the visible columns of a row: frozen columns (always included by
 * the range extractor) are sticky, and a spacer fills any gap before the
 * next visible column.
 */
function layoutColumns(
  colItems: VirtualItem[],
  frozenCount: number,
  renderCell: (ci: VirtualItem, className: string) => React.ReactNode
): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let x = 0;
  for (const ci of colItems) {
    if (ci.start > x) {
      out.push(
        <div
          key={`gap-${ci.index}`}
          className="tad-grid-gap"
          style={{ width: ci.start - x }}
        />
      );
    }
    x = ci.end;
    out.push(renderCell(ci, ci.index < frozenCount ? " tad-grid-frozen" : ""));
  }
  return out;
}

interface GridRowProps {
  rowIndex: number;
  item: DataRow | null;
  columns: ColumnMeta[];
  colItems: VirtualItem[];
  totalWidth: number;
  frozenCount: number;
  isPivoted: boolean;
  /** The column holding a pivot row's count of rows, if the pivot cell shows it. */
  countColumn?: string;
  /** How the pivot column's labels are coloured, at a depth (see DataGridProps). */
  labelColoring?: (depth: number, isLeaf: boolean) => ColumnColoring | null;
  /** A pivot row's label. */
  pivotText: PivotText;
  /** range of selected columns in this row, or -1 */
  selFrom: number;
  selTo: number;
  /** column of the focused cell if it's in this row, or -1 */
  focusCol: number;
}

const GridRow = React.memo(function GridRow({
  rowIndex,
  item,
  columns,
  colItems,
  totalWidth,
  frozenCount,
  isPivoted,
  countColumn,
  labelColoring,
  pivotText,
  selFrom,
  selTo,
  focusCol,
}: GridRowProps) {
  const isAggregate = item != null && isPivoted && !item._tad_isLeaf;
  const isLeafRow = !isPivoted || (item?._tad_isLeaf ?? true);
  const cells = layoutColumns(colItems, frozenCount, (ci, frozenClass) => {
    const meta = columns[ci.index];
    let className = "tad-grid-cell" + frozenClass;
    if (meta.cellClass) {
      className += " " + meta.cellClass;
    }
    if (ci.index >= selFrom && ci.index <= selTo) {
      className += " tad-grid-selected";
    }
    if (ci.index === focusCol) {
      className += " tad-grid-focus";
    }
    const style = { width: ci.size };
    if (item == null) {
      return (
        <div
          key={ci.index}
          role="gridcell"
          aria-colindex={ci.index + 1}
          data-col={ci.index}
          className={className}
          style={style}
        />
      );
    }
    if (meta.kind === "pivot") {
      // A label takes the colours of the pivoted column it shows (a leaf
      // row's, the leaf label column's): by the source's value in the row, or
      // its own key. (The totals row's label stays plain.)
      const depth = item._tad_depth ?? 1;
      const lc = labelColoring && depth > 0 ? labelColoring(depth, !!item._tad_isLeaf) : null;
      const lv = lc ? (lc.source != null ? item[lc.source] : item._tad_pivot) : null;
      const lcolor = lc ? lc.cell(lv, depth) : null;
      const text = pivotText(item);
      return (
        <div
          key={ci.index}
          role="gridcell"
          aria-colindex={ci.index + 1}
          data-col={ci.index}
          className={className + " tad-grid-pivot-cell pivot-column" + (lcolor ? " tad-grid-colored" : "")}
          style={lcolor ? { ...style, background: lcolor.bg, color: textOn(lcolor) } : style}
          title={lcolor && lc!.by !== null ? `${text} · ${lc!.by}: ${lc!.sourceText(lv)}` : undefined}
        >
          <PivotCellContent item={item} countColumn={countColumn} text={text} />
        </div>
      );
    }
    const content = cellContent(meta, item[meta.cid], isLeafRow);
    // Colours by value: from the range of the row's level (or the column's own range),
    // by the cell's value or, coloured by another column, that column's in the row:
    const coloring = meta.coloring;
    const srcVal = coloring?.source != null ? item[coloring.source] : item[meta.cid];
    const color = coloring?.cell(srcVal, item._tad_depth ?? 1) ?? null;
    const cellStyle = color ? { ...style, background: color.bg, color: textOn(color) } : style;
    const colorClass = color ? " tad-grid-colored" : "";
    const text = content.text;
    return (
      <div
        key={ci.index}
        role="gridcell"
        aria-colindex={ci.index + 1}
        data-col={ci.index}
        className={className + content.extraClass + colorClass}
        style={cellStyle}
        title={
          color && text !== ""
            ? `${meta.tipName}: ${text}` + (coloring!.by !== null ? ` · ${coloring!.by}: ${coloring!.sourceText(srcVal)}` : "")
            : undefined
        }
      >
        <CellText c={content} />
      </div>
    );
  });
  return (
    <div
      role="row"
      aria-rowindex={rowIndex + 2}
      data-row={rowIndex}
      className={
        "tad-grid-row" +
        (isAggregate ? " grid-aggregate-row" : "") +
        (item != null && item._tad_depth === 0 ? " tad-grid-total-row" : "") +
        (item == null ? " tad-grid-loading-row" : "") +
        // A row in the selection is tinted across the grid, to follow it (#300):
        (selFrom >= 0 ? " tad-grid-row-insel" : "")
      }
      style={{ width: totalWidth }}
    >
      {cells}
    </div>
  );
});

interface HeaderMenuState {
  cid: string;
  panel: HeaderPanel | null;
}

const clamp = (x: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(x, hi));

export const DomDataGrid: React.FunctionComponent<DataGridProps> = (
  props: DataGridProps
) => {
  const {
    dataView,
    showColumnHistograms,
    histoMap,
    getColumnFormatter,
    getColumnLinker,
    getColumnCssClassName,
    pivotColumnDisplayName,
    isPivoted,
    showHiddenColumns,
    displayColumns,
    showLoadingModal,
    onViewportChanged,
    onHistogramBrushRange,
    onHistogramBrushFilter,
    sortKey,
    onSetSortKey,
    filteredColumns,
    pivotCountColumn,
    onGridClick,
    onGridSelectionChange,
    onSetColumnOrder,
    renderHeaderMenu,
    renderHeaderPanel,
    selectedColumns,
    onSelectColumn,
    columnColoring,
    labelColoring,
    pivotLabel,
    labelHeader,
    renderRowLabelOptions,
    previewColumn,
    calcColumn,
    stacked,
    colPivotTitle,
    renderColPivotOptions,
    clipboard,
    embedded,
  } = props;

  const schema = dataView?.schema;
  const rowCount = dataView ? dataView.getLength() : 0;

  const pivotText: PivotText = React.useMemo(
    () =>
      pivotLabel
        ? (item: DataRow) =>
            item._tad_depth === 0 ? "Total" : pivotLabel(item._tad_depth ?? 1, !!item._tad_isLeaf, item._tad_pivot)
        : rawPivotText,
    [pivotLabel]
  );

  // ---------------------------------------------------------------- columns

  // Column ids in display order (same rules as the SlickGrid DataGrid):
  const gridColIds: string[] = React.useMemo(() => {
    if (!schema) {
      return [];
    }
    let colIds = [...displayColumns];
    if (isPivoted) {
      colIds.unshift("_tad_pivot");
    }
    if (showHiddenColumns) {
      const allColIds = ["_tad_id", "_tad_parentId", ...schema.columns];
      colIds = colIds.concat(_.difference(allColIds, colIds));
    }
    return colIds;
  }, [schema, displayColumns, isPivoted, showHiddenColumns]);

  const columns: ColumnMeta[] = React.useMemo(() => {
    if (!schema) {
      return [];
    }
    return gridColIds.map((cid) => {
      if (cid === "_tad_pivot") {
        return {
          cid,
          title: pivotColumnDisplayName ?? "",
          tipName: "",
          kind: "pivot",
          formatter: rawText,
          cellClass: "",
        };
      }
      if (schema.columnIndex(cid) == null) {
        return { cid, title: cid, tipName: cid, kind: "hidden", formatter: rawText, cellClass: "" };
      }
      const picked =
        (selectedColumns?.includes(cid) ? "tad-grid-picked" : "") +
        (previewColumn?.id === cid ? " tad-grid-preview" : "");
      const spreadClass = stacked
        ? (stacked.totals.includes(cid) ? " tad-grid-tot" : "") + (stacked.blockEnds.includes(cid) ? " tad-grid-blk" : "")
        : "";
      const cellClass = (getColumnCssClassName(schema, cid) ?? "") + spreadClass;
      const title = previewColumn?.id === cid ? previewColumn.label : schema.displayName(cid);
      return {
        cid,
        title,
        tipName: stacked?.names[cid] ?? title,
        kind: displayKind(schema.columnType(cid)),
        formatter: getColumnFormatter(schema, cid),
        linker: getColumnLinker?.(schema, cid) ?? null,
        cellClass: cellClass && picked ? cellClass + " " + picked : cellClass || picked,
        coloring: columnColoring?.(cid) ?? null,
        spread: stacked?.valueOf[cid] !== undefined,
      };
    });
  }, [
    schema,
    selectedColumns,
    columnColoring,
    gridColIds,
    pivotColumnDisplayName,
    getColumnFormatter,
    getColumnLinker,
    getColumnCssClassName,
    previewColumn,
    stacked,
  ]);

  const frozenCount = isPivoted ? 1 : 0;

  // The grid's fonts, for measuring text (read once the grid is mounted):
  const [fonts, setFonts] = React.useState<GridFonts>(DEFAULT_FONTS);

  // Column widths: estimated from the loaded rows when a column first
  // appears (as in the SlickGrid DataGrid), unless the user has resized it.
  const [userWidths, setUserWidths] = React.useState<{ [cid: string]: number }>(
    {}
  );
  const estWidths = React.useRef<{ [cid: string]: WidthEstimate }>({});
  const estFonts = React.useRef(fonts);
  const colWidths: number[] = React.useMemo(() => {
    if (estFonts.current !== fonts) {
      estWidths.current = {};
      estFonts.current = fonts;
    }
    const hasData = dataView != null && dataView.getItemCount() > 0;
    const totalsShown = hasData && showsTotals(dataView!);
    return columns.map((meta) => {
      const userWidth = userWidths[meta.cid];
      if (userWidth != null) {
        return userWidth;
      }
      const isPivot = meta.cid === "_tad_pivot";
      const cached = estWidths.current[meta.cid];
      if (!hasData) {
        return cached?.width ?? DEFAULT_COL_WIDTH;
      }
      // Widths are kept once measured, so they don't change as you scroll;
      // but the pivot column is measured for each view, a column that was
      // blank is measured again when there are more rows, and one measured
      // on single rows is measured again when a pivot's totals appear:
      if (cached != null && cached.hasValues && !isPivot && (cached.hasTotals || !totalsShown)) {
        return cached.width;
      }
      const est = isPivot
        ? estimateColWidth(
            meta,
            dataView!,
            fonts,
            pivotCountColumn,
            stacked ? colPivotTitle : undefined,
            labelHeader?.tags.map((t) => t.by),
            !!renderRowLabelOptions,
            pivotText
          )
        : estimateColWidth(meta, dataView!, fonts);
      if (cached != null && !isPivot) {
        // (no narrower than before, so the columns don't jump around)
        est.width = Math.max(est.width, cached.width);
      }
      estWidths.current[meta.cid] = est;
      return est.width;
    });
  }, [columns, userWidths, dataView, fonts, pivotCountColumn, stacked, colPivotTitle, labelHeader, renderRowLabelOptions, pivotText]);

  const colStarts: number[] = React.useMemo(() => {
    const starts: number[] = [];
    let x = 0;
    for (const w of colWidths) {
      starts.push(x);
      x += w;
    }
    starts.push(x);
    return starts;
  }, [colWidths]);
  const totalWidth = colStarts[colStarts.length - 1] ?? 0;

  // ------------------------------------------------------------- scrolling

  const rootRef = React.useRef<HTMLDivElement>(null);
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);

  const showHistograms =
    !!showColumnHistograms && !!histoMap && Object.keys(histoMap).length > 0;
  // A column pivot's header has a row for each of its columns, and one for the values:
  const stackRows = stacked?.rows ?? 1;
  const headerHeight = HEADER_HEIGHT * stackRows + (showHistograms ? HISTOGRAM_HEIGHT : 0);
  const headerHeightRef = React.useRef(headerHeight);
  headerHeightRef.current = headerHeight;

  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const cs = getComputedStyle(root);
    const cell = `${cs.fontSize} ${cs.fontFamily}`;
    setFonts((f) => (f.cell === cell ? f : { cell, header: "500 " + cell }));
    // Measure again once the (web) font has loaded, if it wasn't already:
    let cancelled = false;
    const fontSet = document.fonts;
    if (fontSet && !fontSet.check(cell)) {
      Promise.all(
        [cell, "500 " + cell, "600 " + cell].map((font) => fontSet.load(font))
      )
        .then(() => {
          if (!cancelled) {
            setFonts({ cell, header: "500 " + cell });
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [dataView != null]);

  // Height of the scroller's visible area below the header:
  const [bodyHeight, setBodyHeight] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const update = () =>
      setBodyHeight(Math.max(0, el.clientHeight - headerHeightRef.current));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [headerHeight, dataView != null]);

  const geometry: ss.ScrollGeometry = {
    contentHeight: rowCount * ROW_HEIGHT,
    viewportHeight: bodyHeight,
  };
  const geomRef = React.useRef(geometry);
  geomRef.current = geometry;

  const virtualYRef = React.useRef(0); // virtual scroll offset of the rows
  const lastScrollTopRef = React.useRef(0);

  /*
   * The rows block is translated by (first rendered row's offset - virtual
   * offset). This is set directly, rather than through React: TanStack only
   * re-renders when the range of rows changes, so a scroll of a few pixels
   * (a mouse wheel's step) wouldn't otherwise move the rows at all, and
   * scrolling would move in whole-row jumps.
   */
  const rowsRef = React.useRef<HTMLDivElement>(null);
  const firstRowStartRef = React.useRef(0); // set by each render
  const applyRowsOffset = React.useCallback(() => {
    const rows = rowsRef.current;
    if (rows) {
      const y = firstRowStartRef.current - virtualYRef.current;
      rows.style.transform = `translateY(${y}px)`;
    }
  }, []);
  React.useLayoutEffect(applyRowsOffset);
  const offsetCbRef = React.useRef<
    ((offset: number, isScrolling: boolean) => void) | null
  >(null);

  // Viewport reporting (the data layer fetches the pages containing it):
  const onViewportChangedRef = React.useRef(onViewportChanged);
  onViewportChangedRef.current = onViewportChanged;
  const rowCountRef = React.useRef(rowCount);
  rowCountRef.current = rowCount;
  const reportViewport = React.useMemo(
    () =>
      _.throttle(
        () => {
          const g = geomRef.current;
          const y = virtualYRef.current;
          const top = Math.floor(y / ROW_HEIGHT);
          const bottom = Math.min(
            rowCountRef.current,
            Math.ceil((y + g.viewportHeight) / ROW_HEIGHT)
          );
          onViewportChangedRef.current?.(top, bottom);
        },
        100,
        { leading: false, trailing: true }
      ),
    []
  );
  React.useEffect(() => () => reportViewport.cancel(), [reportViewport]);

  /**
   * Move to a virtual offset; syncPhysical sets scrollTop to match (for
   * wheel and keyboard scrolling, rather than a scroll event we're handling).
   */
  const setVirtualY = React.useCallback(
    (y: number, isScrolling: boolean, syncPhysical: boolean) => {
      const g = geomRef.current;
      const vy = ss.clampVirtual(g, y);
      virtualYRef.current = vy;
      const el = scrollerRef.current;
      if (syncPhysical && el) {
        el.scrollTop = ss.toPhysical(g, vy);
        lastScrollTopRef.current = el.scrollTop;
      }
      // (TanStack re-renders here, synchronously while scrolling, if the
      // range of rows changes; either way, move the rows to the offset:)
      offsetCbRef.current?.(vy, isScrolling);
      applyRowsOffset();
      reportViewport();
    },
    [reportViewport, applyRowsOffset]
  );

  // Scrolled sideways: the frozen (pivot) column shows an edge.
  const [scrolledX, setScrolledX] = React.useState(false);

  const handleScroll = React.useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    setScrolledX(el.scrollLeft > 0);
    const st = el.scrollTop;
    if (st === lastScrollTopRef.current) {
      return; // horizontal scroll, or our own write to scrollTop
    }
    lastScrollTopRef.current = st;
    // Native vertical scrolling: scrollbar, or the wheel when not scaled:
    setVirtualY(ss.toVirtual(geomRef.current, st), true, false);
  }, [setVirtualY]);

  // When the table is taller than the browser allows, the wheel moves the
  // virtual offset 1:1 (natively it would move ~ratio times too fast):
  React.useEffect(() => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const onWheel = (e: WheelEvent) => {
      const g = geomRef.current;
      if (!ss.isScaled(g) || e.ctrlKey) {
        return;
      }
      e.preventDefault();
      let dy = ss.wheelDeltaPixels(e.deltaY, e.deltaMode, ROW_HEIGHT, g.viewportHeight);
      let dx = ss.wheelDeltaPixels(e.deltaX, e.deltaMode, ROW_HEIGHT, el.clientWidth);
      if (e.shiftKey && dx === 0) {
        [dx, dy] = [dy, 0];
      }
      if (dx !== 0) {
        el.scrollLeft += dx;
      }
      if (dy !== 0) {
        setVirtualY(virtualYRef.current + dy, true, true);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setVirtualY, dataView != null]);

  // Keep the offset in range and scrollTop in sync when the row count or
  // the viewport changes (also reports the initial viewport):
  React.useLayoutEffect(() => {
    setVirtualY(virtualYRef.current, false, true);
  }, [rowCount, bodyHeight, headerHeight, setVirtualY]);

  // N.B. TanStack recomputes its measurements (one per row) whenever
  // estimateSize or rangeExtractor change identity, so the options passed
  // to the virtualizers must be stable across renders.
  const rowVirtualizerOptions = React.useMemo(
    () => ({
      getScrollElement: () => scrollerRef.current,
      estimateSize: () => ROW_HEIGHT,
      overscan: ROW_OVERSCAN,
      observeElementRect: (
        instance: Virtualizer<HTMLDivElement, Element>,
        cb: (rect: Rect) => void
      ) =>
        observeElementRect(instance, (rect) =>
          cb({
            width: rect.width,
            height: Math.max(0, rect.height - headerHeightRef.current),
          })
        ),
      observeElementOffset: (
        _instance: Virtualizer<HTMLDivElement, Element>,
        cb: (offset: number, isScrolling: boolean) => void
      ) => {
        offsetCbRef.current = cb;
        cb(virtualYRef.current, false);
        return () => {
          if (offsetCbRef.current === cb) {
            offsetCbRef.current = null;
          }
        };
      },
      scrollToFn: (offset: number) => setVirtualY(offset, false, true),
    }),
    [setVirtualY]
  );
  const rowVirtualizer = useVirtualizer({
    ...rowVirtualizerOptions,
    count: rowCount,
  });

  const colWidthsRef = React.useRef(colWidths);
  colWidthsRef.current = colWidths;
  const colVirtualizerOptions = React.useMemo(
    () => ({
      horizontal: true,
      getScrollElement: () => scrollerRef.current,
      estimateSize: (i: number) => colWidthsRef.current[i] ?? DEFAULT_COL_WIDTH,
      overscan: COL_OVERSCAN,
      rangeExtractor: (range: Range) => {
        const indexes = defaultRangeExtractor(range);
        if (frozenCount > 0 && indexes[0] !== 0) {
          return [0, ...indexes];
        }
        return indexes;
      },
    }),
    [frozenCount]
  );
  const colVirtualizer = useVirtualizer({
    ...colVirtualizerOptions,
    count: columns.length,
  });
  React.useLayoutEffect(() => {
    colVirtualizer.measure();
  }, [colWidths, colVirtualizer]);

  const rowItems = rowVirtualizer.getVirtualItems();
  const colItems = colVirtualizer.getVirtualItems();

  /** Scroll the minimum distance to show a cell. */
  const revealCell = React.useCallback(
    ({ row, col }: CellPos) => {
      const g = geomRef.current;
      const vy = ss.offsetToReveal(
        g,
        virtualYRef.current,
        row * ROW_HEIGHT,
        (row + 1) * ROW_HEIGHT
      );
      if (vy !== virtualYRef.current) {
        setVirtualY(vy, false, true);
      }
      const el = scrollerRef.current;
      if (!el || col < frozenCount) {
        return;
      }
      const frozenWidth = frozenCount > 0 ? colWidths[0] : 0;
      const left = colStarts[col];
      const right = colStarts[col + 1];
      if (left - frozenWidth < el.scrollLeft) {
        el.scrollLeft = left - frozenWidth;
      } else if (right > el.scrollLeft + el.clientWidth) {
        el.scrollLeft = right - el.clientWidth;
      }
    },
    [setVirtualY, frozenCount, colWidths, colStarts]
  );

  // The formula bar's preview column comes into view as it appears (as in
  // the mock-up), keeping the rows where they are:
  const previewId = previewColumn?.id;
  const previewShown = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    if (previewId === previewShown.current) {
      return;
    }
    const col = previewId === undefined ? -1 : columns.findIndex((m) => m.cid === previewId);
    if (previewId !== undefined && col < 0) {
      return; // not in the grid yet
    }
    previewShown.current = previewId;
    const el = scrollerRef.current;
    if (col < frozenCount || !el) {
      return;
    }
    const frozenWidth = frozenCount > 0 ? colWidths[0] : 0;
    if (colStarts[col] - frozenWidth < el.scrollLeft) {
      el.scrollLeft = colStarts[col] - frozenWidth;
    } else if (colStarts[col + 1] > el.scrollLeft + el.clientWidth) {
      el.scrollLeft = colStarts[col + 1] - el.clientWidth;
    }
  }, [previewId, columns, frozenCount, colWidths, colStarts]);

  // ------------------------------------------------------------- selection

  const [selection, setSelection] = React.useState<Selection | null>(null);
  const selectionRef = React.useRef(selection);
  selectionRef.current = selection;

  const selRange = selection
    ? {
        r0: Math.min(selection.anchor.row, selection.focus.row),
        r1: Math.max(selection.anchor.row, selection.focus.row),
        c0: Math.min(selection.anchor.col, selection.focus.col),
        c1: Math.max(selection.anchor.col, selection.focus.col),
      }
    : null;

  // Report selection changes (from / to corners, as the SlickGrid grid did):
  const onGridSelectionChangeRef = React.useRef(onGridSelectionChange);
  onGridSelectionChangeRef.current = onGridSelectionChange;
  React.useEffect(() => {
    if (!selRange || !dataView) {
      return;
    }
    const colIds = gridColIds.slice(selRange.c0, selRange.c1 + 1);
    const items: any[][] = [];
    for (let row = selRange.r0; row <= selRange.r1; row++) {
      const item = dataView.getItem(row);
      if (item) {
        items.push(colIds.map((cid) => item[cid]));
      }
    }
    onGridSelectionChangeRef.current?.(
      { row: selRange.r0, column: selRange.c0 },
      { row: selRange.r1, column: selRange.c1 },
      colIds,
      items
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selRange?.r0, selRange?.r1, selRange?.c0, selRange?.c1]);

  /** The selection as tab-separated text; `withHeaders`: the columns' titles first (#232). */
  const selectionText = (withHeaders = false): string | null => {
    if (!selRange || !dataView) {
      return null;
    }
    const colIds = gridColIds.slice(selRange.c0, selRange.c1 + 1);
    const lines: string[] = [];
    if (withHeaders) {
      lines.push(columns.slice(selRange.c0, selRange.c1 + 1).map((m) => escapeTsv(m.title)).join("\t"));
    }
    for (let row = selRange.r0; row <= selRange.r1; row++) {
      const item = dataView.getItem(row);
      // (Rows that aren't loaded are left out, as with SlickGrid.)
      if (item) {
        lines.push(colIds.map((cid) => escapeTsv(rawText(item[cid]))).join("\t"));
      }
    }
    return lines.join("\r\n");
  };
  const selectionTextRef = React.useRef(selectionText);
  selectionTextRef.current = selectionText;

  // Copy (Cmd/Ctrl-C, or Edit > Copy in Electron) while the grid has focus.
  // The copy event goes to the document (the grid isn't editable), so we
  // listen there and check where the focus is.
  React.useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      const root = rootRef.current;
      if (!root || !root.contains(document.activeElement)) {
        return;
      }
      const text = selectionTextRef.current();
      if (text == null) {
        return;
      }
      if (e.clipboardData) {
        e.clipboardData.setData("text/plain", text);
        e.preventDefault();
      } else {
        clipboard.writeText(text);
      }
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [clipboard]);

  // Copy with the columns' titles (#232): Edit › Copy with Headers in the
  // desktop app, or Shift-Cmd/Ctrl-C in the grid, send COPY_WITH_HEADERS.
  // Its detail can carry a DataTransfer to write to instead of the
  // clipboard (as the UI tests do).
  React.useEffect(() => {
    const onCopyWithHeaders = (e: Event) => {
      const text = selectionTextRef.current(true);
      if (text == null) {
        return;
      }
      const target = (e as CustomEvent).detail?.clipboardData as DataTransfer | undefined;
      if (target) {
        target.setData("text/plain", text);
      } else {
        clipboard.writeText(text);
      }
    };
    window.addEventListener(COPY_WITH_HEADERS, onCopyWithHeaders);
    return () => window.removeEventListener(COPY_WITH_HEADERS, onCopyWithHeaders);
  }, [clipboard]);

  const cellFromPoint = (x: number, y: number): CellPos | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const cellEl = el?.closest<HTMLElement>("[data-col]");
    const rowEl = cellEl?.closest<HTMLElement>("[data-row]");
    if (!cellEl || !rowEl || !rootRef.current?.contains(rowEl)) {
      return null;
    }
    return { row: Number(rowEl.dataset.row), col: Number(cellEl.dataset.col) };
  };

  const clickCell = (cell: CellPos) => {
    const item = dataView?.getItem(cell.row);
    const meta = columns[cell.col];
    if (item && meta) {
      onGridClick?.(cell.row, cell.col, item, meta.cid, item[meta.cid]);
    }
  };

  /**
   * The cell at a point, from the grid's geometry rather than the DOM, so
   * that it works outside the grid too: the point is clamped to the visible
   * body, as when drag-selecting past an edge.
   */
  const cellAtPoint = (x: number, y: number): CellPos | null => {
    const body = bodyRef.current;
    const scroller = scrollerRef.current;
    if (!body || !scroller || rowCount === 0 || columns.length === 0) {
      return null;
    }
    const b = body.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    const yIn = clamp(y - b.top, 0, Math.max(0, b.height - 1));
    const row = clamp(
      Math.floor((virtualYRef.current + yIn) / ROW_HEIGHT),
      0,
      rowCount - 1
    );
    const xIn = clamp(x - s.left, 0, Math.max(0, scroller.clientWidth - 1));
    if (frozenCount > 0 && xIn < colWidths[0]) {
      return { row, col: 0 };
    }
    const contentX = xIn + scroller.scrollLeft;
    let col = columns.length - 1;
    for (let i = frozenCount; i < columns.length; i++) {
      if (contentX < colStarts[i + 1]) {
        col = i;
        break;
      }
    }
    return { row, col };
  };

  const dragSelect = React.useRef<{
    start: CellPos;
    moved: boolean;
    extend: boolean;
    x: number; // latest pointer position
    y: number;
    raf: number | null; // auto-scroll animation frame
  } | null>(null);

  // How far past the visible body a point is (negative: above / left):
  const overshoot = (x: number, y: number): [number, number] => {
    const body = bodyRef.current;
    const scroller = scrollerRef.current;
    if (!body || !scroller) {
      return [0, 0];
    }
    const b = body.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    const left = s.left + (frozenCount > 0 ? colWidths[0] : 0);
    const right = s.left + scroller.clientWidth;
    const dx = x < left ? x - left : x > right ? x - right : 0;
    const dy = y < b.top ? y - b.top : y > b.bottom ? y - b.bottom : 0;
    return [dx, dy];
  };

  // Scroll speed (pixels per frame) for a distance past the edge:
  const autoScrollSpeed = (d: number) =>
    d === 0 ? 0 : Math.sign(d) * Math.min(4 + Math.abs(d) / 2, 80);

  const extendDragTo = (cell: CellPos) => {
    const drag = dragSelect.current;
    if (!drag) {
      return;
    }
    if (cell.row !== drag.start.row || cell.col !== drag.start.col) {
      drag.moved = true;
    }
    setSelection((s) =>
      s && s.focus.row === cell.row && s.focus.col === cell.col
        ? s
        : { anchor: s?.anchor ?? cell, focus: cell }
    );
  };

  // While drag-selecting past an edge, scroll and extend the selection:
  const autoScrollStep = () => {
    const drag = dragSelect.current;
    const scroller = scrollerRef.current;
    if (!drag || !scroller) {
      return;
    }
    const [dx, dy] = overshoot(drag.x, drag.y);
    if (dx === 0 && dy === 0) {
      drag.raf = null;
      return;
    }
    if (dy !== 0) {
      setVirtualY(virtualYRef.current + autoScrollSpeed(dy), true, true);
    }
    if (dx !== 0) {
      scroller.scrollLeft += autoScrollSpeed(dx);
    }
    const cell = cellAtPoint(drag.x, drag.y);
    if (cell) {
      extendDragTo(cell);
    }
    drag.raf = requestAnimationFrame(autoScrollStepRef.current);
  };
  const autoScrollStepRef = React.useRef(autoScrollStep);
  autoScrollStepRef.current = autoScrollStep;
  React.useEffect(
    () => () => {
      const raf = dragSelect.current?.raf;
      if (raf != null) {
        cancelAnimationFrame(raf);
      }
    },
    []
  );

  const handleBodyPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) {
      return;
    }
    const cell = cellFromPoint(e.clientX, e.clientY);
    if (!cell) {
      return;
    }
    e.preventDefault(); // no text selection
    rootRef.current?.focus({ preventScroll: true });
    const extend = e.shiftKey && selection != null;
    setSelection(
      extend ? { anchor: selection!.anchor, focus: cell } : { anchor: cell, focus: cell }
    );
    dragSelect.current = {
      start: cell,
      moved: false,
      extend,
      x: e.clientX,
      y: e.clientY,
      raf: null,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleBodyPointerMove = (e: React.PointerEvent) => {
    const drag = dragSelect.current;
    if (!drag) {
      return;
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    const cell = cellAtPoint(e.clientX, e.clientY);
    if (cell) {
      extendDragTo(cell);
    }
    const [dx, dy] = overshoot(e.clientX, e.clientY);
    if ((dx !== 0 || dy !== 0) && drag.raf == null) {
      drag.raf = requestAnimationFrame(autoScrollStepRef.current);
    }
  };

  const endDrag = () => {
    const drag = dragSelect.current;
    dragSelect.current = null;
    if (drag?.raf != null) {
      cancelAnimationFrame(drag.raf);
    }
    return drag;
  };

  const handleBodyPointerUp = () => {
    const drag = endDrag();
    if (drag && !drag.moved && !drag.extend) {
      clickCell(drag.start);
    }
  };

  const handleBodyPointerCancel = () => {
    endDrag();
  };

  // Links in cells open through onGridClick (Tad's click handlers):
  const handleBodyClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("a")) {
      e.preventDefault();
    }
  };

  // Tooltip for text that doesn't fit:
  const handleBodyPointerOver = (e: React.PointerEvent) => {
    const cellEl = (e.target as HTMLElement).closest<HTMLElement>(".tad-grid-cell");
    if (cellEl) {
      const clipped = cellEl.scrollWidth > cellEl.clientWidth;
      const text = clipped ? cellEl.textContent ?? "" : "";
      if (cellEl.title !== text) {
        cellEl.title = text;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // (Keys in a header menu or popover, which React passes up from the
    // portal they're rendered in, aren't for the grid.)
    if (!fromGrid(e) || rowCount === 0 || columns.length === 0) {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === "c") {
      e.preventDefault();
      window.dispatchEvent(new CustomEvent(COPY_WITH_HEADERS));
      return;
    }
    if (mod && e.key === "a") {
      e.preventDefault();
      setSelection({
        anchor: { row: 0, col: 0 },
        focus: { row: rowCount - 1, col: columns.length - 1 },
      });
      return;
    }
    if (e.key === "Escape") {
      setSelection(null);
      return;
    }
    const sel = selection ?? {
      anchor: { row: 0, col: 0 },
      focus: { row: 0, col: 0 },
    };
    if (e.key === "Enter") {
      e.preventDefault();
      clickCell(sel.focus);
      return;
    }
    let { row, col } = sel.focus;
    const pageRows = Math.max(1, Math.floor(bodyHeight / ROW_HEIGHT) - 1);
    switch (e.key) {
      case "ArrowUp":
        row = mod ? 0 : row - 1;
        break;
      case "ArrowDown":
        row = mod ? rowCount - 1 : row + 1;
        break;
      case "ArrowLeft":
        col = mod ? 0 : col - 1;
        break;
      case "ArrowRight":
        col = mod ? columns.length - 1 : col + 1;
        break;
      case "PageUp":
        row -= pageRows;
        break;
      case "PageDown":
        row += pageRows;
        break;
      case "Home":
        col = 0;
        if (mod) {
          row = 0;
        }
        break;
      case "End":
        col = columns.length - 1;
        if (mod) {
          row = rowCount - 1;
        }
        break;
      default:
        return;
    }
    e.preventDefault();
    const focus = {
      row: clamp(row, 0, rowCount - 1),
      col: clamp(col, 0, columns.length - 1),
    };
    setSelection(
      e.shiftKey && selection ? { anchor: selection.anchor, focus } : { anchor: focus, focus }
    );
    revealCell(focus);
  };

  // --------------------------------------------- header: sort, resize, move

  const [dropX, setDropX] = React.useState<number | null>(null);

  /** Whether an event happened in the grid (not in a menu's portal). */
  const fromGrid = (e: React.SyntheticEvent) =>
    rootRef.current?.contains(e.target as Node) ?? false;

  // The open header menu (new UI): its column, and the panel (such as the
  // format editor) shown in place of the menu, if any.
  const [headerMenu, setHeaderMenu] = React.useState<HeaderMenuState | null>(null);

  const headerMenuButton = (cid: string, title: string): JSX.Element => {
    const state = headerMenu?.cid === cid ? headerMenu : null;
    const close = () => setHeaderMenu((m) => (m?.cid === cid ? null : m));
    const button = (
      <button
        type="button"
        className="tad-grid-header-menu-btn"
        aria-label={`${title} column menu`}
        aria-haspopup="menu"
        onPointerDown={(e) => {
          if (e.button !== 0) {
            return;
          }
          if (state === null) {
            e.preventDefault();
            setHeaderMenu({ cid, panel: null });
          } else if (state.panel !== null) {
            close();
          }
          // (An open menu's trigger closes it.)
        }}
        onKeyDown={(e) => {
          if (state === null && (e.key === "Enter" || e.key === " " || e.key === "ArrowDown")) {
            e.preventDefault();
            setHeaderMenu({ cid, panel: null });
          }
          e.stopPropagation();
        }}
      >
        <ChevronDownGlyph />
      </button>
    );
    if (state === null || !renderHeaderMenu) {
      return button;
    }
    if (state.panel === null) {
      return (
        <DropdownMenu.Root open modal={false} onOpenChange={(open) => !open && close()}>
          <DropdownMenu.Trigger asChild>{button}</DropdownMenu.Trigger>
          {renderHeaderMenu(cid, (panel) =>
            // After the menu has closed:
            setTimeout(() => setHeaderMenu({ cid, panel }), 0)
          )}
        </DropdownMenu.Root>
      );
    }
    const panel = state.panel;
    if (!renderHeaderPanel) {
      return button;
    }
    return (
      <Popover.Root open onOpenChange={(open) => !open && close()}>
        <Popover.Anchor asChild>{button}</Popover.Anchor>
        <Popover.Portal>
          <Popover.Content
            className="tad-ui tui-pop tui-fmtpop"
            side="bottom"
            align="end"
            sideOffset={4}
            collisionPadding={8}
          >
            {renderHeaderPanel(cid, panel, close)}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    );
  };

  // Insertion index (0..n) for a column dropped at clientX:
  const dropIndexAt = (clientX: number): number => {
    const el = scrollerRef.current!;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft;
    let i = frozenCount;
    while (i < columns.length && colStarts[i] + colWidths[i] / 2 < x) {
      i++;
    }
    return i;
  };

  const sortBy = (cid: string, extend: boolean) => {
    const cur = sortKey ?? [];
    const existing = cur.find(([c]) => c === cid);
    let next: [string, boolean][];
    if (extend) {
      next = existing
        ? cur.map(([c, asc]) => [c, c === cid ? !asc : asc] as [string, boolean])
        : [...cur, [cid, true]];
    } else {
      next = [[cid, existing ? !existing[1] : true]];
    }
    onSetSortKey?.(next);
  };

  const handleHeaderPointerDown = (e: React.PointerEvent, colIndex: number) => {
    if (
      e.button !== 0 ||
      !fromGrid(e) ||
      (e.target as HTMLElement).closest(".tad-grid-header-menu-btn")
    ) {
      return;
    }
    const meta = columns[colIndex];
    const startX = e.clientX;
    const shiftKey = e.shiftKey;
    const addKey = e.metaKey || e.ctrlKey;
    const spreadSortId = stacked?.sortIds[meta.cid];
    const movable = colIndex >= frozenCount && !isInternalColumn(meta.cid) && spreadSortId === undefined;
    let dragging = false;
    const onMove = (me: PointerEvent) => {
      if (!movable) {
        return;
      }
      if (!dragging && Math.abs(me.clientX - startX) > DRAG_THRESHOLD) {
        dragging = true;
      }
      if (dragging) {
        const el = scrollerRef.current!;
        const idx = dropIndexAt(me.clientX);
        setDropX(colStarts[idx] - el.scrollLeft);
      }
    };
    const onUp = (ue: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDropX(null);
      if (dragging) {
        const to = dropIndexAt(ue.clientX);
        if (to !== colIndex && to !== colIndex + 1) {
          const colIds = [...gridColIds];
          const [moved] = colIds.splice(colIndex, 1);
          colIds.splice(to > colIndex ? to - 1 : to, 0, moved);
          onSetColumnOrder?.(colIds.filter((cid) => !isInternalColumn(cid)));
        }
      } else if (spreadSortId !== undefined) {
        // (A column pivot's column: an internal column too.)
        sortBy(spreadSortId, shiftKey);
      } else if (isInternalColumn(meta.cid)) {
        // (the pivot column)
      } else if (onSelectColumn && (addKey || shiftKey)) {
        onSelectColumn(
          meta.cid,
          addKey ? "toggle" : "run",
          gridColIds.filter((cid) => !isInternalColumn(cid))
        );
      } else {
        sortBy(meta.cid, shiftKey);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleResizePointerDown = (e: React.PointerEvent, colIndex: number) => {
    e.stopPropagation();
    e.preventDefault();
    const cid = columns[colIndex].cid;
    const startX = e.clientX;
    const startWidth = colWidths[colIndex];
    const handle = e.currentTarget as HTMLElement;
    handle.classList.add("tad-grid-resize-active");
    const onMove = (me: PointerEvent) => {
      const width = Math.max(MIN_COL_WIDTH, Math.round(startWidth + me.clientX - startX));
      setUserWidths((w) => (w[cid] === width ? w : { ...w, [cid]: width }));
    };
    const onUp = () => {
      handle.classList.remove("tad-grid-resize-active");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // The header only changes with the columns, not when scrolling vertically,
  // so it's memoized; its handlers go through a ref to stay current.
  const headerHandlers = React.useRef({
    down: handleHeaderPointerDown,
    resize: handleResizePointerDown,
  });
  headerHandlers.current = {
    down: handleHeaderPointerDown,
    resize: handleResizePointerDown,
  };

  // The column pivot's header options (the popover), and the stacked
  // header's leaf cells (each spread column's own):
  const [cpOptionsOpen, setCpOptionsOpen] = React.useState(false);
  const [rlOptionsOpen, setRlOptionsOpen] = React.useState(false);
  const stackedLeaf = React.useMemo(() => {
    const m = new Map<string, StackedCell>();
    stacked?.cells.forEach((c) => c.leaf && m.set(c.from, c));
    return m;
  }, [stacked]);
  // With the values below, a value's menu is on its first column:
  const valueMenuAt = React.useMemo(() => {
    const m = new Map<string, string>();
    if (stacked && !stacked.cells.some((c) => c.value && !c.leaf)) {
      for (const [id, v] of Object.entries(stacked.valueOf)) {
        if (!Array.from(m.values()).includes(v)) {
          m.set(id, v);
        }
      }
    }
    return m;
  }, [stacked]);

  const sortMark = (si: [number, boolean] | undefined, multiSort: boolean) =>
    si ? (
      <span className="tad-grid-sort">
        {si[1] ? <SortUpGlyph size={11} stroke={2} /> : <SortDownGlyph size={11} stroke={2} />}
        {multiSort ? si[0] + 1 : null}
      </span>
    ) : null;

  const headerCells = React.useMemo(() => {
    const sortInfo = new Map<string, [number, boolean]>();
    (sortKey ?? []).forEach(([cid, asc], idx) => sortInfo.set(cid, [idx, asc]));
    const multiSort = (sortKey?.length ?? 0) > 1;
    const fullHeight = HEADER_HEIGHT * stackRows;
    return layoutColumns(colItems, frozenCount, (ci, frozenClass) => {
      const meta = columns[ci.index];
      const leafCell = stackedLeaf.get(meta.cid);
      if (leafCell !== undefined) {
        // A spread column: its own cell is the bottom of its stack.
        const si = sortInfo.get(leafCell.sortId ?? "");
        const menuFor = valueMenuAt.get(meta.cid);
        return (
          <div
            key={ci.index}
            role="columnheader"
            aria-colindex={ci.index + 1}
            aria-sort={si ? (si[1] ? "ascending" : "descending") : undefined}
            data-col={ci.index}
            data-col-id={meta.cid}
            data-sort-id={leafCell.sortId ?? undefined}
            className={
              "tad-grid-header-cell tad-grid-header-sub" +
              (leafCell.total ? " tad-grid-header-total" : "") +
              (leafCell.value ? " tad-grid-header-value" : "") +
              (stacked!.blockEnds.includes(meta.cid) ? " tad-grid-header-blk" : "") +
              (menuFor !== undefined && headerMenu?.cid === menuFor ? " tad-grid-header-menu-open" : "") +
              frozenClass
            }
            style={{ width: ci.size, height: leafCell.rows * HEADER_HEIGHT, alignSelf: "flex-end" }}
            title={leafCell.title}
            onPointerDown={(e) => headerHandlers.current.down(e, ci.index)}
            onContextMenu={
              renderHeaderMenu
                ? (e) => {
                    if (fromGrid(e)) {
                      e.preventDefault();
                      setHeaderMenu({ cid: leafCell.column, panel: null });
                    }
                  }
                : undefined
            }
          >
            <span className="tad-grid-header-title">{leafCell.label}</span>
            {sortMark(si, multiSort)}
            {menuFor !== undefined && renderHeaderMenu ? headerMenuButton(menuFor, leafCell.label) : null}
            <span
              className="tad-grid-resize-handle"
              onPointerDown={(e) => headerHandlers.current.resize(e, ci.index)}
            />
          </div>
        );
      }
      const si = sortInfo.get(meta.cid);
      const preview = previewColumn?.id === meta.cid;
      const hasMenu = renderHeaderMenu != null && !isInternalColumn(meta.cid) && !(preview && !previewColumn!.menu);
      const menuOpen = headerMenu?.cid === meta.cid;
      const calc = preview && !previewColumn!.menu ? null : calcColumn?.(meta.cid) ?? null;
      return (
        <div
          key={ci.index}
          role="columnheader"
          aria-colindex={ci.index + 1}
          aria-sort={si ? (si[1] ? "ascending" : "descending") : undefined}
          data-col={ci.index}
          data-col-id={meta.cid}
          className={
            "tad-grid-header-cell" +
            frozenClass +
            (menuOpen ? " tad-grid-header-menu-open" : "") +
            (selectedColumns?.includes(meta.cid) ? " tad-grid-header-picked" : "") +
            (preview ? " tad-grid-header-preview" : "") +
            (stacked ? " tad-grid-header-tall" : "")
          }
          data-fxpreview={preview ? "yes" : undefined}
          style={stacked ? { width: ci.size, height: fullHeight } : { width: ci.size }}
          title={
            hasMenu && onSelectColumn
              ? `Sort by ${meta.title}. ⌘-click to select it, Shift-click to select a run`
              : meta.title
          }
          onPointerDown={(e) => headerHandlers.current.down(e, ci.index)}
          onContextMenu={
            hasMenu
              ? (e) => {
                  if (fromGrid(e)) {
                    e.preventDefault();
                    setHeaderMenu({ cid: meta.cid, panel: null });
                  }
                }
              : undefined
          }
        >
          {meta.kind === "pivot" && stacked && renderColPivotOptions ? (
            <Popover.Root open={cpOptionsOpen} onOpenChange={setCpOptionsOpen}>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  className="tad-grid-cpbtn"
                  aria-haspopup="dialog"
                  title={`Column headers: a column for each ${colPivotTitle ?? ""}`}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <ArrowRightGlyph />
                  <span className="tad-grid-header-title">{colPivotTitle}</span>
                  <ChevronDownGlyph />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  className="tad-ui tui-pop tui-cphpop"
                  side="bottom"
                  align="start"
                  sideOffset={4}
                  collisionPadding={8}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {renderColPivotOptions(() => setCpOptionsOpen(false))}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          ) : null}
          {meta.kind === "pivot" && renderRowLabelOptions ? (
            // The row labels' part of the pivot column's header: their colours.
            <Popover.Root open={rlOptionsOpen} onOpenChange={setRlOptionsOpen}>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  className="tad-grid-rlbtn"
                  aria-haspopup="dialog"
                  title="Row labels: their colors"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <span className="tad-grid-type-icon">
                    <TypeIcon kind={meta.kind} />
                  </span>
                  <span className="tad-grid-header-title">{meta.title}</span>
                  {labelHeader?.tags.map((t) => (
                    <span key={t.by} className="tad-grid-bytag" title={t.title}>
                      by {t.by}
                    </span>
                  ))}
                  <ChevronDownGlyph />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  className="tad-ui tui-pop tui-cphpop"
                  side="bottom"
                  align="start"
                  sideOffset={4}
                  collisionPadding={8}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {renderRowLabelOptions(() => setRlOptionsOpen(false))}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          ) : (
            <>
              <span className="tad-grid-type-icon">
                <TypeIcon kind={meta.kind} />
              </span>
              <span className="tad-grid-header-title">{meta.title}</span>
            </>
          )}
          {meta.kind === "pivot" && labelHeader ? (
            <span className="tad-grid-legend" style={{ background: labelHeader.gradient }} title={labelHeader.legendTitle} />
          ) : null}
          {calc !== null ? (
            <span
              className={"tad-grid-fxtag" + (calc.broken !== null ? " tad-grid-fxtag-bad" : "")}
              title={calc.broken !== null ? `Can’t be calculated: ${calc.broken}` : "Calculated from other columns"}
            >
              ƒx
            </span>
          ) : null}
          {meta.coloring?.by ? (
            <span className="tad-grid-bytag" title={meta.coloring.byTitle}>
              by {meta.coloring.by}
            </span>
          ) : null}
          {meta.coloring ? (
            <span
              className="tad-grid-legend"
              style={{ background: meta.coloring.gradient }}
              title={meta.coloring.legendTitle}
            />
          ) : null}
          {filteredColumns?.includes(meta.cid) ? (
            <span className="tad-grid-filtered" title="Filtered">
              <FilledFilterGlyph />
            </span>
          ) : null}
          {si ? (
            <span className="tad-grid-sort">
              {si[1] ? (
                <SortUpGlyph size={11} stroke={2} />
              ) : (
                <SortDownGlyph size={11} stroke={2} />
              )}
              {multiSort ? si[0] + 1 : null}
            </span>
          ) : null}
          {hasMenu ? headerMenuButton(meta.cid, meta.title) : null}
          <span
            className="tad-grid-resize-handle"
            onPointerDown={(e) => headerHandlers.current.resize(e, ci.index)}
          />
        </div>
      );
    });
  }, [
    colItems,
    frozenCount,
    columns,
    sortKey,
    filteredColumns,
    headerMenu,
    renderHeaderMenu,
    renderHeaderPanel,
    selectedColumns,
    onSelectColumn,
    previewColumn,
    calcColumn,
    stackedLeaf,
    valueMenuAt,
    stacked,
    stackRows,
    cpOptionsOpen,
    colPivotTitle,
    renderColPivotOptions,
    rlOptionsOpen,
    labelHeader,
    renderRowLabelOptions,
  ]);

  // The stacked header's other cells: the values' and the keys' groups, over
  // the columns they cover (their positions don't depend on the scrolling).
  const groupCells = React.useMemo(() => {
    if (!stacked || !schema) {
      return null;
    }
    const indexOf = new Map(columns.map((m, i) => [m.cid, i]));
    const openOptions = (e: React.MouseEvent) => {
      e.preventDefault();
      if (renderColPivotOptions) {
        setCpOptionsOpen(true);
      }
    };
    return stacked.cells
      .filter((c) => !c.leaf)
      .map((c, k) => {
        const i0 = indexOf.get(c.from);
        const i1 = indexOf.get(c.to);
        if (i0 === undefined || i1 === undefined) {
          return null;
        }
        const style = {
          left: colStarts[i0],
          width: colStarts[i1 + 1] - colStarts[i0],
          top: c.row * HEADER_HEIGHT,
          height: c.rows * HEADER_HEIGHT,
        };
        if (c.value) {
          // A value's block: its name, sorted by its total, with its menu.
          const v = c.column;
          const coloring = columnColoring?.(v) ?? null;
          return (
            <div
              key={k}
              className={
                "tad-grid-header-cell tad-grid-header-block" +
                (headerMenu?.cid === v ? " tad-grid-header-menu-open" : "")
              }
              style={style}
              data-value={v}
              title={`Sort by ${c.label}`}
              onPointerDown={(e) => {
                if (e.button === 0 && fromGrid(e) && !(e.target as HTMLElement).closest(".tad-grid-header-menu-btn")) {
                  const shift = e.shiftKey;
                  const up = () => {
                    window.removeEventListener("pointerup", up);
                    sortBy(v, shift);
                  };
                  window.addEventListener("pointerup", up);
                }
              }}
              onContextMenu={
                renderHeaderMenu
                  ? (e) => {
                      if (fromGrid(e)) {
                        e.preventDefault();
                        setHeaderMenu({ cid: v, panel: null });
                      }
                    }
                  : undefined
              }
            >
              <span className="tad-grid-type-icon">
                {schema.columnIndex(v) != null ? <TypeIcon kind={schema.columnType(v).kind} /> : null}
              </span>
              <span className="tad-grid-header-title">{c.label}</span>
              {c.agg ? <span className="tad-grid-header-agg">· {c.agg}</span> : null}
              {coloring?.by ? (
                <span className="tad-grid-bytag" title={coloring.byTitle}>
                  by {coloring.by}
                </span>
              ) : null}
              {filteredColumns?.includes(v) ? (
                <span className="tad-grid-filtered" title="Filtered">
                  <FilledFilterGlyph />
                </span>
              ) : null}
              {coloring ? (
                <span className="tad-grid-legend" style={{ background: coloring.gradient }} title={coloring.legendTitle} />
              ) : null}
              {renderHeaderMenu ? headerMenuButton(v, c.label) : null}
            </div>
          );
        }
        return (
          <div
            key={k}
            className={"tad-grid-header-group" + (c.total ? " tad-grid-header-total" : "")}
            style={style}
            title={c.title + ". Right-click for the header options"}
            onContextMenu={openOptions}
          >
            <span className="tad-grid-header-title">{c.label}</span>
          </div>
        );
      });
  }, [
    stacked,
    schema,
    sortKey,
    columns,
    colStarts,
    headerMenu,
    columnColoring,
    filteredColumns,
    renderHeaderMenu,
    renderHeaderPanel,
    renderColPivotOptions,
  ]);

  const histogramCells = React.useMemo(
    () =>
      showHistograms
        ? layoutColumns(colItems, frozenCount, (ci, frozenClass) => {
            const meta = columns[ci.index];
            const histo = histoMap?.[meta.cid];
            return (
              <div
                key={ci.index}
                className={"tad-grid-histogram-cell" + frozenClass}
                data-col-id={meta.cid}
                style={{ width: ci.size }}
              >
                {/* (The histograms can come back before the rows they go with,
                    as when an undo brings a column back.) */}
                {histo && schema && schema.columnIndex(meta.cid) != null ? (
                  <NumericColumnHistogram
                    histData={histo}
                    colType={schema.columnType(meta.cid)}
                    onHistogramBrushRange={onHistogramBrushRange}
                    onHistogramBrushFilter={onHistogramBrushFilter}
                    width={ci.size - 1}
                    height={HISTOGRAM_HEIGHT - 1}
                    barColor={meta.coloring?.bar}
                  />
                ) : null}
              </div>
            );
          })
        : null,
    [
      showHistograms,
      colItems,
      frozenCount,
      columns,
      histoMap,
      schema,
      onHistogramBrushRange,
      onHistogramBrushFilter,
    ]
  );

  // ------------------------------------------------------------------ rows

  // Rows are keyed by "slot" (index modulo the number of rows rendered), so
  // that scrolling reuses their elements rather than creating new ones.
  const slots = rowItems.length;
  const rows = rowItems.map((vi) => {
    const r = vi.index;
    const inSel = selRange != null && r >= selRange.r0 && r <= selRange.r1;
    return (
      <GridRow
        key={r % slots}
        rowIndex={r}
        item={dataView ? dataView.getItem(r) : null}
        columns={columns}
        colItems={colItems}
        totalWidth={totalWidth}
        frozenCount={frozenCount}
        isPivoted={!!isPivoted}
        countColumn={pivotCountColumn}
        labelColoring={labelColoring}
        pivotText={pivotText}
        selFrom={inSel ? selRange!.c0 : -1}
        selTo={inSel ? selRange!.c1 : -1}
        focusCol={selection && selection.focus.row === r ? selection.focus.col : -1}
      />
    );
  });
  // The rows are positioned by applyRowsOffset(), after each render and on
  // every scroll (see rowsRef):
  firstRowStartRef.current = rowItems.length > 0 ? rowItems[0].start : 0;

  const physH = ss.physicalHeight(geometry);
  const lm = showLoadingModal ? <LoadingOverlay embedded={embedded} /> : null;

  return (
    <div className="gridPaneOuter">
      <div className="gridPaneInner">
        {dataView ? (
          <div
            ref={rootRef}
            className={"tad-grid" + (scrolledX ? " tad-grid-scrolled-x" : "")}
            role="grid"
            aria-rowcount={rowCount + 1}
            aria-colcount={columns.length}
            aria-multiselectable={true}
            tabIndex={0}
            onKeyDown={handleKeyDown}
          >
            <div
              ref={scrollerRef}
              className="tad-grid-scroller"
              onScroll={handleScroll}
              onMouseOver={showCutOffText}
            >
              <div
                className="tad-grid-sizer"
                style={{ width: totalWidth, height: headerHeight + physH }}
              >
                <div className="tad-grid-header" style={{ width: totalWidth }}>
                  <div
                    role="row"
                    aria-rowindex={1}
                    className="tad-grid-header-row"
                    style={stacked ? { height: HEADER_HEIGHT * stackRows } : undefined}
                  >
                    {headerCells}
                  </div>
                  {groupCells ? <div className="tad-grid-header-groups">{groupCells}</div> : null}
                  {histogramCells ? (
                    <div className="tad-grid-histogram-row">{histogramCells}</div>
                  ) : null}
                </div>
                <div
                  ref={bodyRef}
                  className="tad-grid-body"
                  style={{
                    top: headerHeight,
                    width: totalWidth,
                    height: Math.min(bodyHeight, physH),
                  }}
                  onPointerDown={handleBodyPointerDown}
                  onPointerMove={handleBodyPointerMove}
                  onPointerUp={handleBodyPointerUp}
                  onPointerCancel={handleBodyPointerCancel}
                  onPointerOver={handleBodyPointerOver}
                  onClick={handleBodyClick}
                >
                  <div ref={rowsRef} className="tad-grid-rows">
                    {rows}
                  </div>
                </div>
              </div>
            </div>
            {dropX != null ? (
              <div className="tad-grid-drop-indicator" style={{ left: dropX }} />
            ) : null}
          </div>
        ) : null}
      </div>
      {lm}
    </div>
  );
};
