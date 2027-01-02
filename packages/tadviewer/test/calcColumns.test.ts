import * as reltab from "reltab";
import {
  autoNameFor,
  calcBaseQuery,
  calcBaseSchema,
  calcFormatter,
  calcInfo,
  dependents,
  isLabelColumn,
  niceStep,
  orderCalcs,
  summaryText,
  TemplateItem,
  templatesFor,
  quoteId,
  referencedColumns,
  renameRefs,
  tokenize,
  totalsFormula,
  uniqueName,
} from "../src/calcColumns";
import * as edits from "../src/columnEdits";
import { isoOfDuckDBTime, TimeZoneFormatOptions } from "../src/TimeZoneFormatOptions";
import { DATE_FORMATS, DateFormatId, DateFormatOptions, formatDateAs, GRAIN_FORMATS } from "../src/DateFormatOptions";
import { NumFormatOptions } from "../src/NumFormatOptions";
import { ViewParams } from "../src/ViewParams";

const columns = ["region", "order_date", "quantity", "unit_price"];
const schema = new reltab.Schema(reltab.DuckDBDialect, columns, {
  region: { displayName: "region", columnType: "VARCHAR" },
  order_date: { displayName: "order_date", columnType: "DATE" },
  quantity: { displayName: "quantity", columnType: "INTEGER" },
  unit_price: { displayName: "unit_price", columnType: "DOUBLE" },
});

describe("names and tokens", () => {
  test("names are quoted when they aren't plain words, or are reserved", () => {
    expect(quoteId("revenue")).toBe("revenue");
    expect(quoteId("order")).toBe('"order"');
    expect(quoteId("unit price")).toBe('"unit price"');
    expect(quoteId('say "hi"')).toBe('"say ""hi"""');
  });

  test("tokens: names (quoted or not), text, numbers, operators, comments", () => {
    const toks = tokenize(`"unit price" * 2 || 'it''s' -- note`);
    expect(toks.map((t) => [t.t, t.v])).toEqual([
      ["id", "unit price"],
      ["op", "*"],
      ["num", "2"],
      ["op", "||"],
      ["str", "it's"],
      ["comment", "-- note"],
    ]);
  });

  test("references: columns, not functions or text", () => {
    expect(referencedColumns(`year(order_date) + quantity * 'region'`, columns)).toEqual([
      "order_date",
      "quantity",
    ]);
    expect(referencedColumns(`"Quantity"`, columns)).toEqual([]);
    expect(referencedColumns(`QUANTITY`, columns)).toEqual(["quantity"]);
  });

  test("renaming replaces references only, quoting as needed", () => {
    expect(renameRefs(`quantity * unit_price + quantity`, "quantity", "qty")).toBe(`qty * unit_price + qty`);
    expect(renameRefs(`year(year) + "year"`, "year", "the year")).toBe(`year("the year") + "the year"`);
    expect(renameRefs(`'quantity' || quantity`, "quantity", "n")).toBe(`'quantity' || n`);
  });

  test("unique names and dependents", () => {
    expect(uniqueName("order_year", ["order_year", "Order_Year_2"])).toBe("order_year_3");
    const calcs = [
      { id: "a", sql: "quantity * 2", type: "INTEGER" },
      { id: "b", sql: "a + 1", type: "INTEGER" },
      { id: "c", sql: "b * unit_price", type: "DOUBLE" },
      { id: "d", sql: "quantity", type: "INTEGER" },
    ];
    expect(dependents(calcs, "a")).toEqual(["b", "c"]);
    expect(dependents(calcs, "d")).toEqual([]);
  });
});

describe("the base query", () => {
  const calcs = [
    { id: "year", sql: "year(order_date)", type: "BIGINT" },
    { id: "bad", sql: "nope", type: "INTEGER" },
  ];
  test("the working calculated columns extend the table", () => {
    const q = calcBaseQuery(reltab.tableQuery("orders"), calcs, { bad: "no column nope" });
    expect(q.sqlExps()).toEqual(["year(order_date)"]);
    const s = calcBaseSchema(schema, calcs, { bad: "no column nope" });
    expect(s.columns).toEqual([...columns, "year"]);
    expect(s.columnType("year").kind).toBe("integer");
  });
});

describe("Of the totals (phase 6)", () => {
  const withCalc = (id: string, sql: string, type = "DOUBLE") =>
    calcBaseSchema(schema, [{ id, sql, type }], {});
  test("each column the formula names is summed, once", () => {
    const f = totalsFormula("(quantity * unit_price) / quantity", schema)!;
    expect(f.display).toBe("(sum(quantity) * sum(unit_price)) / sum(quantity)");
    expect(f.inputs).toEqual([
      ["sum", "quantity"],
      ["sum", "unit_price"],
    ]);
    expect(reltab.fillAggSlots(f.sql, (i) => `T${i}`)).toBe("(T0 * T1) / T0");
    // Quoted names, functions and other calculated columns:
    const s2 = withCalc("rev", "quantity * unit_price");
    const g = totalsFormula('round("rev" / Quantity, 2)', s2)!;
    expect(g.display).toBe('round(sum("rev") / sum(Quantity), 2)');
    expect(g.inputs.map(([, c]) => c)).toEqual(["rev", "quantity"]);
  });
  test("none for a formula that names no number column, or is a window", () => {
    expect(totalsFormula("1 + 2", schema)).toBeNull();
    expect(totalsFormula("length(region) + quantity", schema)).toBeNull();
    expect(totalsFormula("year(order_date)", schema)).toBeNull();
    expect(totalsFormula("quantity / sum(quantity) OVER ()", schema)).toBeNull();
  });
  test("the view offers it while the formula has totals, and the tree gets the formula", () => {
    const s2 = withCalc("margin", "unit_price / quantity");
    let vp = new ViewParams({ calcColumns: [{ id: "margin", sql: "unit_price / quantity", type: "DOUBLE" }] });
    const { vp: next, applied } = edits.setAggs(vp, s2, ["margin", "quantity"], "ofTotals");
    expect(applied).toEqual(["margin"]);
    expect(next.getAggFn(s2, "margin")).toBe("ofTotals");
    const spec = next.getAggSpec(s2, "margin") as reltab.AggFormula;
    expect(spec.inputs).toEqual([
      ["sum", "unit_price"],
      ["sum", "quantity"],
    ]);
    expect(spec.sqlType).toBe("DOUBLE");
    // Edited to name a text column: back to the default.
    const s3 = withCalc("margin", "length(region)", "BIGINT");
    const edited = next.set("calcColumns", [{ id: "margin", sql: "length(region)", type: "BIGINT" }]) as ViewParams;
    expect(edited.getAggFn(s3, "margin")).toBe("sum");
  });
});

describe("calculated column edits", () => {
  const vp0 = new ViewParams({ displayColumns: columns.slice() });
  const year = { id: "order_year", sql: "year(order_date)", type: "BIGINT" };

  test("a new column goes after its source, shown, with a template's format", () => {
    const fmt = new NumFormatOptions({ commas: false, decimalPlaces: 0, formatMethod: "toString" });
    const vp = edits.addCalcColumn(vp0, columns, year, "order_date", fmt);
    expect(vp.calcColumns).toEqual([year]);
    expect(vp.columnOrder).toEqual(["region", "order_date", "order_year", "quantity", "unit_price"]);
    expect(vp.displayColumns).toEqual(["region", "order_date", "order_year", "quantity", "unit_price"]);
    expect(vp.columnFormats.get("order_year")).toBe(fmt);
  });

  test("renaming reaches the other expressions, the pivot, sort, filter and settings", () => {
    let vp = edits.addCalcColumn(vp0, columns, year, "order_date");
    vp = edits.addCalcColumn(vp, columns.concat(["order_year"]), { id: "next", sql: "order_year + 1", type: "BIGINT" }, null);
    vp = vp
      .set("vpivots", ["order_year"])
      .set("sortKey", [["order_year", true]])
      .set("aggMap", { order_year: "max" })
      .set("columnColors", { quantity: { on: true, by: "order_year" } })
      .set("filterExp", reltab.and().gt(reltab.col("order_year"), reltab.constVal(2020))) as ViewParams;
    const r = edits.renameColumn(vp, "order_year", "yr");
    expect(r.calcColumns.map((c) => [c.id, c.sql])).toEqual([
      ["yr", "year(order_date)"],
      ["next", "yr + 1"],
    ]);
    expect(r.vpivots).toEqual(["yr"]);
    expect(r.sortKey).toEqual([["yr", true]]);
    expect(r.aggMap).toEqual({ yr: "max" });
    expect(r.columnColors.quantity.by).toBe("yr");
    expect(JSON.stringify(r.filterExp)).toContain('"colName":"yr"');
    expect(r.columnOrder).toContain("yr");
  });

  test("deleting takes the column out of everything", () => {
    let vp = edits.addCalcColumn(vp0, columns, year, "order_date");
    vp = vp
      .set("vpivots", ["order_year"])
      .set("sortKey", [["order_year", true], ["quantity", false]])
      .set("filterExp", reltab.and().gt(reltab.col("order_year"), reltab.constVal(2020)).gt(reltab.col("quantity"), reltab.constVal(1))) as ViewParams;
    const d = edits.deleteColumns(vp, ["order_year"]);
    expect(d.calcColumns).toEqual([]);
    expect(d.columnOrder).toEqual(columns);
    expect(d.vpivots).toEqual([]);
    expect(d.sortKey).toEqual([["quantity", false]]);
    expect(d.filterExp.opArgs.length).toBe(1);
  });
});

describe("order and names", () => {
  const calc = (id: string, sql: string) => ({ id, sql, type: "DOUBLE" });

  test("a column comes after the ones it uses; otherwise the order stays", () => {
    const ids = (cs: { id: string }[]) => cs.map((c) => c.id);
    expect(ids(orderCalcs([calc("a", "x + 1"), calc("b", "a * 2"), calc("c", "y")]))).toEqual(["a", "b", "c"]);
    // An edit made a use the other way:
    expect(ids(orderCalcs([calc("b", "c * 2"), calc("a", "x"), calc("c", "a + 1")]))).toEqual(["a", "c", "b"]);
    // A cycle stays as it was:
    expect(ids(orderCalcs([calc("a", "b"), calc("b", "a")]))).toEqual(["a", "b"]);
  });

  test("a finished partial template names its column (as in the mock-up)", () => {
    expect(autoNameFor("revenue / quantity")).toBe("revenue_per_quantity");
    expect(autoNameFor("a - b")).toBe("a_minus_b");
    expect(autoNameFor("first || ' ' || last")).toBe("first_last");
    expect(autoNameFor("contains(note, 'Rush order')")).toBe("note_has_rush_order");
    expect(autoNameFor("contains(note, '')")).toBeNull();
    expect(autoNameFor("round(revenue / quantity, 2)")).toBeNull();
  });
});

describe("labels", () => {
  const plain = (v: any) => String(v);

  test("what an expression's values are", () => {
    expect(calcInfo("year(order_date)")).toEqual({ part: "year" });
    expect(calcInfo("ISODOW(order_date)")).toEqual({ part: "isodow" });
    expect(calcInfo("date_trunc('Quarter', order_date)")).toEqual({ grain: "quarter" });
    expect(calcInfo("year(order_date) + 1")).toEqual({});
    expect(calcInfo("month(date_trunc('year', d))")).toEqual({});
  });

  test("a date part shows plainly, or by name", () => {
    expect(calcFormatter("year(d)", undefined, "integer", plain)!(BigInt(2026))).toBe("2026");
    const month = calcFormatter("month(d)", { names: true }, "integer", plain)!;
    expect([1, 3, 12].map(month)).toEqual(["Jan", "Mar", "Dec"]);
    expect(calcFormatter("isodow(d)", { names: true }, "integer", plain)!(1)).toBe("Mon");
    expect(calcFormatter("quarter(d)", { names: true }, "integer", plain)!(2)).toBe("Q2");
    expect(calcFormatter("quarter(d)", { names: false }, "integer", plain)).toBeNull();
    expect(calcFormatter("year(d)", undefined, "integer", plain)!(null)).toBeNull();
  });

  test("a range, and a period by its grain", () => {
    const range = calcFormatter("floor(revenue / 500) * 500", { rangeStep: 500 }, "real", plain)!;
    expect(range(500)).toBe("500–1,000");
    expect(calcFormatter("floor(q / 5) * 5", { rangeStep: 5 }, "integer", plain)!(5)).toBe("5–9");
    const ts = (v: any) => v + " 00:00:00";
    expect(calcFormatter("date_trunc('month', d)", undefined, "timestamp", ts)!("2026-03-01")).toBe("2026-03");
    expect(calcFormatter("date_trunc('quarter', d)", undefined, "timestamp", ts)!("2026-04-01")).toBe("2026-Q2");
    expect(calcFormatter("date_trunc('year', d)", undefined, "date", plain)!("2026-01-01")).toBe("2026");
    expect(calcFormatter("revenue * 2", undefined, "real", plain)).toBeNull();
  });

  test("labels are aggregated as their one value", () => {
    expect(isLabelColumn("year(d)", undefined)).toBe(true);
    expect(isLabelColumn("date_trunc('month', d)", undefined)).toBe(true);
    expect(isLabelColumn("floor(r / 5) * 5", { rangeStep: 5 })).toBe(true);
    expect(isLabelColumn("revenue * 2", undefined)).toBe(false);
  });

  test("the formula bar's summary of the values", () => {
    expect(summaryText({ kind: "range", lo: 1, hi: 20, nNull: 0 } as any, plain)).toBe("from 1 to 20");
    expect(summaryText({ kind: "range", lo: 1, hi: 20, nNull: 3 } as any, plain)).toBe("from 1 to 20; 3 NULL");
    expect(summaryText({ kind: "empty" } as any, plain)).toBe("every value is NULL");
  });
});

describe("templates (as in the mock-up)", () => {
  const labels = (items: TemplateItem[]) =>
    items.map((i) => (i.kind === "template" ? i.t.label : i.kind === "ops" ? "ops" : "—"));
  const named = (items: TemplateItem[], label: string) =>
    items.flatMap((i) => (i.kind === "template" && i.t.label === label ? [i.t] : []))[0];

  test("a date's", () => {
    const ts = templatesFor("order_date", "date", columns, null, false);
    expect(labels(ts)).toEqual([
      "Year",
      "Quarter",
      "Month",
      "Week (from Monday)",
      "—",
      "Quarter of the year",
      "Month of the year",
      "Day of the week",
      "—",
      "Days since",
    ]);
    expect(named(ts, "Month")).toMatchObject({ name: "order_month", sql: "date_trunc('month', order_date)" });
    expect(named(ts, "Day of the week")).toMatchObject({ name: "order_weekday", format: { names: true } });
    expect(named(ts, "Days since").sql).toBe("today() - order_date");
    const times = templatesFor("pickup", "timestamp", columns, null, false);
    expect(named(times, "Hour of the day")).toMatchObject({ name: "pickup_hour", sql: "hour(pickup)" });
    expect(named(times, "Days since").sql).toBe("today() - CAST(pickup AS DATE)");
  });

  test("a number's, with steps from its range", () => {
    expect([0.7, 3, 7, 230, 1240].map(niceStep)).toEqual([1, 5, 10, 500, 2000]);
    const ts = templatesFor("revenue", "real", columns, { lo: 0, hi: 8000, mid: 1260 }, false);
    expect(labels(ts)).toEqual(["ops", "Ranges of 1,000", "High or low"]);
    expect(named(ts, "Ranges of 1,000")).toMatchObject({ sql: "floor(revenue / 1000) * 1000", format: { rangeStep: 1000 } });
    expect(named(ts, "High or low")).toMatchObject({
      name: "revenue_level",
      sql: "CASE WHEN revenue >= 1000 THEN 'High' ELSE 'Low' END",
    });
    // An id gets none:
    expect(templatesFor("order_id", "integer", columns, null, false)).toEqual([]);
  });

  test("text's, and names that are taken", () => {
    const ts = templatesFor("region", "string", [...columns, "region_first_word"], null, false);
    expect(labels(ts)).toEqual(["First word", "Joined with another column…", "Contains…"]);
    expect(named(ts, "First word").name).toBe("region_first_word_2");
    expect(named(ts, "Contains…")).toMatchObject({ sql: "contains(region, '')", partial: true, caret: 18 });
    expect(labels(templatesFor("order_url", "string", columns, null, true))).toEqual(["Domain", "Contains…"]);
    expect(named(templatesFor("unit price", "string", columns, null, false), "First word").sql).toBe(
      `split_part("unit price", ' ', 1)`
    );
  });

  test("times this row appears: last, whichever the column, over the table's own columns (phase 6)", () => {
    const own = ["region", "unit price", "revenue"];
    const ts = templatesFor("region", "string", [...columns, "copies"], null, false, own);
    expect(labels(ts)).toEqual(["First word", "Joined with another column…", "Contains…", "—", "Times this row appears"]);
    expect(named(ts, "Times this row appears")).toMatchObject({
      name: "copies_2",
      sql: `count(*) OVER (PARTITION BY region, "unit price", revenue)`,
    });
    // An id has no templates of its own, so no separator:
    expect(labels(templatesFor("order_id", "integer", columns, null, false, own))).toEqual(["Times this row appears"]);
  });
});

describe("date formats (as in the mock-up)", () => {
  test("each format", () => {
    const d = "2026-03-14";
    const all = Object.keys(DATE_FORMATS).map((id) => formatDateAs(d, id as DateFormatId));
    expect(all).toEqual([
      "2026-03-14",
      "Mar 14, 2026",
      "14 Mar 2026",
      "Sat 14 Mar",
      "2026-03",
      "Mar 2026",
      "March 2026",
      "Mar",
      "2026-Q1",
      "Q1 2026",
      "Q1 '26",
      "1Q26",
      "Q1",
      "2026",
    ]);
    expect(formatDateAs("2026-10-01 00:00:00", "yq")).toBe("2026-Q4");
    expect(formatDateAs("not a date", "yq")).toBe("not a date");
    expect(GRAIN_FORMATS.month.map((id) => formatDateAs(d, id))).toEqual(["2026-03", "Mar 2026", "March 2026", "Mar"]);
  });

  test("a column's own date format, saved and back", () => {
    const vp = new ViewParams({ displayColumns: columns }).setColumnFormat(
      "order_date",
      new DateFormatOptions({ dateFormat: "dmy" })
    );
    const back = ViewParams.deserialize(JSON.parse(JSON.stringify(vp.toJS())));
    const f = back.getColumnFormatter(schema, "order_date");
    expect(f(new Date(Date.UTC(2026, 2, 14)))).toBe("14 Mar 2026");
  });

  test("a grain's column takes its own format over the grain's default", () => {
    const vp = edits.addCalcColumn(
      new ViewParams({ displayColumns: columns }),
      columns,
      { id: "order_month", sql: "date_trunc('month', order_date)", type: "TIMESTAMP" },
      "order_date"
    );
    const s = calcBaseSchema(schema, vp.calcColumns, {});
    const ts = new Date(Date.UTC(2026, 2, 1));
    expect(vp.getColumnFormatter(s, "order_month")(ts)).toBe("2026-03");
    const mine = vp.setColumnFormat("order_month", new DateFormatOptions({ dateFormat: "my" }));
    expect(mine.getColumnFormatter(s, "order_month")(ts)).toBe("Mar 2026");
  });

  test("ranges, from the SQL", () => {
    expect(calcInfo("floor(revenue / 500) * 500")).toEqual({ range: 500 });
    expect(calcInfo("floor(revenue / 500) * 100")).toEqual({});
  });
});

test("a column of moments in UTC: its months and hours are in UTC too", () => {
  const sql = (utc: boolean, label: string) => {
    const t = templatesFor("at", "timestamp", ["at"], null, false, [], utc).find((x) => x.kind === "template" && x.t.label === label);
    return t?.kind === "template" ? t.t.sql : undefined;
  };
  expect(sql(false, "Month")).toBe("date_trunc('month', \"at\")"); // (AT is a keyword)
  expect(sql(true, "Month")).toBe("date_trunc('month', timezone('UTC', \"at\"))");
  // They're still known for what they are (so they show as 2024-07, and as 7):
  expect(calcInfo(sql(true, "Month")!)).toEqual({ grain: "month" });
  expect(calcInfo(sql(true, "Hour of the day")!)).toEqual({ part: "hour" });
  expect(calcInfo("year(greatest(a, b))")).toEqual({});
});

test("a pivot row's key for a moment, as DuckDB writes it", () => {
  expect(isoOfDuckDBTime("2024-07-01 05:00:00-07")).toBe("2024-07-01T12:00:00.000Z");
  expect(isoOfDuckDBTime("2024-07-01 05:30:00.123456+05:30")).toBe("2024-07-01T00:00:00.123456Z");
  expect(isoOfDuckDBTime("2024-07-01 05:00:00")).toBeNull();
  expect(new TimeZoneFormatOptions({ timeZone: "UTC" }).getFormatter()(new Date(0))).toBe("1970-01-01T00:00:00.000Z");
});
