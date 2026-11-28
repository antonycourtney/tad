import _ from "lodash";
import { mutableGet, StateRef } from "oneref";
import * as React from "react";
import { useRef } from "react";
import * as reltab from "reltab";
import { AppState } from "../AppState";
import { DataRow } from "../PagedDataView";
import { shownParams, shownSchema, ViewState } from "../ViewState";
import { FX_ID } from "../calcColumns";
import * as actions from "../actions";
import * as columnActions from "../columnActions";
import * as colSel from "../columnSelection";
import { ColumnColoring, columnColoring, columnColors } from "../colorScales";
import * as util from "../util";
import { DataGrid, DataGridProps, HeaderPanel } from "./DataGrid";
import { HeaderMenu, HeaderPanelContent } from "./ui/HeaderMenu";
import { newUI } from "../uiImpl";
import { filteredColumns } from "../filterChips";
import { DomDataGrid } from "./DomDataGrid";
import { GlideDataGrid } from "./GlideDataGrid";
import { SimpleClipboard } from "./SimpleClipboard";

import { CellClickData } from "./CellClickData";
import { Cell, ColumnData, SelectionChangeData } from "./SelectionChangeData";

/** The record count column aggtree adds to every view ("Rec", 1 per row). */
const REC_COLUMN = "Rec";

export type OpenURLFn = (url: string) => void;

/*
 * The grid implementation: "dom" (DomDataGrid, the default), or for
 * comparison while it replaces them, "slickgrid" (the SlickGrid DataGrid) or
 * "glide" (Glide Data Grid). Chosen with TAD_GRID in the environment
 * (Electron, where the renderer can read process.env) or localStorage.tadGrid
 * (e.g. the web app).
 */
type GridImpl = "slickgrid" | "glide" | "dom";
const DEFAULT_GRID: GridImpl = "dom";
const gridImpl: GridImpl = (() => {
  const known = (s: string | null | undefined): GridImpl | null =>
    s === "glide" || s === "dom" || s === "slickgrid" ? s : null;
  try {
    if (typeof process !== "undefined") {
      const impl = known(process.env?.TAD_GRID);
      if (impl) {
        return impl;
      }
    }
  } catch (e) {}
  try {
    return known(globalThis.localStorage?.getItem("tadGrid")) ?? DEFAULT_GRID;
  } catch (e) {
    return DEFAULT_GRID;
  }
})();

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

  const getColumnFormatter = React.useCallback(
    (schema: reltab.Schema, cid: string) => viewParams.getColumnFormatter(schema, cid),
    [viewParams]
  );

  const getColumnCssClassName = React.useCallback(
    (schema: reltab.Schema, cid: string) => viewParams.getColumnClassName(schema, cid),
    [viewParams]
  );

  let pivotColumnDisplayName = "";
  if (dataView) {
    const { schema } = dataView;
    const pivotNames = viewParams.vpivots.map((cid) => schema.displayName(cid));
    const leafCid = viewParams.pivotLeafColumn;
    const names = leafCid ? [...pivotNames, schema.displayName(leafCid)] : pivotNames;
    // The new UI titles it as the mock-up does (the header shows a pivot mark):
    pivotColumnDisplayName = newUI ? names.join(" › ") : "Pivot: " + names.join(" > ");
  }

  const showHiddenColumns = viewParams.showHiddenCols;
  const displayColumns = viewParams.displayColumns;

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

      if (columnId === "_pivot") {
        if (item._isLeaf) {
          return;
        }
        const vpivots = viewParams.vpivots;
        const depth = item._depth;
        let path: string[] = [];
        for (let i = 0; i < vpivots.length && i < depth; i++) {
          let pathItem = item["_path" + i];
          path.push(item["_path" + i] as string);
        }
        // log.info("onGridClick: path: ", path);
        if (item._isOpen) {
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
      actions.setColumnOrder(columnIds, stateRef);
    },
    [stateRef]
  );

  const isPivoted = viewParams.vpivots.length > 0;

  const renderHeaderMenu = React.useMemo(
    () =>
      newUI
        ? (column: string, showPanel: (panel: HeaderPanel) => void) => (
            <HeaderMenu
              column={column}
              viewState={viewState}
              stateRef={stateRef}
              showPanel={showPanel}
            />
          )
        : undefined,
    [viewState, stateRef]
  );

  const filtered = React.useMemo(
    () => (newUI ? filteredColumns(viewParams.filterExp, baseSchema) : undefined),
    [viewParams.filterExp, baseSchema]
  );

  // Calculated columns (new UI), and the formula bar's preview:
  const fxPreview = viewState.fxPreview;
  const previewColumn = React.useMemo(
    () =>
      newUI && fxPreview !== null
        ? { id: fxPreview.id, label: fxPreview.schema.displayName(fxPreview.id), menu: fxPreview.id !== FX_ID }
        : undefined,
    [fxPreview]
  );
  const calcErrors = viewState.calcErrors;
  const calcColumn = React.useMemo(() => {
    if (!newUI) {
      return undefined;
    }
    const ids = new Set(viewParams.calcColumns.map((c) => c.id));
    return (cid: string) => (ids.has(cid) && cid !== FX_ID ? { broken: calcErrors[cid] ?? null } : null);
  }, [viewParams.calcColumns, calcErrors]);

  // The new UI shows each pivot row's count of rows (as the mock-up does),
  // from the record count column, while that sums:
  const pivotCountColumn =
    newUI &&
    isPivoted &&
    baseSchema.columns.includes(REC_COLUMN) &&
    viewParams.getAggFn(baseSchema, REC_COLUMN) === "sum"
      ? REC_COLUMN
      : undefined;

  const renderHeaderPanel = React.useMemo(
    () =>
      newUI
        ? (column: string, panel: HeaderPanel, close: () => void) => (
            <HeaderPanelContent
              column={column}
              panel={panel}
              viewState={viewState}
              stateRef={stateRef}
              onClose={close}
            />
          )
        : undefined,
    [viewState, stateRef]
  );

  // The column selection (new UI), shared with the sidebar's list:
  const selectedColumns = newUI ? viewState.colSel.sel : undefined;
  const onSelectColumn = React.useCallback(
    (column: string, how: "toggle" | "run", order: string[]) =>
      columnActions.updateSelection(
        (s) => (how === "toggle" ? colSel.toggleSelected(s, column) : colSel.selectRun(s, column, order)),
        stateRef
      ),
    [stateRef]
  );

  // Colours by value (new UI), from each level's range of values:
  const levelStats = viewState.queryView?.levelStats;
  const columnColoringFor = React.useMemo(() => {
    if (!newUI) {
      return undefined;
    }
    const schema = baseSchema;
    const nPivots = viewParams.vpivots.length;
    const cache = new Map<string, ColumnColoring | null>();
    return (cid: string): ColumnColoring | null => {
      if (!cache.has(cid)) {
        cache.set(
          cid,
          columnColoring(
            columnColors(viewParams, schema, cid),
            cid,
            levelStats,
            nPivots,
            viewParams.getColumnFormatter(schema, cid)
          )
        );
      }
      return cache.get(cid)!;
    };
  }, [viewParams, baseSchema, levelStats]);

  const dataGridProps: DataGridProps = {
    dataView,
    showColumnHistograms,
    histoMap,
    getColumnFormatter,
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
    onSelectColumn: newUI ? onSelectColumn : undefined,
    columnColoring: columnColoringFor,
    previewColumn,
    calcColumn,
    sortKey,
    filteredColumns: filtered,
    pivotCountColumn,
    isPivoted,
    clipboard,
    openURL,
    embedded,
  };

  switch (gridImpl) {
    case "glide":
      return <GlideDataGrid {...dataGridProps} />;
    case "dom":
      return <DomDataGrid {...dataGridProps} />;
    default:
      return <DataGrid {...dataGridProps} />;
  }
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
