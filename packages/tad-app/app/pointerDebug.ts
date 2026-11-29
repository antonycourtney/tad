/*
 * TAD_DEBUG_POINTER=1: a log of the pointer, hover, focus and display events
 * of each window, for the hover bug on a second display (doc/ui-todo.md):
 * hover that shows only while the pointer moves. The renderer's half (mouse
 * events, the hovered element, the pixel ratio) is in preload.js; it sends
 * its lines here. The log goes to pointer.log in the app's logs folder, and
 * its path is printed when the first window opens.
 */
import { app, BrowserWindow, ipcMain, screen } from "electron";
import * as fs from "fs";
import * as path from "path";

export const enabled = (): boolean => !!process.env.TAD_DEBUG_POINTER;

let logPath: string | null = null;
const t0 = Date.now();

const logLine = (line: string): void => {
  if (logPath === null) {
    logPath = path.join(app.getPath("logs"), "pointer.log");
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.writeFileSync(logPath, `Tad pointer log, started ${new Date().toISOString()}\n`);
    console.log(`Tad: logging pointer events to ${logPath}`);
    ipcMain.on("tad-pointer-log", (e, l: string) =>
      logLine(`R${BrowserWindow.fromWebContents(e.sender)?.id ?? "?"} ${l}`)
    );
    app.on("did-become-active", () => logLine("A app active"));
    app.on("did-resign-active", () => logLine("A app inactive"));
    screen.on("display-metrics-changed", (_e, d, changed: string[]) =>
      logLine(`S display ${d.id} changed: ${changed.join(", ")} (now ${d.size.width}x${d.size.height} @${d.scaleFactor}x)`)
    );
    screen.on("display-added", (_e, d) => logLine(`S display ${d.id} added`));
    screen.on("display-removed", (_e, d) => logLine(`S display ${d.id} removed`));
    const main = screen.getPrimaryDisplay().id;
    for (const d of screen.getAllDisplays()) {
      logLine(
        `S display ${d.id}${d.id === main ? " (main)" : ""}: ${JSON.stringify(d.bounds)} @${d.scaleFactor}x` +
          (d.internal ? ", built in" : "")
      );
    }
  }
  fs.appendFileSync(logPath, `${((Date.now() - t0) / 1000).toFixed(3)} ${line}\n`);
};

/** A line for the log, when it's on. */
export const note = (line: string): void => {
  if (enabled()) {
    logLine(line);
  }
};

/** Log a window's moves between displays, focus, and visibility. */
export const watch = (win: BrowserWindow): void => {
  const id = win.id;
  const displayOf = () => {
    const d = screen.getDisplayMatching(win.getBounds());
    return `display ${d.id} @${d.scaleFactor}x`;
  };
  let display = "";
  const note = (what: string) => {
    if (!win.isDestroyed()) {
      logLine(`W${id} ${what}: ${JSON.stringify(win.getBounds())} on ${displayOf()}`);
    }
  };
  note("created");
  win.on("move", () => {
    const d = displayOf();
    if (d !== display) {
      display = d;
      note("now mostly on another display");
    }
  });
  win.on("moved", () => note("moved"));
  win.on("resized", () => note("resized"));
  win.on("focus", () => logLine(`W${id} focus`));
  win.on("blur", () => logLine(`W${id} blur`));
  win.on("show", () => logLine(`W${id} show`));
  win.on("hide", () => logLine(`W${id} hide`));
  win.on("minimize", () => logLine(`W${id} minimize`));
  win.on("restore", () => logLine(`W${id} restore`));
  win.on("enter-full-screen", () => logLine(`W${id} full screen`));
  win.on("leave-full-screen", () => logLine(`W${id} not full screen`));
  win.on("closed", () => logLine(`W${id} closed`));
  win.webContents.on("devtools-opened", () => logLine(`W${id} devtools opened`));
  win.webContents.on("devtools-closed", () => logLine(`W${id} devtools closed`));
};
