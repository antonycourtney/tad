import * as reltab from "reltab";
import {
  defaultColPivotOptions,
  VIEW_PARAMS_FORMAT_VERSION,
  ViewParams,
} from "../src/ViewParams";

// What a .tad file holds: viewParams.toJS(), through JSON.
const saved = (vp: ViewParams): any => JSON.parse(JSON.stringify(vp.toJS()));

const schema = new reltab.Schema(
  reltab.DuckDBDialect,
  ["region", "quantity", "unit_price", "order_date"],
  {
    region: { displayName: "region", columnType: "VARCHAR" },
    quantity: { displayName: "quantity", columnType: "INTEGER" },
    unit_price: { displayName: "unit_price", columnType: "DOUBLE" },
    order_date: { displayName: "order_date", columnType: "DATE" },
  }
);

// A view as saved by version 4 (before the Direct design's fields):
const v4Saved = {
  showRoot: true,
  showColumnHistograms: false,
  displayColumns: ["quantity", "region"],
  vpivots: ["region"],
  pivotLeafColumn: null,
  sortKey: [["quantity", false]],
  openPaths: { _rep: {} },
  aggMap: { unit_price: "avg" },
  defaultFormats: {},
  columnFormats: {},
  showHiddenCols: false,
};

describe("ViewParams version 5", () => {
  test("the version is 5", () => {
    expect(VIEW_PARAMS_FORMAT_VERSION).toBe(5);
  });

  test("version 4 files load with the new fields' defaults", () => {
    const vp = ViewParams.deserialize(v4Saved, 4);
    expect(vp.displayColumns).toEqual(["quantity", "region"]);
    expect(vp.vpivots).toEqual(["region"]);
    expect(vp.aggMap).toEqual({ unit_price: "avg" });
    expect(vp.columnOrder).toEqual([]);
    expect(vp.pivotHidden).toEqual([]);
    expect(vp.calcColumns).toEqual([]);
    expect(vp.colPivot).toEqual([]);
    expect(vp.values).toEqual([]);
    expect(vp.colPivotOptions).toEqual(defaultColPivotOptions);
    expect(vp.defaultAggs).toEqual({});
    expect(vp.defaultColors).toEqual({});
    expect(vp.columnColors).toEqual({});
  });

  test("version 4: the list's order is the shown columns, then the rest in table order", () => {
    const vp = ViewParams.deserialize(v4Saved, 4);
    expect(vp.orderedColumns(schema.columns)).toEqual([
      "quantity",
      "region",
      "unit_price",
      "order_date",
    ]);
  });

  test("the new fields round-trip", () => {
    const vp = (
      ViewParams.deserialize(v4Saved, 4)
        .set("columnOrder", ["region", "order_date", "quantity", "unit_price"])
        .set("pivotHidden", ["region"])
        .set("calcColumns", [
          { id: "order_year", sql: "year(order_date)", type: "BIGINT" },
          { id: "order_q", sql: "date_trunc('quarter', order_date)", type: "DATE", grain: "quarter" },
        ])
        .set("colPivot", ["order_q"])
        .set("values", ["quantity"])
        .set("colPivotOptions", { ...defaultColPivotOptions, valuesAt: "bottom", valueNames: { quantity: "Qty" } })
        .set("defaultColors", { integer: { on: true, palette: "greens" } })
        .set("columnColors", { quantity: { palette: "blues", reversed: true, by: "unit_price" } }) as ViewParams
    ).setDefaultAggFn("real", "avg");
    const back = ViewParams.deserialize(saved(vp));
    for (const field of [
      "columnOrder",
      "pivotHidden",
      "calcColumns",
      "colPivot",
      "values",
      "colPivotOptions",
      "defaultAggs",
      "defaultColors",
      "columnColors",
      "displayColumns",
      "vpivots",
      "aggMap",
    ] as const) {
      expect(back.get(field)).toEqual(vp.get(field));
    }
  });

  test("a version 5 file still has what version 4 reads", () => {
    const vp = ViewParams.deserialize(v4Saved, 4)
      .set("columnOrder", ["region", "quantity"])
      .set("colPivot", ["order_date"]) as ViewParams;
    const js = saved(vp);
    // Version 4 builds its ViewParams from these fields, and ignores the rest:
    expect(js.displayColumns).toEqual(["quantity", "region"]);
    expect(js.vpivots).toEqual(["region"]);
    expect(js.sortKey).toEqual([["quantity", false]]);
    expect(js.aggMap).toEqual({ unit_price: "avg" });
  });

  test("column pivot options missing from a file get defaults", () => {
    const vp = ViewParams.deserialize({ ...v4Saved, colPivotOptions: { valuesAt: "bottom" } });
    expect(vp.colPivotOptions).toEqual({ ...defaultColPivotOptions, valuesAt: "bottom" });
  });
});

describe("orderedColumns", () => {
  test("columns missing from the order follow, and unknown ones are dropped", () => {
    const vp = new ViewParams({ columnOrder: ["unit_price", "gone", "region"] });
    expect(vp.orderedColumns(schema.columns)).toEqual([
      "unit_price",
      "region",
      "quantity",
      "order_date",
    ]);
  });
});

describe("aggregation defaults by type", () => {
  test("reltab's defaults, until a type default is set", () => {
    const vp = new ViewParams();
    expect(vp.getAggFn(schema, "quantity")).toBe("sum");
    expect(vp.getAggFn(schema, "region")).toBe("uniq");
    expect(vp.getAggFn(schema, "order_date")).toBe("uniq");
  });

  test("a type default applies to that type's columns without their own", () => {
    const vp = new ViewParams()
      .setDefaultAggFn("real", "avg")
      .setDefaultAggFn("string", "countDistinct")
      .setAggFn("quantity", "max");
    expect(vp.getAggFn(schema, "unit_price")).toBe("avg");
    expect(vp.getAggFn(schema, "region")).toBe("countDistinct");
    expect(vp.getAggFn(schema, "quantity")).toBe("max");
    // Clearing the column's own goes back to its type's default:
    expect(vp.clearAggFn("quantity").getAggFn(schema, "quantity")).toBe("sum");
    // Clearing the type default goes back to reltab's:
    expect(vp.setDefaultAggFn("real", null).getAggFn(schema, "unit_price")).toBe("sum");
  });

  test("a type default the type can't use is ignored", () => {
    const vp = new ViewParams().setDefaultAggFn("string", "sum");
    expect(vp.getAggFn(schema, "region")).toBe("uniq");
  });
});

describe("an average's format", () => {
  // In a pivot, an average is real (quantity's, here); in the table, quantity is an integer:
  const pivotSchema = new reltab.Schema(
    reltab.DuckDBDialect,
    ["quantity", "unit_price"],
    {
      quantity: { displayName: "quantity", columnType: "DOUBLE" },
      unit_price: { displayName: "unit_price", columnType: "DOUBLE" },
    }
  );
  const enUSLike = (1234.5).toLocaleString() === "1,234.5";
  const localeTest = enUSLike ? test : test.skip;

  test("is its column's type's", () => {
    const vp = new ViewParams();
    expect(vp.formatKind(pivotSchema, "quantity", schema)).toBe("integer");
    expect(vp.formatKind(pivotSchema, "unit_price", schema)).toBe("real");
    expect(vp.formatKind(pivotSchema, "quantity")).toBe("real");
    expect(vp.getColumnFormat(pivotSchema, "quantity", schema)).toBe(vp.defaultFormats.get("integer"));
  });

  localeTest("shows an integer column's average as a whole number, under Automatic", () => {
    const vp = new ViewParams();
    expect(vp.getColumnFormatter(pivotSchema, "quantity", schema)(1234.5678)).toBe("1,235");
    expect(vp.getColumnFormatter(pivotSchema, "unit_price", schema)(1234.5678)).toBe("1,234.5678");
  });
});
