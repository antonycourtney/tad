import * as reltab from "reltab";
import { spreadColumns } from "aggtree";
import { combineStats, crosstabOf, makeSpread, Spread, spreadSortKey, stackedHeader } from "../src/colPivots";
import { canColor, colorSources, columnColors, defaultColorSource } from "../src/colorScales";
import { ViewParams } from "../src/ViewParams";
import * as edits from "../src/columnEdits";

const columns = ["order_id", "region", "quarter", "product", "quantity", "revenue", "note"];
const schema = new reltab.Schema(reltab.DuckDBDialect, columns, {
  order_id: { displayName: "order_id", columnType: "INTEGER" },
  region: { displayName: "region", columnType: "VARCHAR" },
  quarter: { displayName: "quarter", columnType: "VARCHAR" },
  product: { displayName: "product", columnType: "VARCHAR" },
  quantity: { displayName: "quantity", columnType: "INTEGER" },
  revenue: { displayName: "revenue", columnType: "DOUBLE" },
  note: { displayName: "note", columnType: "VARCHAR" },
});
const vp0 = new ViewParams({ displayColumns: columns.slice() });

const spreadOf = (values: string[], colPivot: string[], keys: reltab.Scalar[][], below = false, subtotals = true): Spread => ({
  values,
  colPivot,
  keys,
  total: keys.length,
  columns: spreadColumns(values, colPivot, keys, { subtotals: subtotals && colPivot.length > 1, totals: true, valuesBelow: below }),
  sources: [],
  sourceOf: {},
});
const keyText = (_i: number, v: reltab.Scalar) => (v === null ? "NULL" : String(v));
const cellsAt = (h: ReturnType<typeof stackedHeader>, row: number) =>
  h.cells.filter((c) => c.row === row).map((c) => `${c.label}:${c.from}-${c.to}${c.rows > 1 ? `/${c.rows}` : ""}`);

describe("the stacked header", () => {
  test("one column pivot column, one value: a block over its keys and total", () => {
    const sp = spreadOf(["revenue"], ["quarter"], [["Q1"], ["Q2"]]);
    const h = stackedHeader(sp, false, keyText, (v) => v, () => "Sum");
    expect(h.rows).toBe(2);
    expect(cellsAt(h, 0)).toEqual(["revenue:_tad_cp0_0-revenue"]);
    expect(h.cells[0]).toMatchObject({ value: true, leaf: false, agg: "Sum", sortId: "revenue" });
    expect(cellsAt(h, 1)).toEqual(["Q1:_tad_cp0_0-_tad_cp0_0", "Q2:_tad_cp0_1-_tad_cp0_1", "Total:revenue-revenue"]);
    expect(h.cells.filter((c) => c.leaf).map((c) => c.sortId)).toEqual(['revenue@["Q1"]', 'revenue@["Q2"]', "revenue"]);
    expect(h.totals).toEqual(["revenue"]);
    expect(h.blockEnds).toEqual(["revenue"]);
    expect(h.valueOf["_tad_cp0_1"]).toBe("revenue");
  });

  test("two column pivot columns: groups, a total for each, and the total over two rows", () => {
    const sp = spreadOf(["revenue"], ["region", "quarter"], [["East", "Q1"], ["East", "Q2"], ["West", "Q1"]]);
    const h = stackedHeader(sp, false, keyText, (v) => v);
    expect(h.rows).toBe(3);
    expect(cellsAt(h, 1)).toEqual(["East:_tad_cp0_0-_tad_cp0_2", "West:_tad_cp0_3-_tad_cp0_4", "Total:revenue-revenue/2"]);
    expect(cellsAt(h, 2)).toEqual([
      "Q1:_tad_cp0_0-_tad_cp0_0",
      "Q2:_tad_cp0_1-_tad_cp0_1",
      "Total:_tad_cp0_2-_tad_cp0_2",
      "Q1:_tad_cp0_3-_tad_cp0_3",
      "Total:_tad_cp0_4-_tad_cp0_4",
    ]);
    const sub = h.cells.find((c) => c.from === "_tad_cp0_2")!;
    expect(sub).toMatchObject({ leaf: true, total: true, sortId: 'revenue@Σ["East"]', title: "Sort by revenue in East total" });
    // The grand total is a leaf too (it reaches the bottom):
    expect(h.cells.find((c) => c.from === "revenue")).toMatchObject({ leaf: true, rows: 2 });
    expect(h.totals).toEqual(["_tad_cp0_2", "_tad_cp0_4", "revenue"]);
  });

  test("the values below: the keys over them, with the aggregation in the names", () => {
    const sp = spreadOf(["revenue", "quantity"], ["quarter"], [["Q1"], ["Q2"]], true);
    const h = stackedHeader(sp, true, keyText, (v) => v, () => "Sum");
    expect(cellsAt(h, 0)).toEqual(["Q1:_tad_cp0_0-_tad_cp1_0", "Q2:_tad_cp0_1-_tad_cp1_1", "Total:revenue-quantity"]);
    expect(cellsAt(h, 1)).toEqual([
      "revenue · Sum:_tad_cp0_0-_tad_cp0_0",
      "quantity · Sum:_tad_cp1_0-_tad_cp1_0",
      "revenue · Sum:_tad_cp0_1-_tad_cp0_1",
      "quantity · Sum:_tad_cp1_1-_tad_cp1_1",
      "revenue · Sum:revenue-revenue",
      "quantity · Sum:quantity-quantity",
    ]);
    // Each key's columns end a block:
    expect(h.blockEnds).toEqual(["_tad_cp1_0", "_tad_cp1_1", "quantity"]);
  });

  test("with one value, the values stay above", () => {
    const sp = spreadOf(["revenue"], ["quarter"], [["Q1"]], true);
    const h = stackedHeader(sp, true, keyText, (v) => v, () => "Sum");
    expect(cellsAt(h, 0)).toEqual(["revenue:_tad_cp0_0-revenue"]);
  });
});

describe("sorting by a spread column", () => {
  const sp = spreadOf(["revenue"], ["quarter"], [["Q1"], ["Q2"]]);
  test("sort ids become the columns' ids; keys that aren't shown are dropped", () => {
    expect(
      spreadSortKey(
        [
          ['revenue@["Q2"]', false],
          ['revenue@["Q9"]', true],
          ["revenue", true],
          ["note", true],
        ],
        sp.columns
      )
    ).toEqual([
      ["_tad_cp0_1", false],
      ["revenue", true],
      ["note", true],
    ]);
  });
});

test("a value's key columns share one range", () => {
  expect(
    combineStats([
      { lo: 1, hi: 5, mean: 2, count: 2 },
      { lo: null, hi: null, mean: null, count: 0 },
      { lo: -3, hi: 4, mean: 4, count: 2 },
    ])
  ).toEqual({ lo: -3, hi: 5, mean: 3, count: 4 });
});

describe("the pivot's shelves", () => {
  test("crosstabOf needs a column and a value the table has", () => {
    expect(crosstabOf(vp0, schema)).toBeNull();
    const vp = vp0.set("colPivot", ["quarter", "gone"]).set("values", ["revenue"]) as ViewParams;
    expect(crosstabOf(vp, schema)).toEqual({ colPivot: ["quarter"], values: ["revenue"] });
  });

  test("making columns from a column picks a value, and hides the column", () => {
    const sorted = vp0.set("sortKey", [["quantity", false]]) as ViewParams;
    const { vp, hidden } = edits.setPivotRole(sorted, columns, schema, ["quarter"], "cols");
    expect(vp.colPivot).toEqual(["quarter"]);
    expect(vp.values).toEqual(["quantity"]); // the sorted number column
    expect(hidden).toEqual(["quarter"]);
    expect(vp.displayColumns).not.toContain("quarter");
    // Otherwise the first shown number column (not an id):
    expect(edits.setPivotRole(vp0, columns, schema, ["quarter"], "cols").vp.values).toEqual(["quantity"]);
    expect(edits.defaultValues(vp0.set("displayColumns", ["note", "revenue"]) as ViewParams, schema, "quarter")).toEqual([
      "revenue",
    ]);
  });

  test("a column is in one place in the pivot; the Pivot box cycles Rows, Columns, off", () => {
    let vp = edits.setPivotRole(vp0, columns, schema, ["region"], "rows").vp;
    expect(vp.vpivots).toEqual(["region"]);
    expect(edits.nextPivotRole(edits.pivotRole(vp, "region"))).toBe("cols");
    vp = edits.setPivotRole(vp, columns, schema, ["region"], "cols").vp;
    expect(vp.vpivots).toEqual([]);
    expect(vp.colPivot).toEqual(["region"]);
    expect(vp.displayColumns).not.toContain("region"); // still hidden: it's still in the pivot
    expect(edits.nextPivotRole(edits.pivotRole(vp, "region"))).toBeNull();
    vp = edits.setPivotRole(vp, columns, schema, ["region"], null).vp;
    expect(vp.colPivot).toEqual([]);
    expect(vp.displayColumns).toContain("region"); // shown again
    expect(edits.nextPivotRole("vals")).toBe("rows");
  });

  test("only numbers are values", () => {
    const vp = edits.setPivotRole(vp0, columns, schema, ["note", "revenue"], "vals").vp;
    expect(vp.values).toEqual(["revenue"]);
  });

  test("a drag onto a shelf takes the column off the others", () => {
    let vp = edits.setPivotRole(vp0, columns, schema, ["region", "product"], "rows").vp;
    vp = edits.setShelf(vp, columns, schema, "colPivot", ["product"]).vp;
    expect(vp.vpivots).toEqual(["region"]);
    expect(vp.colPivot).toEqual(["product"]);
    expect(vp.values).toEqual(["quantity"]);
    vp = edits.setShelf(vp, columns, schema, "values", ["revenue", "note"]).vp;
    expect(vp.values).toEqual(["revenue"]);
  });

  test("renaming or deleting a value changes its sort ids and name", () => {
    let vp = vp0
      .set("colPivot", ["quarter"])
      .set("values", ["revenue"])
      .set("sortKey", [['revenue@["Q1"]', false], ["quantity", true]])
      .set("colPivotOptions", { ...vp0.colPivotOptions, valueNames: { revenue: "Sales" } }) as ViewParams;
    const renamed = edits.renameColumn(vp, "revenue", "rev");
    expect(renamed.values).toEqual(["rev"]);
    expect(renamed.sortKey).toEqual([['rev@["Q1"]', false], ["quantity", true]]);
    expect(renamed.colPivotOptions.valueNames).toEqual({ rev: "Sales" });
    const gone = edits.deleteColumns(vp, ["revenue"]);
    expect(gone.values).toEqual([]);
    expect(gone.sortKey).toEqual([["quantity", true]]);
    expect(edits.deleteColumns(vp, ["quarter"]).colPivot).toEqual([]);
  });
});

describe("colouring by another column", () => {
  test("only by a number column of the table, other than itself", () => {
    const on = (by: string) => edits.setColorBy(edits.setColorPalette(vp0, schema, ["revenue"], "rdbu").vp, ["revenue"], by);
    expect(columnColors(on("quantity"), schema, "revenue")?.by).toBe("quantity");
    expect(columnColors(on("note"), schema, "revenue")?.by).toBeNull();
    expect(columnColors(on("gone"), schema, "revenue")?.by).toBeNull();
    // Itself, or "": its own values, with no setting left.
    expect(on("revenue").columnColors.revenue).toEqual({ on: true, palette: "rdbu" });
    expect(edits.setColorBy(on("quantity"), ["revenue"], "").columnColors.revenue).toEqual({ on: true, palette: "rdbu" });
  });

  test("any column can be coloured by a number column; only a number column by its own values", () => {
    const sorted = vp0.set("sortKey", [["revenue", true]]) as ViewParams;
    expect(defaultColorSource(sorted, schema, "region")).toBe("revenue");
    // Not sorted by a number: the first shown number column (not itself).
    expect(defaultColorSource(vp0, schema, "region")).toBe("order_id");
    expect(defaultColorSource(vp0, schema, "order_id")).toBe("quantity");
    expect(canColor(schema, "note")).toBe(true);
    expect(canColor(schema, "gone")).toBe(false);
    expect(colorSources(schema, "revenue")).toEqual(["order_id", "quantity"]);
    const t = edits.setColorPalette(sorted, schema, ["note"], "purples").vp;
    expect(columnColors(t, schema, "note")?.by).toBe("revenue");
    // A text column whose source went away isn't coloured:
    const gone = t.set("columnColors", { note: { ...t.columnColors.note, by: "gone" } }) as ViewParams;
    expect(columnColors(gone, schema, "note")).toBeNull();
  });

  test("under a column pivot, the source is spread too, for the same keys", () => {
    const opts = { subtotals: false, totals: true, valuesBelow: false };
    const sp = makeSpread(["quarter"], ["revenue"], { revenue: "quantity" }, [["Q1"], ["Q2"]], 2, opts);
    expect(sp.columns.map((c) => c.id)).toEqual(["_tad_cp0_0", "_tad_cp0_1", "revenue"]);
    expect(sp.sources.map((c) => [c.id, c.value, c.key])).toEqual([
      ["_tad_cp1_0", "quantity", ["Q1"]],
      ["_tad_cp1_1", "quantity", ["Q2"]],
    ]);
    expect(sp.sourceOf).toEqual({ _tad_cp0_0: "_tad_cp1_0", _tad_cp0_1: "_tad_cp1_1" });
    // Subtotals take the source's subtotal for the same key; the totals take the source's plain aggregate.
    const sub = makeSpread(["region", "quarter"], ["revenue"], { revenue: "quantity" }, [["E", "Q1"], ["E", "Q2"]], 2, {
      ...opts,
      subtotals: true,
    });
    const vals = sub.columns.filter((c) => c.value === "revenue");
    expect(vals.map((c) => c.kind).sort()).toEqual(["key", "key", "sub", "tot"]);
    for (const c of vals.filter((c) => c.kind !== "tot")) {
      const src = sub.sources.find((s) => s.id === sub.sourceOf[c.id])!;
      expect([src.value, src.kind, src.key]).toEqual(["quantity", c.kind, c.key]);
    }
    expect(sub.sources.some((s) => s.kind === "tot")).toBe(false);
    expect(sub.sourceOf.revenue).toBeUndefined();
    // A source that's a value too isn't spread twice:
    const two = makeSpread(["quarter"], ["revenue", "quantity"], { revenue: "quantity" }, [["Q1"]], 1, opts);
    expect(two.sources).toEqual([]);
    expect(two.sourceOf).toEqual({ _tad_cp0_0: "_tad_cp1_0" });
  });
});
