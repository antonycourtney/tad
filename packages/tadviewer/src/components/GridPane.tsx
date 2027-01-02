import _ from "lodash";
import { mutableGet, StateRef } from "oneref";
import * as React from "react";
import { useRef } from "react";
import * as reltab from "reltab";
import { hasTimeZone } from "reltab";
import { AppState } from "../AppState";
import { DataRow } from "../PagedDataView";
import { shownParams, shownSchema, ViewState } from "../ViewState";
import { calcInfo, FX_ID } from "../calcColumns";
import { DateFormatOptions, formatDateAs, GRAIN_FORMATS } from "../DateFormatOptions";
import { isoOfDuckDBTime } from "../TimeZoneFormatOptions";
import * as actions from "../actions";
import * as columnActions from "../columnActions";
import * as colSel from "../columnSelection";
import {
  ColumnColoring,
  columnColoring,
  columnColors,
  gradientCss,
  RangeOptions,
  subtotalRangeId,
  totalRangeId,
} from "../colorScales";
import { viewStackedHeader } from "../colPivots";
import { ColPivotOptionsPanel } from "./ui/ColPivotOptions";
import { labelColumns, RowLabelsPanel } from "./ui/RowLabels";
import * as util from "../util";
import { DataGridProps, HeaderPanel, OpenURLFn } from "./gridTypes";
import { HeaderMenu, HeaderPanelContent } from "./ui/HeaderMenu";
import { filteredColumns } from "../filterChips";
import { DomDataGrid } from "./DomDataGrid";
import { SimpleClipboard } from "./SimpleClipboard";

import { CellClickData } from "./CellClickData";
import { Cell, ColumnData, SelectionChangeData } from "./SelectionChangeData";
import * as aggtree from "aggtree";

import { NumFormatOptions } from "../NumFormatOptions";

/** How a % change from the previous key shows: 12.5%. */
const PCT_CHANGE_FORMAT = new NumFormatOptions({ percent: true, decimalPlaces: 1 });

export type { OpenURLFn } from "./gridTypes";

export interface GridPaneProps {
  appState: AppState;
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  clipboard: SimpleClipboard;
  openURL: OpenURLFn;
  embedded: boolean;
  onCellClick?: (cell: CellClickData) => void;
  onSelectionChange?: (data: SelectionChangeData) => void;
}

// GridPaneInternal the un-memoized GridPane component
const GridPaneInternal: React.FunctionComponent<GridPaneProps> = ({
  appState,
  viewState,
  stateRef,
  clipboard,
  openURL,
  embedded,
  onCellClick,
  onSelectionChange,
}) => {
  const viewStateRef = useRef<ViewState>(viewState);

  viewStateRef.current = viewState;

  // Only show loading modal if we've been loading more than 500 ms
  const lt = viewState.loadingTimer;
  const showLoadingModal = lt.running && lt.elapsed > 500;

  // The view as the grid shows it: with the formula bar's preview column.
  const { dataView } = viewState;
  const viewParams = shownParams(viewState);
  const baseSchema = shownSchema(viewState);
  const { showColumnHistograms } = viewParams;
  const histoMap = viewState.queryView?.histoMap;

  // A column pivot: the columns the last query spread, and their stacked
  // header. Each spread column shows its value as the value would be.
  const spread = viewState.queryView?.spread ?? null;
  const stacked = React.useMemo(
    () => (spread === null ? null : viewStackedHeader(spread, viewParams, baseSchema)),
    [spread, viewParams, baseSchema]
  );

  // A value shown as the % change from the previous key (phase 6): its key
  // and subtotal columns are percentages, whatever the value's format.
  const pctChange = React.useMemo(
    () =>
      new Set(
        (spread?.columns ?? [])
          .filter((sc) => sc.kind !== "tot" && viewParams.showAs(sc.value) === "pctChange")
          .map((sc) => sc.id)
      ),
    [spread, viewParams]
  );
  const getColumnFormatter = React.useCallback(
    (schema: reltab.Schema, cid: string) => {
      if (pctChange.has(cid)) {
        return PCT_CHANGE_FORMAT.getFormatter("real");
      }
      const v = stacked?.valueOf[cid];
      return v !== undefined
        ? viewParams.getColumnFormatter(baseSchema, v)
        : viewParams.getColumnFormatter(schema, cid, baseSchema);
    },
    [viewParams, stacked, baseSchema, pctChange]
  );
  const getColumnLinker = React.useCallback(
    (schema: reltab.Schema, cid: string) => {
      const v = stacked?.valueOf[cid];
      return v !== undefined ? viewParams.getColumnLinker(baseSchema, v) : viewParams.getColumnLinker(schema, cid);
    },
    [viewParams, stacked, baseSchema]
  );

  const getColumnCssClassName = React.useCallback(
    (schema: reltab.Schema, cid: string) => {
      const v = stacked?.valueOf[cid];
      return v !== undefined
        ? viewParams.getColumnClassName(baseSchema, v)
        : viewParams.getColumnClassName(schema, cid, baseSchema);
    },
    [viewParams, stacked, baseSchema]
  );

  let pivotColumnDisplayName = "";
  if (dataView) {
    const { schema } = dataView;
    const pivotNames = viewParams.vpivots.map((cid) => schema.displayName(cid));
    const leafCid = viewParams.pivotLeafColumn;
    const names = leafCid ? [...pivotNames, schema.displayName(leafCid)] : pivotNames;
    // Titled as the mock-up does (the header shows a pivot mark):
    pivotColumnDisplayName = names.length > 0 ? names.join(" › ") : "All rows";
  }

  const showHiddenColumns = viewParams.showHiddenCols;
  // With a column pivot, the spread's columns come first, then the shown
  // columns that aren't in it (as in the mock-up):
  const displayColumns = React.useMemo(() => {
    if (spread === null) {
      return viewParams.displayColumns;
    }
    const inSpread = new Set([...spread.colPivot, ...spread.values]);
    return [
      ...spread.columns.map((sc) => sc.id),
      ...viewParams.displayColumns.filter((c) => !inSpread.has(c)),
    ];
  }, [spread, viewParams.displayColumns]);
  const colPivotTitle = spread !== null ? spread.colPivot.map((c) => baseSchema.displayName(c)).join(" › ") : undefined;
  const renderColPivotOptions = React.useMemo(
    () =>
      spread !== null
        ? (close: () => void) => (
            <ColPivotOptionsPanel viewState={viewState} stateRef={stateRef} spread={spread} onClose={close} />
          )
        : undefined,
    [spread, viewState, stateRef]
  );

  // The pivot column's Row labels popover (new UI, with row pivots), and what
  // its header says of the labels' colours: a "by" tag for each source, and a legend.
  const renderRowLabelOptions = React.useMemo(
    () =>
      viewParams.vpivots.length > 0
        ? (close: () => void) => <RowLabelsPanel viewState={viewState} stateRef={stateRef} onClose={close} />
        : undefined,
    [viewParams.vpivots, viewState, stateRef]
  );
  const labelHeader = React.useMemo(() => {
    if (viewParams.vpivots.length === 0) {
      return undefined;
    }
    const colored = labelColumns(viewParams.vpivots, viewParams.pivotLeafColumn).flatMap((c) => {
      const spec = baseSchema.columnIndex(c) != null ? columnColors(viewParams, baseSchema, c) : null;
      return spec !== null ? [{ c, spec, src: spec.by ?? c }] : [];
    });
    if (colored.length === 0) {
      return undefined;
    }
    const srcs = _.uniq(colored.map((x) => x.src));
    const hidden = (c: string) => !viewParams.displayColumns.includes(c) && !viewParams.values.includes(c);
    return {
      tags: srcs.map((src) => {
        const of = colored.filter((x) => x.src === src).map((x) => baseSchema.displayName(x.c));
        return {
          by: baseSchema.displayName(src),
          title:
            `The ${of.join(" and ")} labels are colored by ${baseSchema.displayName(src)}` +
            (hidden(src) ? " (hidden as a column)" : "") +
            ". Each level has its own range" +
            (viewParams.colPivot.length > 0 ? ", for each row as a whole" : "") +
            ". Hover a label for its value",
        };
      }),
      gradient: gradientCss(colored[0].spec.palette, colored[0].spec.reversed),
      legendTitle: `Labels colored by ${srcs.map((c) => baseSchema.displayName(c)).join(" and ")}. Each level has its own range.`,
    };
  }, [viewParams, baseSchema]);

  const onViewportChanged = React.useCallback(
    (top: number, bottom: number) => {
      actions.updateViewport(top, bottom, stateRef);
    },
    [stateRef]
  );

  const onHistogramBrushRange = React.useCallback(
    (cid: string, range: [number, number] | null) => {
      actions.setHistogramBrushRange(cid, range, stateRef);
    },
    [stateRef]
  );

  const onHistogramBrushFilter = React.useCallback(
    (cid: string, range: [number, number] | null) => {
      actions.setHistogramBrushFilter(cid, range, stateRef);
    },
    [stateRef]
  );

  const onSetSortKey = React.useCallback(
    (sortKey: [string, boolean][]) => {
      actions.setSortKey(sortKey, stateRef);
    },
    [stateRef]
  );
  const sortKey = viewParams.sortKey;

  const onGridSelectionChange = React.useCallback(
    (anchor: Cell, focus: Cell, columns: string[], items: any[][]) => {
      const appState = mutableGet(stateRef);
      const { viewState } = appState;
      if (onSelectionChange) {
        const columnData: ColumnData[] = columns.map((column) => ({
          ...viewState?.baseSchema.columnMetadata[column],
          columnId: column,
        }));
        onSelectionChange({
          selectedGridItems: items,
          columns: columnData,
          gridAnchor: anchor,
          gridFocus: focus,
        });
      }
    },
    []
  );

  const onGridClick = React.useCallback(
    (
      row: number,
      column: number,
      item: DataRow,
      columnId: string,
      cellVal: any
    ) => {
      const appState = mutableGet(stateRef);
      const { viewState } = appState;
      const { viewParams, dataView } = viewState;
      // log.info("onGridClick: item: ", item);

      if (onCellClick) {
        const columnData =
          viewState?.baseSchema.columnMetadata[columnId] ?? null;
        onCellClick({
          value: cellVal,
          column: { ...columnData, columnId },
          cell: { row, col: column },
        });
      }

      if (columnId === "_tad_pivot") {
        // (The totals row doesn't open or close.)
        if (item._tad_isLeaf || item._tad_depth === 0) {
          return;
        }
        const vpivots = viewParams.vpivots;
        const depth = item._tad_depth;
        let path: string[] = [];
        for (let i = 0; i < vpivots.length && i < depth; i++) {
          let pathItem = item["_tad_path" + i];
          path.push(item["_tad_path" + i] as string);
        }
        // log.info("onGridClick: path: ", path);
        if (item._tad_isOpen) {
          actions.closePath(path, stateRef);
        } else {
          actions.openPath(path, stateRef);
        }
      } else {
        if (dataView?.schema.columnIndex(columnId)) {
          const ch = viewParams.getClickHandler(dataView.schema, columnId);
          ch({ openURL }, row, column, cellVal);
        }
      }
    },
    [stateRef]
  );

  const onSetColumnOrder = React.useCallback(
    (columnIds: string[]) => {
      const sp = mutableGet(stateRef).viewState?.queryView?.spread;
      if (sp) {
        // The grid's own columns move among themselves; the column pivot's
        // columns and values keep their places in the list.
        const spreadIds = new Set(sp.columns.map((sc) => sc.id));
        const inSpread = new Set([...sp.colPivot, ...sp.values]);
        const moved = columnIds.filter((c) => !spreadIds.has(c));
        const shown = mutableGet(stateRef).viewState.viewParams.displayColumns;
        let i = 0;
        actions.setColumnOrder(
          shown.map((c) => (inSpread.has(c) ? c : moved[i++] ?? c)),
          stateRef
        );
        return;
      }
      actions.setColumnOrder(columnIds, stateRef);
    },
    [stateRef]
  );

  const isPivoted = viewParams.vpivots.length > 0 || spread !== null;

  const renderHeaderMenu = React.useMemo(
    () => (column: string, showPanel: (panel: HeaderPanel) => void) => (
      <HeaderMenu column={column} viewState={viewState} stateRef={stateRef} showPanel={showPanel} />
    ),
    [viewState, stateRef]
  );

  const filtered = React.useMemo(
    () => filteredColumns(viewParams.filterExp, baseSchema),
    [viewParams.filterExp, baseSchema]
  );

  // Calculated columns, and the formula bar's preview:
  const fxPreview = viewState.fxPreview;
  const previewColumn = React.useMemo(
    () =>
      fxPreview !== null
        ? { id: fxPreview.id, label: fxPreview.schema.displayName(fxPreview.id), menu: fxPreview.id !== FX_ID }
        : undefined,
    [fxPreview]
  );
  const calcErrors = viewState.calcErrors;
  const calcColumn = React.useMemo(() => {
    const ids = new Set(viewParams.calcColumns.map((c) => c.id));
    return (cid: string) => (ids.has(cid) && cid !== FX_ID ? { broken: calcErrors[cid] ?? null } : null);
  }, [viewParams.calcColumns, calcErrors]);

  // Each pivot row shows its count of rows (as the mock-up does), from the
  // record count column, while that sums:
  const pivotCountColumn =
    isPivoted && viewState.recordCount && viewParams.getAggFn(baseSchema, aggtree.recordCountColumn) === "sum"
      ? aggtree.recordCountColumn
      : undefined;

  const renderHeaderPanel = React.useMemo(
    () => (column: string, panel: HeaderPanel, close: () => void) => (
      <HeaderPanelContent column={column} panel={panel} viewState={viewState} stateRef={stateRef} onClose={close} />
    ),
    [viewState, stateRef]
  );

  // The column selection, shared with the sidebar's list:
  const selectedColumns = viewState.colSel.sel;
  const onSelectColumn = React.useCallback(
    (column: string, how: "toggle" | "run", order: string[]) =>
      columnActions.updateSelection(
        (s) => (how === "toggle" ? colSel.toggleSelected(s, column) : colSel.selectRun(s, column, order)),
        stateRef
      ),
    [stateRef]
  );

  // Colours by value, from each level's range of values:
  const levelStats = viewState.queryView?.levelStats;
  const colorings = React.useMemo(() => {
    const schema = baseSchema;
    const nPivots = viewParams.vpivots.length;
    const cache = new Map<string, ColumnColoring | null>();
    const shown = new Set(displayColumns);
    // Column cid's colouring, on the ranges under rangeId (see columnColoring):
    const coloringOf = (cid: string, opts: RangeOptions = {}): ColumnColoring | null => {
      const key = JSON.stringify([cid, opts]);
      if (!cache.has(key)) {
        const spec = columnColors(viewParams, schema, cid);
        const src = spec?.by ?? cid;
        cache.set(
          key,
          columnColoring(
            spec,
            cid,
            levelStats,
            nPivots,
            viewParams.getColumnFormatter(schema, src),
            spec?.by != null && !shown.has(spec.by) && !(spread?.values.includes(spec.by) ?? false),
            opts
          )
        );
      }
      return cache.get(key)!;
    };
    const spreadKind = new Map(spread?.columns.map((sc) => [sc.id, sc]) ?? []);
    // A grid column's colouring. A column pivot's columns are coloured as
    // their value, each kind on ranges of its own: the keys (one range for
    // them all), each level of subtotals, and the totals. The totals row's
    // keys and subtotals are coloured across the row; its total, alone, isn't.
    const column = (cid0: string): ColumnColoring | null => {
      const value = stacked?.valueOf[cid0];
      if (value === undefined) {
        return coloringOf(cid0);
      }
      const sc = spreadKind.get(cid0);
      const kind = sc?.kind ?? "tot";
      const c = coloringOf(
        value,
        kind === "key"
          ? { totalRow: true }
          : kind === "sub"
          ? { rangeId: subtotalRangeId(value, sc!.key.length), totalRow: true }
          : { rangeId: totalRangeId(value) }
      );
      if (c === null || c.by === null) {
        return c;
      }
      // Coloured by another column: by that column's for the same key (a total, by the source itself).
      if (kind === "tot") {
        return c;
      }
      const source = spread?.sourceOf[cid0];
      return source === undefined ? null : { ...c, source };
    };
    // The pivot column's labels, at a depth: coloured as the pivoted column
    // they show is (a leaf row's, as the leaf label column), on its ranges.
    // By their own values (a number pivot), every level takes the leaf rows'
    // range, which is of the keys. Under a column pivot, a label shows its
    // row as a whole, as the Total column does.
    const label = (depth: number, isLeaf: boolean): ColumnColoring | null => {
      const cid = isLeaf ? viewParams.pivotLeafColumn : viewParams.vpivots[depth - 1];
      if (cid == null || schema.columnIndex(cid) == null) {
        return null;
      }
      const spec = columnColors(viewParams, schema, cid);
      return coloringOf(cid, spec !== null && spec.by === null && !isLeaf ? { fixedDepth: nPivots + 1 } : {});
    };
    return { column, label };
  }, [viewParams, baseSchema, levelStats, stacked, spread, displayColumns]);

  // A pivot row's label in its column's format (#268): the keys come as
  // text. A real number's key is formatted (its text can be
  // 0.30000000000000004); an integer's only when the column has a format of
  // its own (a year stays 2024, not 2,024); a date's as the column shows
  // dates. Other keys stay as they are.
  const pivotLabel = React.useMemo(() => {
    const formatters = new Map<string, (key: string) => string>();
    const formatterFor = (cid: string): ((key: string) => string) => {
      let f = formatters.get(cid);
      if (f === undefined) {
        const kind = baseSchema.columnType(cid).kind;
        const own = viewParams.columnFormats.has(cid);
        const fmt = viewParams.getColumnFormatter(baseSchema, cid, baseSchema);
        const isNumber = (key: string) => /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(key);
        f = (key: string) => {
          let v: unknown;
          if (kind === "real" || (kind === "integer" && own)) {
            if (!isNumber(key) || (kind === "integer" && key.replace("-", "").length > 15)) {
              return key;
            }
            v = Number(key);
          } else if (kind === "date") {
            v = key;
          } else if (kind === "timestamp" && viewParams.isDatePeriod(cid)) {
            // (A month's key is its first day, at 00:00:00.)
            const calc = viewParams.calcColumns.find((c) => c.id === cid)!;
            const f = viewParams.columnFormats.get(cid);
            return formatDateAs(key, f instanceof DateFormatOptions ? f.dateFormat : GRAIN_FORMATS[calcInfo(calc.sql).grain!][0]);
          } else if (kind === "timestamp" && hasTimeZone(baseSchema.columnType(cid))) {
            v = isoOfDuckDBTime(key);
            if (v === null) {
              return key;
            }
          } else {
            return key;
          }
          const out = fmt(v);
          return out == null || out === "" ? key : String(out);
        };
        formatters.set(cid, f);
      }
      return f;
    };
    return (depth: number, isLeaf: boolean, key: unknown): string => {
      if (key == null) {
        return "";
      }
      const cid = isLeaf ? viewParams.pivotLeafColumn : viewParams.vpivots[depth - 1];
      return cid != null && baseSchema.columnIndex(cid) != null ? formatterFor(cid)(String(key)) : String(key);
    };
  }, [viewParams, baseSchema]);

  const dataGridProps: DataGridProps = {
    dataView,
    showColumnHistograms,
    histoMap,
    getColumnFormatter,
    getColumnLinker,
    getColumnCssClassName,
    pivotColumnDisplayName,
    showLoadingModal,
    showHiddenColumns,
    displayColumns,
    onViewportChanged,
    onHistogramBrushRange,
    onHistogramBrushFilter,
    onSetSortKey,
    onGridClick,
    onGridSelectionChange,
    onSetColumnOrder,
    renderHeaderMenu,
    renderHeaderPanel,
    selectedColumns,
    onSelectColumn,
    columnColoring: colorings?.column,
    labelColoring: colorings?.label,
    pivotLabel,
    labelHeader,
    renderRowLabelOptions,
    previewColumn,
    calcColumn,
    stacked,
    colPivotTitle,
    renderColPivotOptions,
    sortKey,
    filteredColumns: filtered,
    pivotCountColumn,
    isPivoted,
    clipboard,
    openURL,
    embedded,
  };

  return <DomDataGrid {...dataGridProps} />;
};

// TODO: It might be better to move this memoization down a level into DataGrid,
// but we'll leave it here for now
const gridPanePropsEqual = (oldProps: any, nextProps: any): boolean => {
  const viewState = oldProps.viewState;
  const nextViewState = nextProps.viewState;
  const omitPred = (val: any, key: string, obj: Object) =>
    key.startsWith("viewport");
  // N.B.: We use toObject rather than toJS because we only want a
  // shallow conversion
  const vs = _.omitBy(viewState.toObject(), omitPred);
  const nvs = _.omitBy(nextViewState.toObject(), omitPred);
  const ret =
    util.shallowEqual(vs, nvs) &&
    oldProps.appState.showColumnHistograms ===
      nextProps.appState.showColumnHistograms;
  return ret;
};

export const GridPane = React.memo(GridPaneInternal, gridPanePropsEqual);
