import url from "url";

import os from "os";
import path from "path";
import fsPromises from "fs/promises";
import electron, { BrowserWindow, IpcMainEvent, ipcRenderer } from "electron";
import {
  OpenType,
  OpenFSPath,
  OpenTad,
  OpenParams,
  TAD_FILE_FORMAT_VERSION,
} from "../src/openParams";
const dialog = electron.dialog;
const ipcMain = electron.ipcMain;

import fs from "fs";
import log from "electron-log/main";
import * as fileExport from "./fileExport";
import * as pointerDebug from "./pointerDebug";
import { trustSavedView } from "./savedSources";
import * as staleFrameFix from "./staleFrameFix";
import * as reltab from "reltab";
import {
  DataSourceId,
  DataSourcePath,
  DataSourceProviderName,
  LocalReltabConnection,
  resolvePath,
} from "reltab";
import { dataFileExtensions, isDatabaseFile, isGlobPath, isIPFSPath, isPathList, makePathList } from "reltab-fs";
import { formatFromName } from "reltab-duckdb";

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.

let mainWindows: BrowserWindow[] = [];
let openCount = 0;
let baseX = 0;
let baseY = 0;
const POS_OFFSET = 25; // pixel offset of new windows

// As of Electron 43, open / save dialogs default to the Downloads
// directory and the OS no longer remembers the last directory used,
// so we track it ourselves:
let lastDialogDir: string | undefined = undefined;

const rememberDialogDir = (filePath: string) => {
  if (isPathList(filePath)) {
    lastDialogDir = path.dirname(JSON.parse(filePath)[0]);
  } else if (!isIPFSPath(filePath) && !isGlobPath(filePath)) {
    lastDialogDir = path.dirname(filePath);
  }
};

type InitMap = { [windowId: number]: boolean };
const renderInitMap: InitMap = {};

type InitFnQueue = (() => void)[];
type PostInitMap = { [windowId: number]: InitFnQueue };
const postInitMap: PostInitMap = {};

function isInitialized(windowId: number): boolean {
  const ret = renderInitMap[windowId];
  return ret;
}

function markInitialized(windowId: number): void {
  renderInitMap[windowId] = true;
  const queue = postInitMap[windowId];
  if (queue) {
    for (const entry of queue) {
      entry();
    }
    delete postInitMap[windowId];
  }
}

export function runPostInit(win: BrowserWindow, fn: () => void) {
  if (isInitialized(win.id)) {
    fn();
  } else {
    let queue = postInitMap[win.id];
    if (!queue) {
      queue = [fn];
      postInitMap[win.id] = queue;
    } else {
      queue.push(fn);
    }
  }
}

ipcMain.on("render-init-complete", (event: IpcMainEvent) => {
  markInitialized(event.sender.id);
});

// encode open parameters to pass to render process
// If we're opening a CSV file, we just pass the target path.
// If we're opening a Tad workspace, we read its contents

const encodeFileOpenParams = (targetPath: string): OpenParams => {
  let openParams: OpenParams;

  if (targetPath && path.extname(targetPath) === ".tad") {
    const fileContents = fs.readFileSync(targetPath, "utf8");
    const openTad: OpenTad = {
      openType: "tad",
      fileContents,
      fileBaseName: path.basename(targetPath),
    };
    openParams = openTad;
  } else {
    let openType: OpenType;
    const openFSPath: OpenFSPath = {
      openType: "fspath",
      path: targetPath,
    };
    openParams = openFSPath;
  }

  return openParams;
};

const create = async (openParams: OpenParams): Promise<BrowserWindow> => {
  let winProps = {
    width: 1280,
    height: 980,
    x: 0,
    y: 0,
    // (Before the page paints: the colour of its background, light or dark, #159.)
    backgroundColor: electron.nativeTheme.shouldUseDarkColors ? "#22201e" : "#ffffff",
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      preload: path.join(__dirname, "preload.js"),
      additionalArguments: [`--tadOpenParams=${JSON.stringify(openParams)}`],
    },
  };

  if (openCount > 0) {
    winProps.x = baseX + openCount * POS_OFFSET;
    winProps.y = baseY + openCount * POS_OFFSET;
  }

  const win = new BrowserWindow(winProps);
  staleFrameFix.install();
  if (pointerDebug.enabled()) {
    pointerDebug.watch(win);
  }

  if (openCount === 0) {
    // first window:
    const bounds = win.getBounds();
    baseX = bounds.x;
    baseY = bounds.y;
  } // win.targetPath = targetPath

  const targetUrl = url.format({
    pathname: path.join(__dirname, "index.html"),
    protocol: "file:",
    slashes: true,
  });
  win.loadURL(targetUrl);

  // Open the DevTools.
  win.webContents.openDevTools({
    mode: "bottom",
  });
  win.webContents.closeDevTools();

  // Emitted when the window is closed.
  win.on("closed", function () {
    const idx = mainWindows.indexOf(win);

    if (idx) {
      delete mainWindows[idx];
    }
  });
  mainWindows.push(win);
  openCount += 1;
  return win;
};

export const createFromDSPath = async (
  dsPath: DataSourcePath
): Promise<BrowserWindow> => {
  const openParams: OpenParams = {
    openType: "dspath",
    dsPath,
  };
  return create(openParams);
};

/**
 * Whether the path is a database file (DuckDB or SQLite, by its extension or
 * its first bytes): DuckDB opens both, SQLite files through its sqlite
 * extension.
 * @returns providerName string suitable for use in a DataSourceId, or
 * `null` if not a database file.
 */
function isDbFile(fspath: string): DataSourceProviderName | null {
  return isDatabaseFile(fspath) ? "duckdb" : null;
}

export function fileOpenParams(targetPath: string): OpenParams {
  const providerName = isDbFile(targetPath);
  let openParams: OpenParams;
  if (providerName !== null) {
    const sourceId: DataSourceId = {
      providerName,
      resourceId: targetPath,
    };
    const targetDSPath = { sourceId, path: [] };
    openParams = {
      openType: "dspath",
      dsPath: targetDSPath,
    };
  } else {
    openParams = encodeFileOpenParams(targetPath);
  }
  return openParams;
}

export const createFromFile = async (
  targetPath: string
): Promise<BrowserWindow> => {
  let realTargetPath = targetPath;
  if (!isIPFSPath(targetPath) && !isGlobPath(targetPath) && !isPathList(targetPath)) {
    realTargetPath = await fsPromises.realpath(targetPath);
  }
  rememberDialogDir(realTargetPath);
  const openParams = fileOpenParams(realTargetPath);
  const win = await create(openParams);
  return win;
};

export const openDialog = async (
  dialogType: "openFile" | "openDirectory",
  win?: BrowserWindow
) => {
  const openRet = await dialog.showOpenDialog({
    defaultPath: lastDialogDir,
    properties: dialogType === "openFile" ? ["openFile", "multiSelections"] : [dialogType],
    filters: [
      {
        name: "Data files",
        extensions: dataFileExtensions
          .filter((ext) => !ext.includes("."))
          .concat(["gz", "tad", "duckdb", "ddb", "sqlite", "sqlite3", "db"]),
      },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (openRet.canceled) {
    return;
  }
  let openPaths = openRet.filePaths;
  // Several data files of one kind open as one table (#200); otherwise each
  // in a window of its own:
  if (openPaths && openPaths.length > 1) {
    const formats = new Set(openPaths.map((p) => (isDatabaseFile(p) ? null : formatFromName(p))));
    if (formats.size === 1 && !formats.has(null)) {
      openPaths = [makePathList(openPaths)];
    } else {
      for (const p of openPaths.slice(1)) {
        await createFromFile(p);
      }
    }
  }
  if (openPaths && openPaths.length > 0) {
    const filePath = openPaths[0];
    rememberDialogDir(filePath);
    const openParams = fileOpenParams(filePath);
    if (win && isInitialized(win.id)) {
      win.webContents.send("open-file", {
        openParams,
      });
    } else {
      await createFromFile(filePath);
    }
  }
};

/**
 * File › Open Location: ask for an address in the window (or, with none that
 * can, in a new one). See tadviewer's location.ts for what can be entered.
 */
export const openLocationDialog = async (win?: BrowserWindow) => {
  const target = win && isInitialized(win.id) ? win : await create({ openType: "empty" });
  runPostInit(target, () => target.webContents.send("open-location-dialog"));
};

/** What to open for an address from Open Location, or why it can't be. */
const locationOpenParams = async (location: string): Promise<{ openParams?: OpenParams; error?: string }> => {
  let target = location;
  if (target === "~" || target.startsWith("~/")) {
    target = path.join(os.homedir(), target.slice(1));
  }
  try {
    if (!isIPFSPath(target) && !isGlobPath(target)) {
      target = await fsPromises.realpath(target);
      rememberDialogDir(target);
    }
    return { openParams: fileOpenParams(target) };
  } catch (e) {
    const err = e as any;
    return { error: err?.code === "ENOENT" ? `There's no file at ${target}.` : String(err?.message ?? err) };
  }
};

ipcMain.handle("locationOpenParams", (event, location: string) => locationOpenParams(location));

export const newWindow = async (
  win?: BrowserWindow
): Promise<BrowserWindow> => {
  if (win && isInitialized(win.id)) {
    const appState: any = await getAppState(win);
    const dsPath = appState.dsPath;
    if (dsPath) {
      return createFromDSPath(dsPath);
    }
  }
  return create({ openType: "empty" });
};

let stateRequestId = 100;
let pendingStateRequests: { [key: number]: any } = {}; // handle a response from renderer process by looking up Promise resolver:

const handleResponse = (event: IpcMainEvent, response: any) => {
  const resolve = pendingStateRequests[response.requestId];
  resolve(response.contents); // and clear out entry:

  delete pendingStateRequests[response.requestId];
}; // deal with responses from render process for app state request:

ipcMain.on("response-serialize-app-state", handleResponse);
ipcMain.on("response-serialize-filter-query", handleResponse); // async function to retrieve app state from renderer process:

export const getAppState = async (win: BrowserWindow) => {
  return new Promise((resolve, reject) => {
    const requestId = stateRequestId++;
    pendingStateRequests[requestId] = resolve;
    const windowId = win.id;
    const requestContents = {
      windowId,
      requestId,
    };
    win.webContents.send("request-serialize-app-state", requestContents);
  });
}; // async function to retrieve filter query from renderer process:

/** The query to export: the filtered rows, or (what "view") the view as shown (#144). */
export const getFilterQuery = async (win: BrowserWindow, what: "rows" | "view" = "rows"): Promise<string> => {
  return new Promise((resolve, reject) => {
    const requestId = stateRequestId++;
    pendingStateRequests[requestId] = resolve;
    const requestContents = {
      windowId: win.id,
      requestId,
      what,
    };
    win.webContents.send("request-serialize-filter-query", requestContents);
  });
};
const serialize = (contents: any): string => {
  const versionedObject = {
    tadFileFormatVersion: TAD_FILE_FORMAT_VERSION,
    contents,
  };
  return JSON.stringify(versionedObject, null, 2);
};

export const saveAsDialog = async () => {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) {
    return;
  }
  const fileContents = await getAppState(win);
  const saveFilename = dialog.showSaveDialogSync(win, {
    title: "Save Tad Workspace",
    defaultPath: lastDialogDir,
    filters: [
      {
        name: "Tad Workspace files",
        extensions: ["tad"],
      },
    ],
  });

  if (!saveFilename) {
    // user cancelled save as...
    return;
  }
  rememberDialogDir(saveFilename);

  const saveStr = serialize(fileContents);
  trustSavedView((fileContents as { dsPath: DataSourcePath }).dsPath);
  fs.writeFile(saveFilename, saveStr, (err) => {
    if (err) {
      dialog.showErrorBox("Error saving file: ", err.toString());
    }

    log.info("succesfully saved workspace to ", saveFilename);
  });
};

const browseExportPath = async (
  event: IpcMainEvent,
  browseInfo: any
): Promise<void> => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return;
  }
  const { exportFormat } = browseInfo;

  const fmtFilter = {
    name: `${exportFormat} files`,
    extensions: [exportFormat],
  };

  const exportPath = dialog.showSaveDialogSync(win, {
    title: "Export Filtered Data",
    defaultPath: lastDialogDir,
    filters: [fmtFilter],
  });
  if (exportPath) {
    rememberDialogDir(exportPath);
  }
  win.webContents.send("set-export-path", { exportPath });
};

ipcMain.on("browse-export-path", browseExportPath);

ipcMain.on("export-file", async (event: IpcMainEvent, exportFileReq: any) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return;
  }
  const { exportFormat, exportPath, parquetExportOptions, what } = exportFileReq;
  const queryStr: string = await getFilterQuery(win, what === "view" ? "view" : "rows");
  const req = reltab.deserializeQueryReq(queryStr);
  const { query, filterRowCount, columns } = req;
  const { dsPath } = (await getAppState(win)) as { dsPath: DataSourcePath };
  const source = (await reltab.getConnection(dsPath.sourceId)) as reltab.DbDataSource;
  await fileExport.exportFile(
    win,
    source,
    exportFormat,
    exportPath,
    filterRowCount,
    query,
    parquetExportOptions,
    columns
  );
});

/*
 * Begin the export dialog to export a filtered or unfiltered dataset as
 * either a CSV or Parquet file.
 */
export const beginExport = async (win: BrowserWindow) => {
  const queryStr: string = await getFilterQuery(win);
  const req = reltab.deserializeQueryReq(queryStr);
  const { query, filterRowCount } = req;
  await fileExport.openExportBeginDialog(win, filterRowCount, query);
};
