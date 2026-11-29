import {
  colorFor,
  columnColoring,
  colorWords,
  gradientCss,
  paletteById,
  PALETTES,
  rampColor,
  rampPosition,
  resolveColors,
  subtotalRangeId,
  totalRangeId,
} from "../src/colorScales";

const blues = paletteById("blues")!;
const rdbu = paletteById("rdbu")!;

describe("palettes", () => {
  test("seven, as in the mock-up: five sequential, two diverging with a grey middle", () => {
    expect(PALETTES.map((p) => p.id)).toEqual(["blues", "greens", "oranges", "purples", "ylgnbu", "rdbu", "puor"]);
    for (const p of PALETTES.filter((p) => p.kind === "div")) {
      expect(p.stops[(p.stops.length - 1) / 2]).toBe("f7f7f7");
    }
  });
});

describe("rampColor", () => {
  test("the ends are the first and last stops; between, a blend", () => {
    expect(rampColor(blues.stops, 0).bg).toBe("#deebf7");
    expect(rampColor(blues.stops, 1).bg).toBe("#08519c");
    // Halfway along 7 stops is the 4th:
    expect(rampColor(blues.stops, 0.5).bg).toBe("#6baed6");
    // Out of range is clamped:
    expect(rampColor(blues.stops, 2).bg).toBe("#08519c");
  });

  test("dark colours take white text", () => {
    expect(rampColor(blues.stops, 0).dark).toBe(false);
    expect(rampColor(blues.stops, 1).dark).toBe(true);
  });
});

describe("rampPosition", () => {
  const seq = { palette: blues, reversed: false, center: "zero" as const, by: null };
  const range = { lo: 10, hi: 30, mean: 15 };

  test("sequential: from the level's lowest to its highest", () => {
    expect(rampPosition(seq, 10, range)).toBe(0);
    expect(rampPosition(seq, 20, range)).toBe(0.5);
    expect(rampPosition(seq, 30, range)).toBe(1);
    expect(rampPosition({ ...seq, reversed: true }, 30, range)).toBe(0);
  });

  test("diverging: the middle is zero, or the average", () => {
    const div = { palette: rdbu, reversed: false, center: "zero" as const, by: null };
    const r = { lo: -10, hi: 40, mean: 15 };
    expect(rampPosition(div, 0, r)).toBe(0.5);
    expect(rampPosition(div, 40, r)).toBe(1);
    expect(rampPosition(div, -10, r)).toBeCloseTo(0.375);
    expect(rampPosition({ ...div, center: "mean" }, 15, r)).toBe(0.5);
  });

  test("no colour for no value, a non-number, or a range of one value", () => {
    expect(rampPosition(seq, null, range)).toBeNull();
    expect(rampPosition(seq, "12", range)).toBeNull();
    expect(rampPosition(seq, 5, { lo: 5, hi: 5, mean: 5 })).toBeNull();
    expect(rampPosition(seq, 5, null)).toBeNull();
    expect(colorFor(seq, 5, { lo: null, hi: null, mean: null })).toBeNull();
  });

  test("big integers (sums of BIGINT columns) are numbers", () => {
    expect(rampPosition(seq, BigInt(20), range)).toBe(0.5);
  });
});

describe("resolveColors", () => {
  test("a column's own settings win, field by field, over its type default", () => {
    expect(resolveColors("integer", undefined, undefined)).toBeNull();
    const def = { on: true, palette: "greens" };
    expect(resolveColors("integer", undefined, def)?.palette.id).toBe("greens");
    expect(resolveColors("integer", { palette: "oranges" }, def)?.palette.id).toBe("oranges");
    expect(resolveColors("integer", { on: false }, def)).toBeNull();
    // On, with the kind's palette:
    expect(resolveColors("real", { on: true }, undefined)?.palette.id).toBe("blues");
    expect(resolveColors("integer", { on: true }, undefined)?.palette.id).toBe("greens");
  });

  test("type defaults are for numbers; another kind is coloured only by its own settings", () => {
    expect(resolveColors("string", undefined, { on: true })).toBeNull();
    expect(resolveColors("string", { on: true, palette: "purples" }, { on: true, palette: "greens" })?.palette.id).toBe(
      "purples"
    );
    expect(resolveColors("string", { on: true }, undefined)?.palette.id).toBe("blues");
  });
});

describe("words and gradients", () => {
  test("what the colours mean", () => {
    expect(colorWords({ palette: blues, reversed: false, center: "zero", by: null })).toBe("Darker is higher");
    expect(colorWords({ palette: rdbu, reversed: false, center: "mean", by: null })).toBe("Red below the average, blue above");
    expect(colorWords({ palette: rdbu, reversed: true, center: "zero", by: null })).toBe("Blue below zero, red above");
  });

  test("a gradient, either way", () => {
    expect(gradientCss(blues)).toMatch(/^linear-gradient\(90deg, #deebf7, .*#08519c\)$/);
    expect(gradientCss(blues, true)).toMatch(/^linear-gradient\(90deg, #08519c, .*#deebf7\)$/);
  });
});

describe("columnColoring", () => {
  const spec = { palette: blues, reversed: false, center: "zero" as const, by: null };
  const stats = {
    1: { x: { lo: 10, hi: 30, mean: 20 } },
    2: { x: { lo: 1, hi: 3, mean: 2 } },
  };
  const fmt = (v: any) => String(v);

  test("each level has its own range; the totals row isn't coloured", () => {
    const cc = columnColoring(spec, "x", stats, 1, fmt)!;
    expect(cc.cell(30, 1)?.bg).toBe("#08519c");
    expect(cc.cell(3, 2)?.bg).toBe("#08519c");
    expect(cc.cell(30, 0)).toBeNull();
    // Histogram bars, as the leaf rows:
    expect(cc.bar(1)).toBe("#deebf7");
  });

  test("a range of its own (a spread column's subtotals or totals), the totals row, or one level for every row", () => {
    const st = {
      0: { [totalRangeId("x")]: { lo: 100, hi: 300, mean: 200 } },
      1: { [subtotalRangeId("x", 1)]: { lo: 10, hi: 20, mean: 15 } },
      2: { x: { lo: 1, hi: 3, mean: 2 } },
    };
    expect(subtotalRangeId("x", 1)).not.toBe(totalRangeId("x"));
    const sub = columnColoring(spec, "x", st, 1, fmt, false, { rangeId: subtotalRangeId("x", 1), totalRow: true })!;
    expect(sub.cell(20, 1)?.bg).toBe("#08519c");
    // (The totals row has no subtotal range here.)
    expect(sub.cell(20, 0)).toBeNull();
    const tot = columnColoring(spec, "x", st, 1, fmt, false, { rangeId: totalRangeId("x"), totalRow: true })!;
    expect(tot.cell(300, 0)?.bg).toBe("#08519c");
    // Every row on the leaf range (a number pivot's own labels):
    const fixed = columnColoring(spec, "x", st, 1, fmt, false, { fixedDepth: 2 })!;
    expect(fixed.cell(3, 1)?.bg).toBe("#08519c");
    expect(fixed.cell(1, 1)?.bg).toBe("#deebf7");
  });

  test("the legend says the top level's range", () => {
    expect(columnColoring(spec, "x", stats, 1, fmt)!.legendTitle).toBe(
      "Colored by value, 10 to 30 in the top level. Each level has its own range."
    );
    expect(columnColoring(spec, "x", { 1: stats[1] }, 0, fmt)!.legendTitle).toBe("Colored by value, 10 to 30.");
    expect(columnColoring(null, "x", stats, 1, fmt)).toBeNull();
  });
});

describe("colouring by another column", () => {
  const spec = { palette: rdbu, reversed: false, center: "zero" as const, by: "profit" };
  const stats = { 1: { revenue: { lo: -50, hi: 100, mean: 20 } } };
  const fmt = (v: any) => `$${v}`;

  test("the source's range, name and values", () => {
    const cc = columnColoring(spec, "revenue", stats, 0, fmt, true)!;
    expect(cc.by).toBe("profit");
    expect(cc.source).toBe("profit");
    expect(cc.sourceText(-50)).toBe("$-50");
    expect(cc.sourceText(null)).toBe("NULL");
    expect(cc.cell(100, 1)?.bg).toBe("#2166ac");
    expect(cc.legendTitle).toBe("Colored by profit, $-50 to $100.");
    expect(cc.byTitle).toBe(
      "The colors show profit (hidden as a column), not revenue. Red below zero, blue above; $-50 to $100. Hover a cell for both values"
    );
    // (A histogram shows the column's own values.)
    expect(cc.bar(10)).toBeNull();
  });

  test("its own values", () => {
    const cc = columnColoring({ ...spec, by: null }, "revenue", stats, 0, fmt)!;
    expect(cc.by).toBeNull();
    expect(cc.source).toBeNull();
    expect(cc.byTitle).toBe("");
  });
});
