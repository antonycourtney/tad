/**
 * Updates: Help › Check for Updates… (in the Tad menu on macOS), and a quiet
 * check at launch, at most once a day (doc/release-1.0.md, app §1).
 *
 * The check at launch asks GitHub for its latest release. If it's newer, the
 * window shows a notice (a toast) naming the version, with a link to its
 * notes and a button to install it: on macOS and Windows with
 * electron-updater; the Linux packages can't update themselves, so it opens
 * the release's page. Nothing shows when Tad is up to date, offline, or the
 * check fails. TAD_NO_UPDATE_CHECK=1 turns the check off, as does Check for
 * Updates at Launch in the menu.
 *
 * Based on electron-builder's example, "encapsulated manual update via menu".
 */
import { app, dialog, shell, BrowserWindow, ipcMain, MenuItem } from "electron";
import { autoUpdater, UpdateInfo } from "electron-updater";
import log from "electron-log/main";
import fs from "fs";
import path from "path";
import {
  dueForCheck,
  LATEST_RELEASE_API,
  newerRelease,
  parseSettings,
  releasePage,
  UpdateCheckSettings,
} from "./updateCheck";

/** How long after launch the check waits, so that it doesn't slow opening a file. */
const LAUNCH_DELAY_MS = 10_000;

/**
 * Whether this build installs updates itself (macOS, Windows) or links to
 * them: the Linux packages, and the portable Windows build, which
 * electron-updater can't update (its launcher sets PORTABLE_EXECUTABLE_DIR).
 */
const canInstall = process.platform !== "linux" && !process.env.PORTABLE_EXECUTABLE_DIR;

/** What the window's notice shows (electronRenderMain.tsx, "updateAvailable"). */
export interface UpdateNotice {
  version: string;
  notesUrl: string;
  /** "Install…", or "Download…" where Tad can't install it (canInstall). */
  actionLabel: string;
}

// --- Settings (update-check.json in the user data folder) ---

const settingsPath = () => path.join(app.getPath("userData"), "update-check.json");

export const readSettings = (): UpdateCheckSettings => {
  let text: string | null = null;
  try {
    text = fs.readFileSync(settingsPath(), "utf8");
  } catch (e) {
    // None yet: the defaults.
  }
  return parseSettings(text);
};

const changeSettings = (change: Partial<UpdateCheckSettings>): void => {
  try {
    fs.writeFileSync(settingsPath(), JSON.stringify({ ...readSettings(), ...change }));
  } catch (err) {
    log.warn("Couldn't save the update check's settings: " + String(err));
  }
};

/** Check for Updates at Launch, the menu's checkbox. */
export const setCheckAtLaunch = (on: boolean): void => changeSettings({ checkAtLaunch: on });

// --- What GitHub says ---

// (The UI tests serve their own answer: TAD_UPDATE_FEED, with TAD_TEST_HOOKS.)
const testFeed = (): string | null =>
  process.env.TAD_TEST_HOOKS === "1" && process.env.TAD_UPDATE_FEED ? process.env.TAD_UPDATE_FEED : null;

/** The newer version on GitHub, or null if this one is the latest. Throws if GitHub can't be reached. */
async function newerOnGitHub(): Promise<string | null> {
  const resp = await fetch(testFeed() ?? LATEST_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(`GitHub answered ${resp.status}`);
  }
  return newerRelease(await resp.json(), app.getVersion());
}

// --- The check at launch ---

/** The window to show the notice in: the focused one, or another of Tad's (not the Quick Start). */
const noticeWindow = (): BrowserWindow | null => {
  const isTad = (w: BrowserWindow | null): w is BrowserWindow =>
    w != null && !w.isDestroyed() && w.webContents.getURL().endsWith("/index.html");
  const focused = BrowserWindow.getFocusedWindow();
  return isTad(focused) ? focused : BrowserWindow.getAllWindows().find(isTad) ?? null;
};

async function launchCheck(): Promise<void> {
  let version: string | null;
  try {
    version = await newerOnGitHub();
  } catch (err) {
    // Quietly: offline, or GitHub didn't answer. (Tried again tomorrow.)
    log.info("Update check: " + String((err as any)?.message ?? err));
    changeSettings({ lastCheck: Date.now() });
    return;
  }
  if (version !== null) {
    // (A window may still be opening.)
    let win = noticeWindow();
    for (let i = 0; i < 60 && win === null; i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      win = noticeWindow();
    }
    if (win === null) {
      // No window to say so in: try again at the next launch.
      return;
    }
    if (win.webContents.isLoading()) {
      await new Promise<void>((resolve) => win.webContents.once("did-finish-load", () => resolve()));
    }
    const notice: UpdateNotice = {
      version,
      notesUrl: releasePage(version),
      actionLabel: canInstall ? "Install…" : "Download…",
    };
    win.webContents.send("updateAvailable", notice);
  }
  changeSettings({ lastCheck: Date.now() });
}

/** Check for a new version some seconds from now, if it's due (see dueForCheck). Not in development builds. */
export function scheduleLaunchCheck(): void {
  const feed = testFeed();
  if ((!app.isPackaged && feed === null) || !dueForCheck(readSettings(), Date.now(), process.env)) {
    return;
  }
  const delay = feed !== null ? Number(process.env.TAD_UPDATE_CHECK_DELAY ?? "0") : LAUNCH_DELAY_MS;
  setTimeout(() => {
    launchCheck().catch((err) => log.warn("Update check failed: " + String(err)));
  }, delay);
}

// --- Installing (macOS and Windows) ---

/**
 * What electron-updater's events are for: the menu item's check (which says
 * what it found), or installing a version the user chose (from the notice,
 * or the menu item's dialog). Null when nothing asked.
 */
let mode: "menu" | "install" | null = null;
let menuItem: MenuItem | null = null;

const done = () => {
  mode = null;
  if (menuItem !== null) {
    menuItem.enabled = true;
    menuItem = null;
  }
};

autoUpdater.autoDownload = false;
autoUpdater.on("error", (error: Error, message?: string) => {
  log.warn("Updater: " + String(error ?? message));
  if (mode !== null) {
    dialog.showErrorBox(
      "Couldn't update Tad",
      error == null ? message ?? "unknown" : String((error as any).message ?? error)
    );
  }
  done();
});
autoUpdater.on("update-available", async (info: UpdateInfo) => {
  if (mode === "install") {
    autoUpdater.downloadUpdate();
    return;
  }
  if (mode !== "menu") {
    return;
  }
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: "Update Available",
    message: `Tad ${info.version} is available.`,
    detail: `You have ${app.getVersion()}.`,
    buttons: ["Install", "What's New", "Later"],
    defaultId: 0,
    cancelId: 2,
  });
  if (response === 0) {
    mode = "install";
    autoUpdater.downloadUpdate();
    return;
  }
  if (response === 1) {
    shell.openExternal(releasePage(info.version));
  }
  done();
});
autoUpdater.on("update-not-available", () => {
  if (mode === "menu") {
    dialog.showMessageBox({ title: "No Updates", message: `Tad ${app.getVersion()} is up to date.` });
  } else if (mode === "install") {
    dialog.showMessageBox({ title: "No Updates", message: "There's no update to install now." });
  }
  done();
});
autoUpdater.on("update-downloaded", async (info: UpdateInfo) => {
  done();
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: "Update Ready",
    message: `Tad ${info.version} is ready to install.`,
    detail: "Restart Tad now to install it, or it installs when you next quit Tad.",
    buttons: ["Restart Now", "Later"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) {
    autoUpdater.quitAndInstall();
  }
});

/** Install the newer version (the notice's button): electron-updater, or the release's page (canInstall). */
const installUpdate = (version: string): void => {
  if (!canInstall) {
    shell.openExternal(releasePage(version));
    return;
  }
  if (mode !== null) {
    return;
  }
  mode = "install";
  autoUpdater
    .checkForUpdates()
    .then((result) => {
      if (result == null) {
        done();
      }
    })
    .catch(() => {
      // (Reported by the "error" event.)
    });
};

let handlersRegistered = false;

/** The window's side of the notice (electronRenderMain.tsx). */
export const registerUpdateHandlers = (): void => {
  if (handlersRegistered) {
    return;
  }
  handlersRegistered = true;
  ipcMain.handle("installUpdate", (_event, version: unknown) => {
    if (typeof version === "string" && /^\d+\.\d+\.\d+/.test(version)) {
      installUpdate(version);
    }
  });
};

// --- The menu item ---

/** Where Tad can't install updates (canInstall): compare with GitHub's latest release, and offer its page. */
async function checkGitHubRelease(): Promise<void> {
  const current = app.getVersion();
  try {
    const version = await newerOnGitHub();
    if (version !== null) {
      const { response } = await dialog.showMessageBox({
        type: "info",
        title: "Update Available",
        message: `Tad ${version} is available.`,
        detail: `You have ${current}. Download it from its release page.`,
        buttons: ["Download…", "Later"],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) {
        shell.openExternal(releasePage(version));
      }
    } else {
      dialog.showMessageBox({ title: "No Updates", message: `Tad ${current} is up to date.` });
    }
  } catch (err) {
    dialog.showErrorBox("Couldn't check for updates", String((err as any)?.message ?? err));
  }
}

/** Check for Updates… */
export function checkForUpdates(item: MenuItem, _focusedWindow: BrowserWindow) {
  if (!canInstall) {
    item.enabled = false;
    checkGitHubRelease().finally(() => {
      item.enabled = true;
    });
    return;
  }
  if (mode !== null) {
    return;
  }
  mode = "menu";
  menuItem = item;
  item.enabled = false;
  autoUpdater
    .checkForUpdates()
    .then((result) => {
      if (result == null) {
        // (A development build: electron-updater doesn't check.)
        done();
      }
    })
    .catch(() => {
      // (Reported by the "error" event.)
    });
}
