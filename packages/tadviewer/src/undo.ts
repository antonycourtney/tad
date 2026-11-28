/*
 * The undo history of a view's settings (ViewParams).
 *
 * Every change made through the actions (actions.ts, vpUpdate) records the
 * ViewParams before it, so ⌘Z can go back through them and ⇧⌘Z forward
 * again. The history belongs to the view: opening another table or file
 * starts a new one. Expanding and collapsing pivot rows isn't recorded.
 */
import { ViewParams } from "./ViewParams";

/** ViewParams to go back (or forward) to. */
export interface UndoEntry {
  viewParams: ViewParams;
  /** What the change did, e.g. "Hide 5 columns", for a toast. */
  label?: string;
  /**
   * Changes with the same key, each within MERGE_MS of the last, are undone
   * together, e.g. the clicks of a decimals stepper.
   */
  mergeKey?: string;
  time: number;
}

export interface UndoHistory {
  past: UndoEntry[];
  future: UndoEntry[];
}

export const emptyHistory: UndoHistory = { past: [], future: [] };

/** How many changes can be undone. */
export const MAX_UNDO = 100;

/** How close together changes with the same merge key have to be. */
export const MERGE_MS = 1000;

export interface ChangeOptions {
  label?: string;
  mergeKey?: string;
  /** The time of the change (for tests); Date.now() by default. */
  now?: number;
}

/**
 * The history after a change from `prev` (with no effect if `next` is the
 * same ViewParams).
 */
export function recordChange(
  history: UndoHistory,
  prev: ViewParams,
  next: ViewParams,
  options: ChangeOptions = {}
): UndoHistory {
  if (next === prev) {
    return history;
  }
  const now = options.now ?? Date.now();
  const last = history.past[history.past.length - 1];
  if (
    options.mergeKey != null &&
    last != null &&
    last.mergeKey === options.mergeKey &&
    now - last.time < MERGE_MS &&
    history.future.length === 0
  ) {
    // Part of the same change: undo goes back to before the first of them.
    const merged = { ...last, time: now };
    return { past: [...history.past.slice(0, -1), merged], future: [] };
  }
  const entry: UndoEntry = {
    viewParams: prev,
    label: options.label,
    mergeKey: options.mergeKey,
    time: now,
  };
  const past = [...history.past, entry];
  return { past: past.slice(Math.max(0, past.length - MAX_UNDO)), future: [] };
}

/**
 * The ViewParams to show when going back (or forward) to `target` from
 * `current`. Undo is about settings, so rows expanded since stay expanded
 * while the pivot is the same.
 */
export function restoreViewParams(current: ViewParams, target: ViewParams): ViewParams {
  const samePivots =
    current.vpivots.length === target.vpivots.length &&
    current.vpivots.every((p, i) => p === target.vpivots[i]);
  return samePivots && current.openPaths !== target.openPaths
    ? (target.set("openPaths", current.openPaths) as ViewParams)
    : target;
}

export interface UndoResult {
  history: UndoHistory;
  viewParams: ViewParams;
  /** The entry gone back (or forward) to. */
  entry: UndoEntry;
}

/** Go back one change; null if there's nothing to undo. */
export function undo(history: UndoHistory, current: ViewParams): UndoResult | null {
  const entry = history.past[history.past.length - 1];
  if (entry == null) {
    return null;
  }
  const back: UndoEntry = { ...entry, viewParams: current };
  return {
    history: { past: history.past.slice(0, -1), future: [...history.future, back] },
    viewParams: restoreViewParams(current, entry.viewParams),
    entry,
  };
}

/** Go forward one change; null if there's nothing to redo. */
export function redo(history: UndoHistory, current: ViewParams): UndoResult | null {
  const entry = history.future[history.future.length - 1];
  if (entry == null) {
    return null;
  }
  const back: UndoEntry = { ...entry, viewParams: current };
  return {
    history: { past: [...history.past, back], future: history.future.slice(0, -1) },
    viewParams: restoreViewParams(current, entry.viewParams),
    entry,
  };
}
