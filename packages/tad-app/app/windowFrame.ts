/*
 * Putting right a window whose frame macOS has lost track of (the decision;
 * staleFrameFix.ts does it, and preload.js spots it).
 *
 * After a window is dragged to another display, macOS (27, with Electron 45)
 * can be left with the window's frame where the drag crossed between the
 * displays, while the window is really elsewhere: AppKit logs "Window move
 * completed without beginning". Then each pointer move inside the window also
 * yields a mouse-out as far from the window as it is from where it's thought
 * to be, so hover flickers, and resizing jumps about, until enough focus
 * changes put it right (doc/ui-todo.md).
 *
 * No Electron here, so that the tests can load it.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Offsets smaller than this (in points) are left alone. */
export const MIN_OFFSET = 100;

/** How far the pointer may have moved since the renderer saw it (in points). */
export const SLACK = 100;

const inside = (p: Point, r: Rect) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * Where the window really is, given its frame and content bounds as macOS
 * has them, the pointer (where it really is, on screen), and what the
 * renderer saw: the pointer's position in the window (`at`), and the offset
 * from it to where the stale frame puts it. Null unless the evidence holds:
 * a big enough offset; the window, moved by the offset, with the pointer at
 * `at` in it (give or take SLACK); and the window then on a display.
 */
export const correctedBounds = (
  bounds: Rect,
  content: Rect,
  cursor: Point,
  at: Point,
  offset: Point,
  displays: Rect[]
): Rect | null => {
  if (![offset.x, offset.y, at.x, at.y].every(Number.isFinite)) {
    return null;
  }
  if (Math.abs(offset.x) + Math.abs(offset.y) < MIN_OFFSET) {
    return null;
  }
  const real = { ...content, x: content.x + offset.x, y: content.y + offset.y };
  const expected = { x: real.x + at.x, y: real.y + at.y };
  if (Math.abs(cursor.x - expected.x) + Math.abs(cursor.y - expected.y) > SLACK) {
    return null;
  }
  if (!inside(cursor, real) || !displays.some((d) => overlaps(d, real))) {
    return null;
  }
  return { ...bounds, x: bounds.x + offset.x, y: bounds.y + offset.y };
};
