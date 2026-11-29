/*
 * The fix for a window whose frame macOS has lost track of after a drag to
 * another display (app/windowFrame.ts): the decision, with the numbers from
 * a real case, and the renderer spotting the pairs of mouse events that give
 * it away (simulated: the bug needs a real second display).
 */
import { expect, test } from "./fixtures";
import { PARQUET_FILE, testFile } from "./test-data";
import { correctedBounds } from "../app/windowFrame";

// The case logged on 2026-11-28: the window dragged from the laptop's display
// to a Dell on its left, but macOS still had it where it crossed over.
const LAPTOP = { x: 0, y: 0, width: 1728, height: 1117 };
const DELL = { x: -3008, y: -391, width: 3008, height: 1692 };
const STALE = { x: -449, y: 63, width: 1280, height: 980 };
const STALE_CONTENT = { x: -449, y: 95, width: 1280, height: 948 };
// A move at (891, 7) in the window came with a mouse-out at (-1167, -276):
const AT = { x: 891, y: 7 };
const OFFSET = { x: -1167 - 891, y: -276 - 7 };
// The pointer, really (the mouse-out's screen position):
const POINTER = { x: -1616, y: -181 };

test("the window's real frame, from the offset, when the evidence holds", () => {
  const displays = [LAPTOP, DELL];
  const fixed = { x: -2507, y: -220, width: 1280, height: 980 };
  expect(correctedBounds(STALE, STALE_CONTENT, POINTER, AT, OFFSET, displays)).toEqual(fixed);
  // (The pointer may have moved a little since:)
  expect(correctedBounds(STALE, STALE_CONTENT, { x: -1580, y: -170 }, AT, OFFSET, displays)).toEqual(fixed);
  // A small offset is left alone:
  expect(correctedBounds(STALE, STALE_CONTENT, { x: 100, y: 200 }, { x: 160, y: 220 }, { x: -60, y: -20 }, displays)).toBeNull();
  // So is one where the pointer isn't where the window, moved, puts it:
  expect(correctedBounds(STALE, STALE_CONTENT, { x: -900, y: 300 }, AT, OFFSET, displays)).toBeNull();
  // Or that puts the window off every display:
  expect(correctedBounds(STALE, STALE_CONTENT, POINTER, AT, OFFSET, [LAPTOP])).toBeNull();
  expect(correctedBounds(STALE, STALE_CONTENT, POINTER, AT, { x: NaN, y: 0 }, displays)).toBeNull();
});

test("the renderer reports moves paired with mouse-outs far outside the window", async ({ openInTad }) => {
  test.skip(process.platform !== "darwin", "macOS only");
  const { page, app } = await openInTad(testFile(PARQUET_FILE));
  // Record the reports, instead of the app's own handler (which checks the
  // real pointer, and so mustn't see these made-up events):
  await app.evaluate(({ ipcMain }) => {
    (globalThis as any).staleReports = [];
    ipcMain.removeAllListeners("tad-stale-window-frame");
    ipcMain.on("tad-stale-window-frame", (_e, offset) => (globalThis as any).staleReports.push(offset));
  });
  const reports = () => app.evaluate(() => (globalThis as any).staleReports as { x: number; y: number }[]);
  const pair = (x: number, y: number, dx: number, dy: number) =>
    page.evaluate(
      ([x, y, dx, dy]) => {
        const el = document.elementFromPoint(x, y) ?? document.body;
        el.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true }));
        el.dispatchEvent(new MouseEvent("mouseout", { clientX: x + dx, clientY: y + dy, bubbles: true }));
      },
      [x, y, dx, dy]
    );

  // An ordinary exit, just past the edge, isn't one; nor are two far ones:
  await pair(300, 300, -320, 0);
  await pair(300, 300, -2058, -283);
  await pair(310, 305, -2061, -280);
  await page.waitForTimeout(200);
  expect(await reports()).toEqual([]);
  // A third that agrees is reported, with the last offset:
  await pair(320, 310, -2051, -289);
  await expect.poll(reports).toEqual([{ x: -2051, y: -289, at: { x: 320, y: 310 } }]);
});
