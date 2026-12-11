import "source-map-support/register";
import commandLineArgs, {
  CommandLineOptions,
  ParseOptions,
} from "command-line-args";
import getUsage from "command-line-usage";
import log from "electron-log/main";
import * as logLevel from "loglevel";
import * as reltab from "reltab";
import * as reltabDuckDB from "reltab-duckdb";
import "reltab-duckdb";
import * as reltabFS from "reltab-fs";
import "reltab-fs";
import * as setup from "./setup";
import * as quickStart from "./quickStart";
import { saveStdin, wantsStdin, withStdinFile } from "./stdinFile";
import * as appMenu from "./appMenu";
import * as appWindow from "./appWindow";
import * as updater from "./updater";
import electron, { BrowserWindow, contextBridge, ipcMain } from "electron";
import fs from "fs";

const dialog = electron.dialog;
const app = electron.app;

/** Whether a URL is an http or https address. */
const isWebAddress = (url: string): boolean => {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "";
  } catch {
    return false;
  }
};

// Testing hook: use a separate user data directory. This also gives the app
// its own single instance lock, so that tests don't hand their files to an
// already running Tad (the dev and packaged apps share a user data directory
// on macOS).
if (process.env.TAD_USER_DATA_DIR) {
  app.setPath("userData", process.env.TAD_USER_DATA_DIR);
}

import path from "path";
import { fileURLToPath } from "url";

import pkgInfo from "../package.json";
import {
  DataSourceId,
  EvalQueryOptions,
  TransportServer,
  serverInit,
  DataSourcePath,
  DbDataSource,
} from "reltab";
import { isIPFSPath } from "reltab-fs";

require("console.table"); // Can insert delay in promise chain by:
// delay(amount).then(() => ...)

let delay = (ms: number) => {
  if (ms > 0) {
    log.log("injecting delay of ", ms, " ms");
  }

  return new Promise((resolve) => setTimeout(resolve, ms));
};

class ElectronTransportServer implements TransportServer {
  registerInvokeHandler(
    functionName: string,
    handler: (req: any) => Promise<any>
  ): void {
    // TODO: catch exceptions and map into a serializable failure
    ipcMain.handle(functionName, async (event, req) => handler(req));
  }
}

/*
 * main process initialization
 *
 * invoked via electron remote
 *
 */

let mainInitialized = false;

const initMainAsync = async (options: any): Promise<void> => {
  if (mainInitialized) {
    return;
  }
  let rtOptions: any = {};

  if (options["show-queries"]) {
    rtOptions.showQueries = true;
    logLevel.setLevel(logLevel.levels.INFO);
    log.info("initMainAsync -- showQueries enabled, set log level to INFO");
  }
  log.debug("initMainAsync: ", options);

  /*
  let rtc: reltabSqlite.SqliteContext;
  let connKey: DataSourceId;

  connKey = {
    providerName: "sqlite",
    resourceId: ":memory:",
  };
  rtc = (await getConnection(connKey)) as reltabSqlite.SqliteContext;
  */
  let connKey: DataSourceId;

  /*
  connKey = {
    providerName: "duckdb",
    resourceId: ":memory:",
  };
  */

  /*
  connKey = {
    providerName: "localfs",
    resourceId: "",
  };
  const rtc = await getConnection(connKey);

  (global as any).appRtc = rtc;
  */
  const ts = new ElectronTransportServer();
  serverInit(ts);

  // With AWS credentials set for Tad, its S3 buckets are under Amazon S3 in
  // Data sources (listed when that's opened: see reltab-fs's s3browse.ts):
  if (process.env.AWS_PROFILE || process.env.AWS_ACCESS_KEY_ID) {
    try {
      await reltab.getConnection({ providerName: "localfs", resourceId: "s3://" });
    } catch (err) {
      log.warn("couldn't add Amazon S3 to the data sources: ", err);
    }
  }

  mainInitialized = true;
};

const newWindowFromDSPath = async (path: DataSourcePath) => {
  await appWindow.createFromDSPath(path);
};

const remotableNewWindowFromDSPath = (
  dsPathStr: string,
  cb: (res: any, err: any) => void
) => {
  const dsPath: DataSourcePath = JSON.parse(dsPathStr) as DataSourcePath;
  newWindowFromDSPath(dsPath)
    .then(() => cb(null, null))
    .catch((err) => cb(err, null));
};

const appInit = (options: any) => {
  // log.log('appInit: ', options)
  ipcMain.handle("initMain", async (event) => initMainAsync(options));
  // The region's locale, for numbers (#175); TAD_NUMBER_LOCALE overrides it (tests):
  ipcMain.handle("numberLocale", () => process.env.TAD_NUMBER_LOCALE || app.getSystemLocale());
  ipcMain.handle("errorDialog", (event, title, msg, fatal) =>
    errorDialog(title, msg, fatal, BrowserWindow.fromWebContents(event.sender))
  );
  ipcMain.handle("newWindowFromDSPath", (event, dsPath) =>
    newWindowFromDSPath(dsPath)
  );
  // Help › About Tad on Windows and Linux, and Tad › About Tad on macOS:
  app.setAboutPanelOptions({
    applicationName: "Tad",
    applicationVersion: app.getVersion(),
    copyright: "Copyright © 2017 Antony Courtney. MIT License.",
    website: "https://www.tadviewer.com",
  });
  appMenu.createMenu(); // log.log('appInit: done')
};

const optionDefinitions = [
  {
    name: "srcfile",
    type: String,
    multiple: true,
    defaultOption: true,
    typeLabel:
      "{underline file}.csv or {underline file}.tad or sqlite://{underline file}/{underline table}",
    description:
      "CSV file(.csv with header row), Tad(.tad) file, Parquet file or sqlite file to view",
  },
  {
    name: "executed-from",
    type: String,
    description: "pathname to working directory",
  },
  {
    name: "foreground",
    alias: "f",
    type: Boolean,
    description: "keep in foreground",
  },
  {
    name: "help",
    alias: "h",
    type: Boolean,
    description: "Show usage information",
  },
  {
    name: "hidden-cols",
    type: Boolean,
    description: "Show hidden columns (for debugging)",
  },
  {
    name: "show-queries",
    type: Boolean,
    description: "Show generated SQL queries on console when in foreground",
  },
  {
    name: "version",
    alias: "v",
    type: Boolean,
    description: "Print version number and exit",
  },
];
const usageInfo = [
  {
    header: "Tad",
    content: "A viewer for tabular data.",
  },
  {
    header: "Synopsis",
    content: [
      "$ tad [{italic options}] {underline file}.csv",
      "$ tad [{italic options}] {underline file}.csv.gz",
      "$ tad [{italic options}] {underline file}.duckdb",
      "$ tad [{italic options}] {underline file}.parquet",
      "$ tad [{italic options}] {underline file}.tad",
      "$ tad [{italic options}] {underline file}.tsv",
      "$ tad [{italic options}] {underline directory}",
    ],
  },
  {
    header: "Options",
    optionList: optionDefinitions.filter((opt) => opt.name !== "srcfile"),
  },
];

const showVersion = () => {
  const version = pkgInfo.version;
  console.log(version);
};

const showUsage = () => {
  const usage = getUsage(usageInfo);
  console.log(usage);
};

const reportFatalError = (msg: string) => {
  dialog.showErrorBox("Error starting Tad", msg);
  app.quit();
};

/**
 * Show an error. A fatal error in a window (one that couldn't open its file)
 * offers to retry, which loads the window again, or closes just that window;
 * other windows stay open (#305).
 */
const errorDialog = async (
  title: string,
  msg: string,
  fatal = false,
  win: BrowserWindow | null = null
): Promise<void> => {
  log.log("*** errorDialog: ", title, msg, fatal);
  if (process.env.TAD_TEST_HOOKS === "1") {
    // UI tests can't dismiss a native dialog: record it for them instead.
    const g = global as any;
    // The window stays open (as if Retry): closing the last one would quit
    // the app on Linux and Windows before the test could look.
    g.__tadErrorDialogs = [...(g.__tadErrorDialogs ?? []), { title, msg, fatal }];
    return;
  }
  if (!fatal) {
    dialog.showErrorBox(title, msg);
    return;
  }
  if (!win) {
    dialog.showErrorBox(title, msg);
    app.quit();
    return;
  }
  const { response } = await dialog.showMessageBox(win, {
    type: "error",
    title,
    message: title,
    detail: msg,
    buttons: ["Close Window", "Retry"],
    defaultId: 1,
    cancelId: 0,
  });
  if (response === 1) {
    win.webContents.reload();
  } else {
    win.close();
  }
};

/** Errors from writing to a closed stdout or stderr (#279): there's no one to tell. */
const isPipeError = (error: any): boolean =>
  error != null && (error.code === "EPIPE" || error.code === "ERR_STREAM_DESTROYED");

/**
 * A file's path, from a command line argument: a file URL as a path (a
 * Linux file manager passes one, through the desktop entry's %U), and a
 * relative path from the folder Tad was started in. For a second launch
 * that hands its arguments to a running Tad, that's the second launch's
 * folder (workingDirectory), not the running Tad's.
 */
const getTargetPath = (options: any, filePath: string, workingDirectory: string | null = null): string => {
  if (filePath.startsWith("file://")) {
    try {
      return fileURLToPath(filePath);
    } catch (err) {
      log.warn("not a file URL Tad can open: ", filePath, err);
      return filePath;
    }
  }
  let targetPath = undefined;
  let srcDir = options["executed-from"] ?? workingDirectory;

  // TODO: should probably export and use isIPFSPath from
  // reltab-fs
  if (
    srcDir &&
    filePath &&
    !path.isAbsolute(filePath) &&
    !isIPFSPath(filePath)
  ) {
    if (srcDir === ".") {
      srcDir = process.cwd();
    }
    // relative path -- prepend executed-from
    targetPath = path.join(srcDir, filePath);
    log.debug("relative path: ", srcDir, filePath, "--->", targetPath);
  } else {
    // absolute pathname or no srcDir:
    targetPath = filePath;
  }
  return targetPath;
};

async function openSrcFiles(options: commandLineArgs.CommandLineOptions, workingDirectory: string | null) {
  // TODO: we may need to re-think this for e.g., url open events
  let win: BrowserWindow | null = null;
  for (const srcfile of options.srcfile) {
    const targetPath = getTargetPath(options, srcfile, workingDirectory);
    if (win == null) {
      try {
        win = await appWindow.createFromFile(targetPath);
      } catch (e) {
        // Say so: otherwise nothing opens, and nothing says why. With no
        // window open, there's nothing more to do, so Tad quits.
        const err = e as any;
        log.warn("couldn't open ", targetPath, ": ", err);
        const msg = err?.code === "ENOENT" ? `There's no file at ${targetPath}.` : String(err?.message ?? err);
        errorDialog(`Couldn't open ${path.basename(targetPath)}`, msg, BrowserWindow.getAllWindows().length === 0);
      }
    } else {
      appWindow.runPostInit(win, () => {
        const openParams = appWindow.fileOpenParams(targetPath);
        win!.webContents.send("open-file", {
          openParams,
        });
      });
    }
  }
}

let openFilePath: string | null = null;

// callback for app.makeSingleInstance:
const initApp =
  (firstInstance: any) =>
  async (instanceArgv: string[], workingDirectory: string | null) => {
    try {
      let argv = instanceArgv.slice(1);
      let awaitingOpenEvent = false;
      // macOS OpenWith peculiarity
      // Using context menu on Windows results in invoking .exe with
      // just the filename as argument, no directory passed in and
      // no shell wrapper, hence the check for argv.length > 1 here.
      // deal with weird difference between starting from npm and starting
      // from packaged shell wrapper:
      // Update (5/28/17): See also:
      // https://github.com/electron/electron/issues/4690
      //
      // argv && (argv.length > 1) && !(argv[0].startsWith('--executed-from'))

      if (process.defaultApp) {
        // npm / electron start -- passes '.' as first argument
        log.debug("*** defaultApp: injecting --executed-from");
        // Find the index of the last non-option argument:
        let lastNonOptionIndex = argv.length - 1;
        while (
          !argv[lastNonOptionIndex].startsWith("-") &&
          lastNonOptionIndex > 0
        ) {
          lastNonOptionIndex--;
        }
        if (argv[lastNonOptionIndex].startsWith("-")) {
          lastNonOptionIndex++;
        }
        argv.splice(lastNonOptionIndex, 0, "--executed-from");
        log.debug("*** after argument processing: ", argv);
      } // macOS insanity:  If we're started via Open With..., we get invoked
      // with -psn_0_XXXXX argument; let's just kill it:

      if (
        process.platform === "darwin" &&
        argv &&
        argv.length > 0 &&
        argv[0].startsWith("-psn_")
      ) {
        argv = argv.slice(1);
        awaitingOpenEvent = true;
      }

      let options: CommandLineOptions;
      // Options Tad doesn't know are left for Electron, Chromium and Node,
      // which read the same command line (`--no-sandbox`,
      // `--ozone-platform=wayland`, a test runner's `--inspect=0`):
      const argOptions: ParseOptions = { argv, partial: true };
      try {
        options = commandLineArgs(optionDefinitions, argOptions);
        if (options._unknown) {
          log.warn("not Tad's options, left for Electron: ", options._unknown);
        }
      } catch (e) {
        const argErr = e as any;
        console.error("Error parsing command line arguments: ", argErr.message);
        options = { help: true };
      }
      let quickExit = false;

      if (options.help) {
        showUsage();
        quickExit = true;
      }

      if (options.version) {
        showVersion();
        quickExit = true;
      }

      if (quickExit) {
        app.quit();
      } else {
        log.debug("*** options.srcfile: ", options.srcfile);
        const noSrcFile =
          options.srcfile == null || options.srcfile.length == 0;
        // Set in "ready" event handler:
        let isReady = false;

        if (firstInstance) {
          const handleOpen = async (
            event: electron.Event,
            filePath: string
          ) => {
            log.log("handleOpen called!");
            log.warn("got open-file event for: ", filePath);
            log.warn("handOpen: options: ", options);
            event.preventDefault();
            const targetPath = getTargetPath(options, filePath);

            if (isReady) {
              log.warn("open-file: app is ready, opening in new window");
              await appWindow.createFromFile(targetPath);
            } else {
              openFilePath = targetPath ?? null;
              log.warn("open-file: set openFilePath " + targetPath);
            }
          };

          app.on("open-file", handleOpen);
          app.on("open-url", (event, url) => {
            log.warn("got open-url: ", event, url);
            handleOpen(event, url);
          });
          const firstRun = setup.postInstallCheck();
          const showQuickStart = firstRun && setup.runningPackaged();

          // When Tad is started from a desktop launcher, stdout may be closed:
          for (const stream of [process.stdout, process.stderr]) {
            stream.on("error", (err) => {
              if (!isPipeError(err)) {
                throw err;
              }
            });
          }
          process.on("uncaughtException", function (error) {
            if (isPipeError(error)) {
              return;
            }
            log.error(error.message);
            log.error(error.stack);
            if (isReady) {
              // Report it, but keep the open windows (#305):
              dialog.showErrorBox("Tad: unexpected error", error.message);
            } else {
              reportFatalError(error.message);
            }
          }); // Quit when all windows are closed.

          // Tad's windows show only Tad's own pages: a link or a file
          // dropped on a window doesn't replace its page, and a page can't
          // open windows of its own (a web address opens in the browser).
          app.on("web-contents-created", (_e, contents) => {
            contents.on("will-navigate", (event, url) => {
              if (url !== contents.getURL()) {
                log.warn("Not navigating a window to: " + url);
                event.preventDefault();
              }
            });
            contents.setWindowOpenHandler(({ url }) => {
              if (isWebAddress(url)) {
                electron.shell.openExternal(url);
              }
              return { action: "deny" };
            });
          });

          app.on("window-all-closed", function () {
            // On OS X it is common for applications and their menu bar
            // to stay active until the user quits explicitly with Cmd + Q
            if (process.platform !== "darwin") {
              app.quit();
            }
          });
          app.on("activate", function () {
            // On macOS, clicking the Dock icon with no windows open asks
            // for a file to open:
            if (isReady && BrowserWindow.getAllWindows().length === 0) {
              appWindow.openDialog("openFile");
            }
          });

          // This method will be called when Electron has finished
          // initialization and is ready to create browser windows.
          // Some APIs can only be used after this event occurs.
          app.on("ready", async () => {
            // const startMsg = `pid ${process.pid}: Tad started, version: ${app.getVersion()}`
            // log.log(startMsg)
            // dialog.showMessageBox({ message: startMsg })
            appInit(options);

            if (!noSrcFile) {
              openSrcFiles(options, workingDirectory);
            }

            if (showQuickStart) {
              quickStart.showQuickStart();
            }

            if (openFilePath) {
              const openMsg = `pid ${process.pid}: Got open-file for ${openFilePath}`;
              log.warn(openMsg);
              appWindow.createFromFile(openFilePath); // dialog.showMessageBox({ message: openMsg })
            } else {
              if (noSrcFile && !awaitingOpenEvent) {
                app.focus();
                const win = await appWindow.newWindow();
                appWindow.openDialog("openFile", win);
              }
            }

            isReady = true;
            // A new version? (Quietly, some seconds from now, once a day.)
            updater.registerUpdateHandlers();
            updater.scheduleLaunchCheck();
          });
        } else {
          log.debug(
            "*** initApp: handling second-instance event: options: ",
            options
          );
          if (!noSrcFile) {
            openSrcFiles(options, workingDirectory);
          } else {
            log.warn("initApp called with no targetPath");
            app.focus();
          }
        }
      }
    } catch (e) {
      const err = e as any;
      reportFatalError(err.message);
      log.error("Error: ", err.message);
      log.error(err.stack);
      showUsage();
      app.quit();
    }
  };

const main = () => {
  // turn off console logging on win32:
  if (process.platform === "win32") {
    log.transports.file.level = false;
  }

  // Data piped in: save it before anything else, and pass the file's path on
  // (to the running Tad, if there is one):
  let argv = process.argv;
  let stdinFile: string | null = null;
  if (wantsStdin(argv.slice(1))) {
    try {
      stdinFile = saveStdin();
      argv = withStdinFile(argv, stdinFile);
    } catch (err) {
      log.error("reading stdin failed: ", err);
    }
  }
  const firstInstance = app.requestSingleInstanceLock({ stdinFile });
  if (!firstInstance) {
    app.quit();
  } else {
    // first instance:
    log.warn("firstInstance. argv: ", process.argv);

    app.on(
      "second-instance",
      (event, commandLine, workingDirectory, additionalData) => {
        console.log(
          "*** got secondInstance event: ",
          commandLine,
          workingDirectory,
          event,
          additionalData
        );
        const piped = (additionalData as any)?.stdinFile;
        initApp(false)(
          typeof piped === "string" ? withStdinFile(commandLine, piped) : commandLine,
          workingDirectory
        );
      }
    );

    // Exiting while a DuckDB query is running crashes the process, so
    // finish (interrupt) DuckDB work first:
    let duckDBWorkFinished = false;
    app.on("will-quit", (event) => {
      if (!duckDBWorkFinished) {
        event.preventDefault();
        reltabDuckDB.finishPendingWork().finally(() => {
          duckDBWorkFinished = true;
          // Not straight away: while this will-quit is being handled,
          // Electron ignores app.quit().
          setImmediate(() => app.quit());
        });
      }
    });

    app.setName("Tad");
    initApp(firstInstance)(argv, null);
  }
};

main();
