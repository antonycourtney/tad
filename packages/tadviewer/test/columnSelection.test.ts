import * as cs from "../src/columnSelection";

const order = ["a", "b", "c", "d", "e"];
const none = cs.noSelection;

describe("the column selection", () => {
  test("a click selects one column and opens its card; another click closes it", () => {
    const one = cs.pickColumn(none, "b", {}, order);
    expect(one).toEqual({ sel: ["b"], anchor: "b", cardAt: "b", cardDef: null });
    expect(cs.cardColumn(one)).toBe("b");
    expect(cs.pickColumn(one, "b", {}, order)).toEqual(none);
    // A click on another column moves the card there:
    expect(cs.pickColumn(one, "d", {}, order).cardAt).toBe("d");
  });

  test("⌘-click adds and removes; the card stays under a selected row", () => {
    const one = cs.pickColumn(none, "b", {}, order);
    const two = cs.pickColumn(one, "d", { metaKey: true }, order);
    expect(two.sel).toEqual(["b", "d"]);
    expect(two.cardAt).toBe("b");
    const back = cs.pickColumn(two, "b", { ctrlKey: true }, order);
    expect(back.sel).toEqual(["d"]);
    expect(back.cardAt).toBe("d");
    expect(cs.pickColumn(back, "d", { metaKey: true }, order)).toEqual(none);
  });

  test("Shift-click selects the run from the anchor", () => {
    const one = cs.pickColumn(none, "b", {}, order);
    const runSel = cs.pickColumn(one, "d", { shiftKey: true }, order);
    expect(runSel.sel).toEqual(["b", "c", "d"]);
    expect(runSel.anchor).toBe("b");
    expect(runSel.cardAt).toBe("b");
    // Another Shift-click starts from the same anchor:
    expect(cs.pickColumn(runSel, "a", { shiftKey: true }, order).sel).toEqual(["a", "b"]);
  });

  test("the chevron opens the card for the selection, or for its row alone", () => {
    const two = cs.pickColumn(cs.pickColumn(none, "b", {}, order), "d", { metaKey: true }, order);
    const moved = cs.toggleCard(two, "d");
    expect(moved.sel).toEqual(["b", "d"]);
    expect(moved.cardAt).toBe("d");
    expect(cs.toggleCard(moved, "d")).toEqual(none);
    expect(cs.toggleCard(two, "e")).toEqual({ sel: ["e"], anchor: "e", cardAt: "e", cardDef: null });
  });

  test("the summary row's chevron: the selection's own card, under that row", () => {
    const two = cs.pickColumn(cs.pickColumn(none, "b", {}, order), "d", { metaKey: true }, order);
    const set = cs.toggleSetCard(two, order);
    expect(set).toEqual({ ...two, cardAt: cs.SET_CARD });
    expect(cs.setCardOpen(set)).toBe(true);
    expect(cs.cardColumn(set)).toBeNull();
    // It stays as the selection changes, and closes with the chevron:
    const three = cs.pickColumn(set, "e", { metaKey: true }, order);
    expect(three.sel).toEqual(["b", "d", "e"]);
    expect(three.cardAt).toBe(cs.SET_CARD);
    expect(cs.pickColumn(three, "a", { shiftKey: true }, order).cardAt).toBe(cs.SET_CARD);
    expect(cs.toggleSetCard(three, order)).toEqual(none);
    // With nothing selected: every listed column.
    expect(cs.toggleSetCard(none, ["c", "a"])).toEqual({ sel: ["c", "a"], anchor: null, cardAt: cs.SET_CARD, cardDef: null });
    expect(cs.toggleSetCard(none, [])).toEqual(none);
    // A plain click on a row takes the card to it:
    expect(cs.pickColumn(set, "c", {}, order).cardAt).toBe("c");
    // Several columns' card (as from a header menu's Format…) is the selection's own:
    expect(cs.openCard(["d", "b"], order)).toEqual({ sel: ["d", "b"], anchor: "b", cardAt: cs.SET_CARD, cardDef: null });
    expect(cs.openCard(["d"], order).cardAt).toBe("d");
    // It's kept when columns go away, while some are left:
    expect(cs.pruneSelection({ ...set, sel: ["b", "z"] }, order).cardAt).toBe(cs.SET_CARD);
  });

  test("grid headers select without opening the card", () => {
    const one = cs.toggleSelected(none, "c");
    expect(one.sel).toEqual(["c"]);
    expect(cs.cardColumn(one)).toBeNull();
    const runSel = cs.selectRun(one, "e", order);
    expect(runSel.sel).toEqual(["c", "d", "e"]);
    expect(cs.toggleSelected(cs.toggleSelected(one, "a"), "c").sel).toEqual(["a"]);
  });

  test("a change to a selected column applies to the selection", () => {
    const sel = cs.selectColumns(none, ["d", "a"]);
    expect(cs.targets(sel, "d", order)).toEqual(["a", "d"]);
    expect(cs.targets(sel, "b", order)).toEqual(["b"]);
    expect(cs.targets(cs.selectColumns(none, ["d"]), "d", order)).toEqual(["d"]);
  });

  test("type default cards, and columns that went away", () => {
    const def = cs.toggleDefaultCard(cs.pickColumn(none, "b", {}, order), "integer");
    expect(def.cardDef).toBe("integer");
    expect(cs.cardColumn(def)).toBeNull();
    expect(cs.toggleDefaultCard(def, "integer").cardDef).toBeNull();
    const pruned = cs.pruneSelection(cs.selectColumns(none, ["a", "z"]), order);
    expect(pruned.sel).toEqual(["a"]);
    expect(cs.pruneSelection(cs.selectColumns(none, ["z"]), order)).toEqual(none);
  });
});
