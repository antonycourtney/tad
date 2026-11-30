import * as reltab from "reltab";
import { NumFormatOptions } from "../src/NumFormatOptions";
import { TextFormatOptions } from "../src/TextFormatOptions";
import { ViewParams } from "../src/ViewParams";
import * as edits from "../src/columnEdits";

const columns = ["region", "country", "quantity", "unit_price", "note"];
const schema = new reltab.Schema(reltab.DuckDBDialect, columns, {
  region: { displayName: "region", columnType: "VARCHAR" },
  country: { displayName: "country", columnType: "VARCHAR" },
  quantity: { displayName: "quantity", columnType: "INTEGER" },
  unit_price: { displayName: "unit_price", columnType: "DOUBLE" },
  note: { displayName: "note", columnType: "VARCHAR" },
});

const vp0 = new ViewParams({ displayColumns: columns.slice() });

describe("show and hide", () => {
  test("rows don't move in the list when their columns are hidden or shown", () => {
    const hid = edits.setShown(vp0, columns, ["country", "unit_price"], false);
    expect(hid.displayColumns).toEqual(["region", "quantity", "note"]);
    expect(hid.orderedColumns(columns)).toEqual(columns);
    const back = edits.setShown(hid, columns, ["unit_price"], true);
    expect(back.displayColumns).toEqual(["region", "quantity", "unit_price", "note"]);
    expect(back.orderedColumns(columns)).toEqual(columns);
  });

  test("a version 4 view's hidden columns keep their place after the shown ones", () => {
    // displayColumns in a custom order, note hidden:
    const v4 = new ViewParams({ displayColumns: ["quantity", "region", "country", "unit_price"] });
    const shown = edits.setShown(v4, columns, ["note"], true);
    expect(shown.displayColumns).toEqual(["quantity", "region", "country", "unit_price", "note"]);
    const hidden = edits.setShown(v4, columns, ["region"], false);
    expect(hidden.orderedColumns(columns)).toEqual(["quantity", "region", "country", "unit_price", "note"]);
  });

  test("show only", () => {
    const vp = edits.showOnly(vp0, columns, ["unit_price", "region"]);
    expect(vp.displayColumns).toEqual(["region", "unit_price"]);
  });
});

describe("order", () => {
  test("moving a row moves its column, shown or not", () => {
    const hid = edits.setShown(vp0, columns, ["country"], false);
    const moved = edits.moveColumn(hid, columns, "note", "region");
    expect(moved.orderedColumns(columns)).toEqual(["note", "region", "country", "quantity", "unit_price"]);
    expect(moved.displayColumns).toEqual(["note", "region", "quantity", "unit_price"]);
    const hiddenMoved = edits.moveColumn(moved, columns, "country", null);
    expect(hiddenMoved.orderedColumns(columns)).toEqual(["note", "region", "quantity", "unit_price", "country"]);
    expect(hiddenMoved.displayColumns).toEqual(["note", "region", "quantity", "unit_price"]);
  });

  test("reordering the shown columns (in the grid) leaves hidden ones in place", () => {
    const hid = edits.setShown(vp0, columns, ["country"], false);
    const vp = edits.reorderShown(hid, columns, ["quantity", "region", "unit_price", "note"]);
    expect(vp.orderedColumns(columns)).toEqual(["quantity", "country", "region", "unit_price", "note"]);
    expect(vp.displayColumns).toEqual(["quantity", "region", "unit_price", "note"]);
  });
});

describe("the pivot rule", () => {
  test("pivoting hides a column, and unpivoting shows it again", () => {
    const { vp, hidden } = edits.setPivotRows(vp0, columns, ["region"], true);
    expect(vp.vpivots).toEqual(["region"]);
    expect(hidden).toEqual(["region"]);
    expect(vp.displayColumns).not.toContain("region");
    expect(vp.pivotHidden).toEqual(["region"]);
    const off = edits.setPivotRows(vp, columns, ["region"], false);
    expect(off.vp.vpivots).toEqual([]);
    expect(off.vp.displayColumns).toEqual(columns);
    expect(off.vp.pivotHidden).toEqual([]);
  });

  test("a hidden column stays hidden after leaving the pivot", () => {
    const hid = edits.setShown(vp0, columns, ["country"], false);
    const { vp, hidden } = edits.setPivotRows(hid, columns, ["country"], true);
    expect(hidden).toEqual([]);
    const off = edits.setPivotRows(vp, columns, ["country"], false);
    expect(off.vp.displayColumns).not.toContain("country");
  });

  test("showing a pivoted column by hand keeps it shown after unpivoting", () => {
    const { vp } = edits.setPivotRows(vp0, columns, ["region"], true);
    const shown = edits.setShown(vp, columns, ["region"], true);
    expect(shown.pivotHidden).toEqual([]);
    const off = edits.setPivotRows(shown, columns, ["region"], false);
    expect(off.vp.displayColumns).toContain("region");
  });

  test("columns join the pivot in the list's order, after those already in it", () => {
    const one = edits.setPivotRows(vp0, columns, ["country"], true).vp;
    const { vp, hidden } = edits.setPivotRows(one, columns, ["unit_price", "region"], true);
    expect(vp.vpivots).toEqual(["country", "region", "unit_price"]);
    expect(hidden).toEqual(["region", "unit_price"]);
  });

  test("reordering the pivot changes nothing else", () => {
    const one = edits.setPivotRows(vp0, columns, ["country", "region"], true).vp;
    const { vp, hidden } = edits.setPivots(one, columns, ["country", "region"].reverse());
    expect(vp.vpivots).toEqual(["country", "region"].reverse());
    expect(hidden).toEqual([]);
    expect(vp.displayColumns).toEqual(one.displayColumns);
  });
});

describe("sort", () => {
  test("a box cycles ascending, descending, off, and leaves other keys", () => {
    const a = edits.cycleSort(vp0, "quantity");
    expect(a.sortKey).toEqual([["quantity", true]]);
    const b = edits.cycleSort(edits.cycleSort(a, "region"), "quantity");
    expect(b.sortKey).toEqual([["quantity", false], ["region", true]]);
    expect(edits.cycleSort(b, "quantity").sortKey).toEqual([["region", true]]);
  });

  test("several at once: added in list order, or their direction changed", () => {
    const a = edits.setSortDir(vp0, columns, ["unit_price", "region"], "asc");
    expect(a.sortKey).toEqual([["region", true], ["unit_price", true]]);
    const b = edits.setSortDir(a, columns, ["unit_price", "quantity"], "desc");
    expect(b.sortKey).toEqual([["region", true], ["unit_price", false], ["quantity", false]]);
    expect(edits.setSortDir(b, columns, ["region", "quantity"], null).sortKey).toEqual([["unit_price", false]]);
  });
});

describe("aggregation", () => {
  test("only columns that can use it take it", () => {
    const { vp, applied } = edits.setAggs(vp0, schema, ["quantity", "region", "unit_price"], "avg");
    expect(applied).toEqual(["quantity", "unit_price"]);
    expect(vp.aggMap).toEqual({ quantity: "avg", unit_price: "avg" });
    expect(edits.clearAggs(vp, ["quantity"]).aggMap).toEqual({ unit_price: "avg" });
  });
});

describe("formats", () => {
  test("a change applies to each column from its own current format", () => {
    const vp = edits.setFormats(vp0, schema, ["quantity", "unit_price"], (f) =>
      f instanceof NumFormatOptions ? { formatMethod: "toLocaleString", decimalPlaces: 1 } : null
    );
    const q = vp.columnFormats.get("quantity") as NumFormatOptions;
    const u = vp.columnFormats.get("unit_price") as NumFormatOptions;
    expect([q.formatMethod, q.decimalPlaces]).toEqual(["toLocaleString", 1]);
    expect([u.formatMethod, u.decimalPlaces]).toEqual(["toLocaleString", 1]);
    // Integers keep their default's commas:
    expect(q.commas).toBe(true);
    expect(edits.clearFormats(vp, ["quantity"]).columnFormats.has("quantity")).toBe(false);
  });

  test("text columns are left out of number changes", () => {
    const vp = edits.setFormats(vp0, schema, ["region", "quantity"], (f) =>
      f instanceof NumFormatOptions ? { commas: false } : null
    );
    expect(vp.columnFormats.has("region")).toBe(false);
    const links = edits.setFormats(vp, schema, ["region"], (f) =>
      f instanceof TextFormatOptions ? { urlsAsHyperlinks: false } : null
    );
    expect((links.columnFormats.get("region") as TextFormatOptions).urlsAsHyperlinks).toBe(false);
  });

  test("type defaults change, and go back to Tad's", () => {
    const vp = edits.setDefaultFormat(vp0, "real", { formatMethod: "toLocaleString", decimalPlaces: 3 });
    expect((vp.defaultFormats.real as NumFormatOptions).decimalPlaces).toBe(3);
    const back = edits.setDefaultFormat(vp, "real", null);
    expect((back.defaultFormats.real as NumFormatOptions).formatMethod).toBe("auto");
  });

  test("reset the display", () => {
    const vp = edits
      .setAggs(vp0, schema, ["quantity"], "avg")
      .vp.setColumnFormat("quantity", new NumFormatOptions({ decimalPlaces: 4 }));
    expect(edits.hasOwnDisplay(vp, "quantity")).toBe(true);
    const reset = edits.resetDisplay(vp, ["quantity"]);
    expect(edits.hasOwnDisplay(reset, "quantity")).toBe(false);
  });
});

describe("colours by value", () => {
  test("a palette colours number columns by their own values, and text columns by a number column's", () => {
    const { vp, applied } = edits.setColorPalette(vp0, schema, ["quantity", "note", "unit_price"], "oranges");
    expect(applied).toEqual(["quantity", "note", "unit_price"]);
    expect(vp.columnColors).toEqual({
      quantity: { on: true, palette: "oranges" },
      // (No column is sorted: the first shown number column.)
      note: { on: true, palette: "oranges", by: "quantity" },
      unit_price: { on: true, palette: "oranges" },
    });
    // A text column's source is the sorted number column, and stays when its palette changes:
    const sorted = vp0.set("sortKey", [["unit_price", false]]) as ViewParams;
    const t = edits.setColorPalette(sorted, schema, ["region"], "greens").vp;
    expect(t.columnColors.region).toEqual({ on: true, palette: "greens", by: "unit_price" });
    const by = edits.setColorBy(t, ["region"], "quantity");
    expect(edits.setColorPalette(by, schema, ["region"], "blues").vp.columnColors.region?.by).toBe("quantity");
    // No colors: nothing of its own (there's no type default for text).
    expect(edits.setColorPalette(t, schema, ["region"], null).vp.columnColors).toEqual({});
  });

  test("a text column can't be coloured without a number column to go by", () => {
    const texts = new reltab.Schema(reltab.DuckDBDialect, ["region", "note"], {
      region: { displayName: "region", columnType: "VARCHAR" },
      note: { displayName: "note", columnType: "VARCHAR" },
    });
    const vp = new ViewParams({ displayColumns: ["region", "note"] });
    expect(edits.setColorPalette(vp, texts, ["region", "note"], "blues").applied).toEqual([]);
  });

  test("no colors: nothing of its own, or off when its type default colours it", () => {
    const colored = edits.setColorPalette(vp0, schema, ["quantity"], "greens").vp;
    expect(edits.setColorPalette(colored, schema, ["quantity"], null).vp.columnColors).toEqual({});
    const byDefault = edits.setDefaultColors(vp0, "integer", { on: true });
    expect(edits.setColorPalette(byDefault, schema, ["quantity"], null).vp.columnColors).toEqual({
      quantity: { on: false },
    });
  });

  test("one setting at a time, and back to the default's", () => {
    const vp1 = edits.setColorPalette(vp0, schema, ["quantity"], "rdbu").vp;
    const vp2 = edits.setColorField(vp1, ["quantity"], "center", "mean");
    expect(vp2.columnColors.quantity).toEqual({ on: true, palette: "rdbu", center: "mean" });
    const vp3 = edits.clearColors(vp2, ["quantity"]);
    expect(vp3.columnColors.quantity).toEqual({ center: "mean" });
    expect(edits.setColorField(vp3, ["quantity"], "center", undefined).columnColors).toEqual({});
  });

  test("a type default keeps only what differs from Tad's", () => {
    const on = edits.setDefaultColors(vp0, "real", { on: true, palette: "blues" });
    expect(on.defaultColors).toEqual({ real: { on: true } });
    const off = edits.setDefaultColors(on, "real", { on: false });
    expect(off.defaultColors).toEqual({});
    const flipped = edits.setDefaultColors(on, "real", { reversed: true });
    expect(flipped.defaultColors).toEqual({ real: { on: true, reversed: true } });
    expect(edits.resetTypeDefault(flipped, "real").defaultColors).toEqual({});
  });
});

describe("a view saved before 1.0, which calls the row count Rec", () => {
  const ROWS = "__tad_row_count";
  const withCount = new reltab.Schema(reltab.DuckDBDialect, [...columns, ROWS], {
    ...Object.fromEntries(columns.map((c) => [c, schema.columnMetadata[c]])),
    [ROWS]: { displayName: "Row count", columnType: "INTEGER" },
  });
  const old = ViewParams.deserialize(
    {
      showRoot: false,
      displayColumns: ["region", "quantity", "Rec"],
      vpivots: ["region"],
      sortKey: [["Rec", false]],
      openPaths: { _rep: {} },
      aggMap: { Rec: "sum", quantity: "avg" },
      columnFormats: { Rec: { type: "NumFormatOptions", formatMethod: "toLocaleString", decimalPlaces: 0, commas: true } },
    },
    2
  );

  test("uses the row count column wherever it named Rec", () => {
    const vp = edits.withRecordCountId(old, withCount, true);
    expect(vp.displayColumns).toEqual(["region", "quantity", ROWS]);
    expect(vp.sortKey).toEqual([[ROWS, false]]);
    expect(vp.aggMap).toEqual({ [ROWS]: "sum", quantity: "avg" });
    expect(vp.columnFormats.has(ROWS)).toBe(true);
    expect(vp.columnFormats.has("Rec")).toBe(false);
  });

  test("leaves it alone when Rec is the table's own column, or a calculated one, or there's no row count", () => {
    const ownRec = new reltab.Schema(reltab.DuckDBDialect, ["Rec", ...withCount.columns], {
      ...withCount.columnMetadata,
      Rec: { displayName: "Rec", columnType: "INTEGER" },
    });
    expect(edits.withRecordCountId(old, ownRec, true)).toBe(old);
    const calcRec = old.set("calcColumns", [{ id: "Rec", sql: "quantity * 2", type: "INTEGER" }]) as ViewParams;
    expect(edits.withRecordCountId(calcRec, withCount, true)).toBe(calcRec);
    expect(edits.withRecordCountId(old, schema, false)).toBe(old);
  });

  test("a view that doesn't name Rec is the same view", () => {
    expect(edits.withRecordCountId(vp0, withCount, true)).toBe(vp0);
  });
});
