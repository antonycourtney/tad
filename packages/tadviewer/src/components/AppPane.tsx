import * as React from "react";
import { default as ReactDefault, useEffect, useRef } from "react";
import { GridPane, OpenURLFn } from "./GridPane";
import { FilterBar } from "./ui/FilterBar";
import { ViewSidebar } from "./ui/ViewSidebar";
import { ActivityBar } from "./ui/ActivityBar";
import { DataSourceHost, DataSourcePanel } from "./ui/DataSourcePanel";
import { Toast } from "./ui/Toast";
import { FormulaBar } from "./ui/FormulaBar";
import {
  ErrorDialog,
  ExportDialog,
  ExportProgressDialog,
  LoadingOverlay,
  OpenLocationDialog,
  OpenTableDialog,
} from "./ui/Dialogs";
import * as actions from "../actions";
import { AppState, ExportFormat, ParquetExportOptions } from "../AppState";
import * as oneref from "oneref";
import { mutableGet, StateRef } from "oneref";
import { DataSourcePath, FilterExp, ReltabConnection, resolvePath } from "reltab";
import { useDeepCompareEffect } from "use-deep-compare";
import { Timer } from "../Timer";
import { SimpleClipboard } from "./SimpleClipboard";
import { CellClickData } from "./CellClickData";
import { SelectionChangeData } from "./SelectionChangeData";
import { listedView } from "../ViewState";
import type { ExportWhat } from "../viewExport";
import { followSystemAppearance } from "../colorScheme";
/**
 * top level application pane
 */

export type NewWindowFn = (
  path: DataSourcePath,
  stateRef: StateRef<AppState>
) => void;

export interface AppPaneBaseProps {
  newWindow: NewWindowFn;
  openURL: OpenURLFn;
  showDataSources?: boolean;
  clipboard: SimpleClipboard;
  embedded: boolean;
  rightFooterSlot?: JSX.Element;
  onFilter?: (filterExp: FilterExp) => void;
  onBrowseExportPath?: (exportFormat: ExportFormat) => void;
  onExportFile?: (
    exportFormat: ExportFormat,
    exportPath: string,
    parquetExportOptions: ParquetExportOptions,
    /** The filtered rows, or the view as shown (#144). */
    what: ExportWhat
  ) => void;
  onCellClick?: (cell: CellClickData) => void;
  onSelectionChange?: (data: SelectionChangeData) => void;
  /** Adds and removes data sources (S3 connections); without it, Data sources can't. */
  dataSourceHost?: DataSourceHost;
  /** Opens an address from File › Open Location (an S3 or web address, or a path); without it, there's no such dialog. */
  onOpenLocation?: (location: string) => void;
}

export type AppPaneProps = AppPaneBaseProps & oneref.StateRefProps<AppState>;

const handleViewConfirmDialogReplace = async (stateRef: StateRef<AppState>) => {
  const appState = mutableGet(stateRef);
  actions.setViewConfirmDialogOpen(false, null, stateRef);
  actions.replaceView(appState.viewConfirmSourcePath!, stateRef);
};

const handleViewConfirmDialogNewWindow = (
  newWindow: NewWindowFn,
  stateRef: StateRef<AppState>
) => {
  const appState = mutableGet(stateRef);
  actions.setViewConfirmDialogOpen(false, null, stateRef);
  newWindow(appState.viewConfirmSourcePath!, stateRef);
};

const handleViewConfirmDialogClose = (stateRef: StateRef<AppState>) => {
  actions.setViewConfirmDialogOpen(false, null, stateRef);
};

async function setTitleFromDSPath(
  rtc: ReltabConnection,
  dsPath: DataSourcePath
) {
  const node = await resolvePath(rtc, dsPath);
  const title = "Tad - " + node.displayName;
  document.title = title;
}

function timerShowModal(timer: Timer): boolean {
  return timer.running && timer.elapsed > 500;
}

export const AppPane: React.FunctionComponent<AppPaneProps> = ({
  newWindow,
  appState,
  stateRef,
  clipboard,
  showDataSources: rawShowDataSources,
  openURL,
  embedded,
  rightFooterSlot,
  onFilter,
  onBrowseExportPath,
  onExportFile,
  onCellClick,
  onSelectionChange,
  dataSourceHost,
  onOpenLocation,
}: AppPaneProps) => {
  const { activity } = appState;
  const dataSourceExpanded = activity === "DataSource";
  const pivotPropsExpanded = activity === "Pivot";
  let mainContents: JSX.Element | null = null;
  const showDataSources =
    rawShowDataSources === undefined ? true : rawShowDataSources;

  const { rtc, viewState } = appState;

  let dsPath = viewState?.dsPath;

  // Dark mode follows the system (#159); embedded, the host page decides.
  useEffect(() => {
    if (!embedded) {
      followSystemAppearance();
    }
  }, [embedded]);

  // ⌘Z and ⇧⌘Z (Ctrl+Z, Ctrl+Y) undo and redo changes to the view, except
  // in text fields. Embedded in another app, only while Tad has the focus.
  const paneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target: HTMLElement | Window | null = embedded ? paneRef.current : window;
    if (target == null) {
      return;
    }
    const onKeyDown = (e: Event) => {
      actions.handleUndoKey(e as KeyboardEvent, stateRef);
    };
    target.addEventListener("keydown", onKeyDown);
    return () => target.removeEventListener("keydown", onKeyDown);
  }, [embedded, stateRef]);

  useDeepCompareEffect(() => {
    if (rtc && dsPath) {
      setTitleFromDSPath(rtc, dsPath);
    }
  }, [dsPath]);

  let centerPane: JSX.Element | null;

  // We should probably make pivot sidebar deal better with an empty table, but...
  let pivotSidebar: JSX.Element | null;

  if (
    appState.initialized &&
    viewState !== null &&
    viewState.dataView !== null
  ) {
    pivotSidebar = (
      <ViewSidebar expanded={pivotPropsExpanded} viewState={listedView(viewState)} stateRef={stateRef} />
    );
    const loadingModal =
      timerShowModal(appState.appLoadingTimer) ||
      timerShowModal(viewState.loadingTimer) ? (
        <LoadingOverlay embedded={embedded} />
      ) : null;
    centerPane = (
      <div className="center-app-pane tui-center">
        {loadingModal}
        <FormulaBar viewState={viewState} stateRef={stateRef} />
        <GridPane
          appState={appState}
          viewState={appState.viewState}
          stateRef={stateRef}
          clipboard={clipboard}
          openURL={openURL}
          embedded={embedded}
          onCellClick={onCellClick}
          onSelectionChange={onSelectionChange}
        />
        <Toast toast={appState.toast} stateRef={stateRef} />
        <FilterBar
          appState={appState}
          stateRef={stateRef}
          rightFooterSlot={rightFooterSlot}
          onFilter={onFilter}
        />
      </div>
    );
  } else {
    pivotSidebar = null;
    centerPane = timerShowModal(appState.appLoadingTimer) ? (
      <LoadingOverlay embedded={embedded} />
    ) : null;
  }
  const dataSourceSidebar = !showDataSources ? null : (
    <DataSourcePanel
      expanded={dataSourceExpanded}
      stateRef={stateRef}
      openPath={viewState?.dsPath ?? null}
      host={dataSourceHost}
      onOpenLocation={onOpenLocation ? () => actions.setOpenLocationDialogOpen(true, stateRef) : undefined}
    />
  );
  mainContents = (
    <div className="container-fluid full-height main-container tad-app-pane" ref={paneRef}>
      <ActivityBar activity={activity} showDataSources={showDataSources} stateRef={stateRef} />
      {dataSourceSidebar}
      {pivotSidebar}
      {centerPane}
      <ExportDialog
        appState={appState}
        stateRef={stateRef}
        onBrowseExportPath={onBrowseExportPath}
        onExportFile={onExportFile}
      />
      <ExportProgressDialog appState={appState} stateRef={stateRef} />
      <OpenTableDialog
        open={appState.viewConfirmDialogOpen}
        onReplace={() => handleViewConfirmDialogReplace(stateRef)}
        onNewWindow={() => handleViewConfirmDialogNewWindow(newWindow, stateRef)}
        onCancel={() => handleViewConfirmDialogClose(stateRef)}
      />
      {onOpenLocation ? (
        <OpenLocationDialog
          open={appState.openLocationDialogOpen}
          onOpen={(location) => {
            actions.setOpenLocationDialogOpen(false, stateRef);
            onOpenLocation(location);
          }}
          onCancel={() => actions.setOpenLocationDialogOpen(false, stateRef)}
        />
      ) : null}
      <ErrorDialog error={appState.openError} onClose={() => actions.setOpenError(null, stateRef)} />
    </div>
  );
  return mainContents;
};

// Useful for checking for duplicate React versions
export const tadReact = ReactDefault;
