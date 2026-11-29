/**
 * updater.js
 *
 * Based on code snippet from electron-builder docs found here:
 * https://github.com/electron-userland/electron-builder/blob/master/docs/encapsulated%20manual%20update%20via%20menu.js
 */
import { app, dialog, shell, BrowserWindow, MenuItem } from "electron";
import { autoUpdater } from "electron-updater";

let updater: MenuItem | null;
autoUpdater.autoDownload = false;
autoUpdater.on("error", (error: Error, message?: string) => {
  dialog.showErrorBox(
    "Error: ",
    error == null ? message ?? "unknown" : (error.stack || error).toString()
  );
});
autoUpdater.on("update-available", () => {
  const buttonIndex = dialog.showMessageBoxSync({
    type: "info",
    title: "Found Updates",
    message: "A new release of Tad is available. Do you want to update now?",
    buttons: ["Yes", "No"],
  });
  if (buttonIndex === 0) {
    autoUpdater.downloadUpdate();
  } else {
    updater!.enabled = true;
    updater = null;
  }
});
autoUpdater.on("update-not-available", () => {
  dialog.showMessageBox({
    title: "No Updates",
    message: "Current version is up-to-date.",
  });
  updater!.enabled = true;
  updater = null;
});
autoUpdater.on("update-downloaded", () => {
  dialog.showMessageBoxSync({
    title: "Install Updates",
    message: "Update downloaded, will  update...",
  });
  autoUpdater.quitAndInstall();
});

const RELEASES_URL = "https://github.com/antonycourtney/tad/releases";
const LATEST_RELEASE_API = "https://api.github.com/repos/antonycourtney/tad/releases/latest";

/** Compare dotted versions: negative if a < b. */
export const compareVersions = (a: string, b: string): number => {
  const pa = a.replace(/^v/, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.replace(/^v/, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) {
      return d;
    }
  }
  return 0;
};

/**
 * Linux packages (.deb, .rpm) can't update themselves: compare with the
 * latest release on GitHub, and offer its page.
 */
async function checkGitHubRelease(): Promise<void> {
  try {
    const resp = await fetch(LATEST_RELEASE_API, { headers: { Accept: "application/vnd.github+json" } });
    if (!resp.ok) {
      throw new Error(`GitHub answered ${resp.status}`);
    }
    const latest = String(((await resp.json()) as any).tag_name ?? "");
    const current = app.getVersion();
    if (latest !== "" && compareVersions(latest, current) > 0) {
      const { response } = await dialog.showMessageBox({
        type: "info",
        title: "Found Updates",
        message: `Tad ${latest.replace(/^v/, "")} is available (you have ${current}).`,
        buttons: ["Download…", "Later"],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) {
        shell.openExternal(RELEASES_URL);
      }
    } else {
      dialog.showMessageBox({ title: "No Updates", message: `Tad ${current} is up to date.` });
    }
  } catch (err) {
    dialog.showErrorBox("Couldn't check for updates", String((err as any)?.message ?? err));
  }
}

// export this to MenuItem click callback
export function checkForUpdates(
  menuItem: MenuItem,
  focusedWindow: BrowserWindow
) {
  console.log("updater.checkForUpdates");
  if (process.platform === "linux") {
    menuItem.enabled = false;
    checkGitHubRelease().finally(() => {
      menuItem.enabled = true;
    });
    return;
  }
  updater = menuItem;
  updater.enabled = false;
  autoUpdater.checkForUpdates();
}
