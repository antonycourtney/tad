/*
 * main module for render process
 */
import "source-map-support/register";
import * as React from "react";
import * as ReactDOM from "react-dom/client";
import OneRef, { mkRef, refContainer, mutableGet, StateRef } from "oneref";
import {
  AppPane,
  AppPaneBaseProps,
  DataSourceHost,
  ExportFormat,
  ParquetExportOptions,
} from "tadviewer";
import { PivotRequester } from "tadviewer";
import { AppState } from "tadviewer";
import { ViewParams, actions } from "tadviewer";
import { COPY_WITH_HEADERS, ExportWhat, webLink, initAppState, openErrorText, openTitle, setNumberLocale, viewExportColumns } from "tadviewer";
import * as reltab from "reltab";
import log from "loglevel";
import { ElectronTransportClient } from "./electronClient";
import * as electron from "electron";
import { ipcRenderer, shell } from "electron";
import { DataSourcePath, DataSourceId, RemoteReltabConnection } from "reltab";
import { OpenParams, TAD_FILE_FORMAT_VERSION } from "./openParams";
import "./app.css";

/** A new version, from the check at launch (app/updater.ts, UpdateNotice). */
interface UpdateNotice {
  version: string;
  notesUrl: string;
  actionLabel: string;
}
// (Listened for from the start, and shown once the window is ready.)
let pendingUpdate: UpdateNotice | null = null;
let showUpdate: ((notice: UpdateNotice) => void) | null = null;
ipcRenderer.on("updateAvailable", (_event, notice: UpdateNotice) => {
  if (showUpdate !== null) {
    showUpdate(notice);
  } else {
    pendingUpdate = notice;
  }
});

const initMainProcess = () => ipcRenderer.invoke("initMain");
const remoteErrorDialog = (title: string, msg: string, fatal = false) => {
  return ipcRenderer.invoke("errorDialog", title, msg, fatal);
};
const newWindowFromDSPath = (
  dsPath: DataSourcePath,
  stateRef: StateRef<AppState>
) => ipcRenderer.invoke("newWindowFromDSPath", dsPath);

// Data sources' S3 connections, kept by the main process (see app/savedSources.ts):
const dataSourceHost: DataSourceHost = {
  awsProfiles: () => ipcRenderer.invoke("awsProfiles"),
  addS3Connection: (spec) => ipcRenderer.invoke("addS3Connection", spec),
  removeDataSource: (sourceId) => ipcRenderer.invoke("removeDataSource", sourceId),
  restoreDataSource: () => ipcRenderer.invoke("restoreDataSource"),
};

type InitInfo = {
  connKey: DataSourceId;
};

let delay = (ms: number) => {
  if (ms > 0) {
    log.log("injecting delay of ", ms, " ms");
  }

  return new Promise((resolve) => setTimeout(resolve, ms));
};

function openParamsDSPath(
  openParams: OpenParams
): [DataSourcePath | null, ViewParams | null] {
  let targetDSPath: DataSourcePath | null;
  let viewParams: ViewParams | null = null;
  switch (openParams.openType) {
    case "fspath":
      const connKey: DataSourceId = {
        providerName: "localfs",
        resourceId: openParams.path,
      };
      targetDSPath = { sourceId: connKey, path: ["."] };
      break;
    case "dspath":
      targetDSPath = openParams.dsPath;
      break;
    case "tad":
      const parsedFileState = JSON.parse(openParams.fileContents!);
      const savedFileState = parsedFileState.contents;
      if (parsedFileState.tadFileFormatVersion > TAD_FILE_FORMAT_VERSION) {
        // Open it anyway: most of it may well load.
        remoteErrorDialog(
          "Saved by a newer version of Tad",
          `${openParams.fileBaseName} was saved by a newer version of Tad, ` +
            "so some of its settings may not load correctly. " +
            "To open it fully, update Tad."
        );
      }
      // attempt to migrate from version 1 format:
      if (parsedFileState.tadFileFormatVersion === 1) {
        const rawTargetPath = savedFileState.targetPath;
        log.info("Found older tad file format, targetPath: ", rawTargetPath);
        const connKey: DataSourceId = {
          providerName: "localfs",
          resourceId: rawTargetPath,
        };
        targetDSPath = { sourceId: connKey, path: ["."] };
      } else {
        targetDSPath = savedFileState.dsPath;
      }
      viewParams = ViewParams.deserialize(
        savedFileState.viewParams,
        parsedFileState.tadFileFormatVersion
      );
      break;
    case "empty":
      targetDSPath = null;
  }
  return [targetDSPath, viewParams];
}

async function openFromOpenParams(
  openParams: OpenParams | undefined,
  stateRef: StateRef<AppState>
) {
  let targetDSPath: DataSourcePath | null = null;
  let viewParams: ViewParams | null = null;

  if (openParams) {
    [targetDSPath, viewParams] = openParamsDSPath(openParams);
    if (targetDSPath !== null) {
      if (
        openParams.openType === "tad" &&
        !(await ipcRenderer.invoke("mayOpenSavedView", openParams.fileBaseName, targetDSPath))
      ) {
        return;
      }
      await actions.openDataSourcePath(
        targetDSPath,
        stateRef,
        viewParams ?? undefined
      );
    }
  }
}
/** What's being opened, for an error's title. */
const openParamsName = (openParams: OpenParams | undefined): string => {
  switch (openParams?.openType) {
    case "fspath":
      return openParams.path;
    case "tad":
      return openParams.fileBaseName;
    case "dspath": {
      const p = openParams.dsPath.path;
      return p.length > 0 ? p[p.length - 1] : "the table";
    }
    default:
      return "the file";
  }
};

// TODO: figure out how to initialize based on saved views or different file / table names
const init = async () => {
  const tStart = performance.now();
  log.setLevel(log.levels.INFO); // debug for more verbosity
  const appState = new AppState();
  const stateRef = mkRef(appState);
  const [App, listenerId] = refContainer<AppState, AppPaneBaseProps>(
    stateRef,
    AppPane
  );

  try {
    await initMainProcess();
    setNumberLocale(await ipcRenderer.invoke("numberLocale"));
    const tconn = new ElectronTransportClient();

    const rtc = new RemoteReltabConnection(tconn);

    var pivotRequester: PivotRequester | undefined | null = null;

    await initAppState(rtc, stateRef);

    // (Only web addresses: see webLink.)
    const openURL = (url: string) => {
      const link = webLink(url);
      if (link !== null) {
        shell.openExternal(link);
      }
    };

    // Electron's clipboard module is no longer available in renderer
    // processes (Electron 44+), so use the standard web Clipboard API:
    const rendererClipboard = {
      writeText: (text: string) => {
        navigator.clipboard.writeText(text).catch((err) => {
          console.error("Error copying to clipboard: ", err);
        });
      },
    };

    const root = ReactDOM.createRoot(document.getElementById("app")!);

    root.render(
      <App
        newWindow={newWindowFromDSPath}
        clipboard={rendererClipboard}
        openURL={openURL}
        embedded={false}
        onBrowseExportPath={(exportFormat: ExportFormat) =>
          ipcRenderer.send("browse-export-path", { exportFormat })
        }
        onExportFile={(
          exportFormat: ExportFormat,
          exportPath: string,
          parquetExportOptions: ParquetExportOptions,
          what: ExportWhat
        ) =>
          ipcRenderer.send("export-file", {
            exportFormat,
            exportPath,
            parquetExportOptions,
            what,
          })
        }
        dataSourceHost={dataSourceHost}
        onOpenLocation={(location: string) => {
          ipcRenderer
            .invoke("locationOpenParams", location)
            .then(({ openParams, error }: { openParams?: OpenParams; error?: string }) => {
              if (error !== undefined) {
                throw new Error(error);
              }
              return openFromOpenParams(openParams, stateRef);
            })
            .catch((err) =>
              actions.setOpenError({ title: openTitle(location), message: openErrorText(err) }, stateRef)
            );
        }}
      />
    );
    const tRender = performance.now();
    log.debug("Time to initial render: ", (tRender - tStart) / 1000, " sec");
    pivotRequester = new PivotRequester(stateRef);

    // A file that doesn't open leaves the window empty: say why, and offer
    // Retry or Close Window (#265, #305).
    const openParams = (window as any).openParams as OpenParams | undefined;
    // An empty window shows Data sources, from which to open something:
    if (openParams === undefined || openParams.openType === "empty") {
      await actions.setActivity("DataSource", stateRef);
    }
    try {
      await openFromOpenParams(openParams, stateRef);
    } catch (err) {
      console.error("renderMain: couldn't open ", openParams, err);
      remoteErrorDialog(openTitle(openParamsName(openParams)), openErrorText(err), true);
    }

    ipcRenderer.on("request-serialize-app-state", (event, req) => {
      const { requestId } = req;
      const curState = mutableGet(stateRef);
      const viewState = curState.viewState;
      const { dsPath } = viewState;
      const viewParamsJS = (viewState.viewParams as any).toJS(); // weird typing issue with immmutable
      const serState = {
        dsPath,
        viewParams: viewParamsJS,
      };
      ipcRenderer.send("response-serialize-app-state", {
        requestId,
        contents: serState,
      });
    });
    ipcRenderer.on("reload-table", () => actions.reloadView(stateRef));
    showUpdate = (notice) =>
      actions.showToast(`Tad ${notice.version} is available`, stateRef, {
        linkLabel: "What's new",
        onLink: () => openURL(notice.notesUrl),
        actionLabel: notice.actionLabel,
        onAction: () => ipcRenderer.invoke("installUpdate", notice.version),
        ms: 30_000,
      });
    if (pendingUpdate !== null) {
      showUpdate(pendingUpdate);
      pendingUpdate = null;
    }
    ipcRenderer.on("edit-copy-with-headers", () => window.dispatchEvent(new CustomEvent(COPY_WITH_HEADERS)));
    ipcRenderer.on("edit-undo", () => actions.editCommand("undo", stateRef));
    ipcRenderer.on("edit-redo", () => actions.editCommand("redo", stateRef));
    ipcRenderer.on("set-show-hidden-cols", (event, val) => {
      actions.setShowHiddenCols(val, stateRef);
    });
    ipcRenderer.on("request-serialize-filter-query", (event, req) => {
      // console.log("got request-serialize-filter-query: ", req);
      const { requestId, what } = req;
      const curState = mutableGet(stateRef);
      const viewState = curState.viewState;
      const queryView = viewState.queryView!;
      // The filtered rows, or the view as shown: the grid's query, and its columns (#144).
      const queryObj =
        what === "view"
          ? { query: queryView.query, filterRowCount: queryView.rowCount, columns: viewExportColumns(viewState) }
          : { query: viewState.baseQuery.filter(viewState.viewParams.filterExp), filterRowCount: queryView.filterRowCount };
      const contents = JSON.stringify(queryObj, null, 2);
      ipcRenderer.send("response-serialize-filter-query", {
        requestId,
        contents,
      });
    });
    ipcRenderer.on("open-export-begin-dialog", (event, req) => {
      const { openState, saveFilename } = req;
      actions.setExportBeginDialogOpen(openState, stateRef);
    });
    ipcRenderer.on("open-export-progress-dialog", (event, req) => {
      const { openState, exportPathBaseName } = req;
      actions.setExportProgressDialogOpen(
        openState,
        exportPathBaseName,
        stateRef
      );
    });
    ipcRenderer.on("close-export-progress-dialog", (event, req) => {
      actions.setExportProgressDialogOpen(false, "", stateRef);
    });
    ipcRenderer.on("set-export-path", (event, req) => {
      const { exportPath } = req;
      actions.setExportPath(exportPath, stateRef);
    });
    ipcRenderer.on("export-progress", (event, req) => {
      const { percentComplete } = req;
      actions.setExportProgress(percentComplete, stateRef);
    });
    ipcRenderer.on("open-location-dialog", () => actions.setOpenLocationDialogOpen(true, stateRef));
    ipcRenderer.on("open-file", (event, req) => {
      const { openParams } = req;
      openFromOpenParams(openParams, stateRef).catch((err) =>
        actions.setOpenError(
          { title: openTitle(openParamsName(openParams)), message: openErrorText(err) },
          stateRef
        )
      );
    });

    document.addEventListener("copy", function (e) {});

    ipcRenderer.send("render-init-complete");
  } catch (e) {
    const err = e as any;
    console.error(
      "renderMain: caught error during initialization: ",
      err.message,
      err.stack
    );
    remoteErrorDialog("Error initializing Tad", err.message, true);
  }
};
init();
