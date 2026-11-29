/*
 * What the grid's cells show: the formatters return text as written (the
 * grid sets it as text), and only web addresses are links.
 */
import * as reltab from "reltab";
import { stringify, TextFormatOptions, webLink } from "../src/TextFormatOptions";
import { ViewParams } from "../src/ViewParams";

describe("text cells", () => {
  const fmt = new TextFormatOptions().getFormatter();

  test("show values as written, markup and entities included", () => {
    for (const v of ["<b>plain</b>", 'say "hi"', "it's", "a &amp; b", "1 < 2 > 0", "http://example.com/<b>x</b>"]) {
      expect(fmt(v)).toBe(v);
    }
    expect(fmt(null)).toBeNull();
    expect(fmt(42)).toBe("42");
  });

  test("lists and structs as JSON", () => {
    expect(stringify(["<b>y</b>", "z"])).toBe('["<b>y</b>","z"]');
    expect(stringify({ k: "<b>z</b>", n: BigInt(7) })).toBe('{"k":"<b>z</b>","n":"7"}');
  });
});

describe("links", () => {
  test("are http and https addresses, written with their scheme", () => {
    expect(webLink("https://example.com/orders/0")).toBe("https://example.com/orders/0");
    expect(webLink("http://localhost:8080/x?a=1&b=2")).toBe("http://localhost:8080/x?a=1&b=2");
    expect(webLink("HTTPS://Example.com")).toBe("https://example.com/");
  });

  test("keep markup out of the address", () => {
    const link = webLink("http://example.com/<b>x</b>");
    expect(link).toBe("http://example.com/%3Cb%3Ex%3C/b%3E");
  });

  test("aren't other schemes, bare names, text with spaces or non-strings", () => {
    for (const v of [
      "javascript:void(0)",
      "file:///tmp/x.csv",
      "ftp://example.com/x",
      "mailto:someone@example.com",
      "data:text/plain,hello",
      "www.example.com",
      "example.com",
      "http://example.com/a b",
      "see http://example.com",
      "http://",
      "",
      42,
      null,
      undefined,
    ]) {
      expect(webLink(v)).toBeNull();
    }
  });

  test("a click opens only a web address, and only with URLs as links", () => {
    const opened: string[] = [];
    const ctx = { openURL: (u: string) => opened.push(u) };
    const ch = new TextFormatOptions().getClickHandler();
    for (const v of ["https://example.com/a", "file:///tmp/x.csv", "javascript:void(0)", "plain text"]) {
      ch(ctx, 0, 0, v);
    }
    expect(opened).toEqual(["https://example.com/a"]);
    const off = new TextFormatOptions({ urlsAsHyperlinks: false });
    off.getClickHandler()(ctx, 0, 0, "https://example.com/b");
    expect(opened).toEqual(["https://example.com/a"]);
    expect(off.getLinker()).toBeNull();
  });
});

describe("a view's columns", () => {
  const schema = new reltab.Schema(reltab.DuckDBDialect, ["name", "n", "tags", "s", "b"], {
    name: { displayName: "name", columnType: "VARCHAR" },
    n: { displayName: "n", columnType: "INTEGER" },
    tags: { displayName: "tags", columnType: "VARCHAR[]" },
    s: { displayName: "s", columnType: "STRUCT(k VARCHAR)" },
    b: { displayName: "b", columnType: "BLOB" },
  });
  const vp = new ViewParams();

  test("lists and structs show as JSON", () => {
    expect(vp.getColumnFormatter(schema, "tags")(["<b>y</b>"])).toBe('["<b>y</b>"]');
    expect(vp.getColumnFormatter(schema, "s")({ k: "<b>z</b>" })).toBe('{"k":"<b>z</b>"}');
    expect(vp.getColumnFormatter(schema, "b")(new Uint8Array([60, 98, 62]))).not.toBe("[object Uint8Array]");
  });

  test("only text columns have links", () => {
    expect(vp.getColumnLinker(schema, "name")?.("https://example.com/")).toBe("https://example.com/");
    expect(vp.getColumnLinker(schema, "n")).toBeNull();
    expect(vp.getColumnLinker(schema, "tags")).toBeNull();
  });
});
