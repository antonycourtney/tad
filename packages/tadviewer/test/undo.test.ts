import { PathTree } from "aggtree";
import { ViewParams } from "../src/ViewParams";
import {
  emptyHistory,
  MAX_UNDO,
  MERGE_MS,
  recordChange,
  redo,
  undo,
  UndoHistory,
} from "../src/undo";

const vp0 = new ViewParams({ displayColumns: ["a", "b", "c"] });

describe("undo history", () => {
  test("undo and redo go back and forth", () => {
    const vp1 = vp0.toggleShown("b");
    const vp2 = vp1.togglePivot("a");
    let h = recordChange(emptyHistory, vp0, vp1, { now: 0 });
    h = recordChange(h, vp1, vp2, { now: 5000 });
    const u1 = undo(h, vp2)!;
    expect(u1.viewParams).toBe(vp1);
    const u2 = undo(u1.history, u1.viewParams)!;
    expect(u2.viewParams).toBe(vp0);
    expect(undo(u2.history, u2.viewParams)).toBeNull();
    const r1 = redo(u2.history, u2.viewParams)!;
    expect(r1.viewParams).toBe(vp1);
    const r2 = redo(r1.history, r1.viewParams)!;
    expect(r2.viewParams).toBe(vp2);
    expect(redo(r2.history, r2.viewParams)).toBeNull();
  });

  test("a new change clears what could be redone", () => {
    const vp1 = vp0.toggleShown("b");
    const h = recordChange(emptyHistory, vp0, vp1, { now: 0 });
    const u = undo(h, vp1)!;
    expect(u.history.future.length).toBe(1);
    const vp3 = u.viewParams.toggleShown("c");
    const h2 = recordChange(u.history, u.viewParams, vp3, { now: 10 });
    expect(h2.future).toEqual([]);
    expect(redo(h2, vp3)).toBeNull();
  });

  test("no change, no entry", () => {
    expect(recordChange(emptyHistory, vp0, vp0)).toBe(emptyHistory);
  });

  test("quick repeats with a merge key are undone together", () => {
    const steps = [1, 2, 3].map((n) => vp0.setAggFn("a", n === 1 ? "min" : n === 2 ? "max" : "avg"));
    let h: UndoHistory = emptyHistory;
    let prev = vp0;
    steps.forEach((vp, i) => {
      h = recordChange(h, prev, vp, { mergeKey: "agg:a", now: i * (MERGE_MS / 2) });
      prev = vp;
    });
    expect(h.past.length).toBe(1);
    expect(undo(h, prev)!.viewParams).toBe(vp0);
    // ...but not once the pause is long enough:
    const later = vp0.setAggFn("a", "sum");
    const h2 = recordChange(h, prev, later, { mergeKey: "agg:a", now: 10 * MERGE_MS });
    expect(h2.past.length).toBe(2);
  });

  test("the history is bounded", () => {
    let h: UndoHistory = emptyHistory;
    let prev = vp0;
    for (let i = 0; i < MAX_UNDO + 20; i++) {
      const next = prev.set("showRoot", !prev.showRoot) as ViewParams;
      h = recordChange(h, prev, next, { now: i * 10000 });
      prev = next;
    }
    expect(h.past.length).toBe(MAX_UNDO);
  });

  test("rows expanded since stay expanded while the pivot is the same", () => {
    const pivoted = vp0.setVPivots(["a"]);
    const sorted = pivoted.toggleSort("b");
    const h = recordChange(emptyHistory, pivoted, sorted, { now: 0 });
    const opened = sorted.openPath(["x"]);
    const u = undo(h, opened)!;
    expect(u.viewParams.sortKey).toEqual([]);
    expect(u.viewParams.openPaths).toBe(opened.openPaths);
    // A different pivot gets its own open rows back:
    const repivoted = opened.setVPivots(["b"]);
    const h2 = recordChange(emptyHistory, opened, repivoted, { now: 0 });
    const u2 = undo(h2, repivoted.openPath(["y"]))!;
    expect(u2.viewParams.vpivots).toEqual(["a"]);
    expect(u2.viewParams.openPaths).toBe(opened.openPaths);
    expect(u2.viewParams.openPaths).not.toBe(new PathTree());
  });
});
