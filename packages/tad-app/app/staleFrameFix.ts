/*
 * The main process's half of the fix for a window whose frame macOS has lost
 * track of (see windowFrame.ts): when a window's renderer reports the pairs
 * of mouse events that give it away, set the window's frame to where the
 * window really is. Nothing moves on screen; AppKit and Chromium learn where
 * the window is, so hover and resizing work again.
 */
import { BrowserWindow, ipcMain, screen } from "electron";
import * as pointerDebug from "./pointerDebug";
import { correctedBounds, Point } from "./windowFrame";

/** What the renderer saw: the offset, and the pointer in the window (at). */
interface Report extends Point {
  at: Point;
}

/** At most one fix per window per this long (ms). */
const QUIET_MS = 2000;

let installed = false;
const lastFix = new Map<number, number>();

export const install = (): void => {
  if (installed || process.platform !== "darwin") {
    return;
  }
  installed = true;
  ipcMain.on("tad-stale-window-frame", (e, offset: Report) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed() || win.isFullScreen() || win.isMinimized()) {
      return;
    }
    const now = Date.now();
    if (now - (lastFix.get(win.id) ?? 0) < QUIET_MS) {
      return;
    }
    const bounds = win.getBounds();
    const cursor = screen.getCursorScreenPoint();
    const fixed = correctedBounds(
      bounds,
      win.getContentBounds(),
      cursor,
      offset.at,
      offset,
      screen.getAllDisplays().map((d) => d.bounds)
    );
    pointerDebug.note(
      `W${win.id} stale frame? offset (${offset.x},${offset.y}) at (${offset.at.x},${offset.at.y}), ` +
        `frame ${JSON.stringify(bounds)}, pointer (${cursor.x},${cursor.y}): ` +
        (fixed ? `set to ${JSON.stringify(fixed)}` : "left alone")
    );
    if (fixed) {
      lastFix.set(win.id, now);
      win.setBounds(fixed);
    }
  });
};
