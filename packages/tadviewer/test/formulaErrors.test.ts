/*
 * The formula bar's errors (doc/direct-plan.md, phase 3): what's unfinished,
 * found without the database, and DuckDB's errors in plain words, with fixes.
 * The DuckDB messages are as DuckDB 1.4 gives them.
 */
import { applyFix, friendlyError, nearest, precheck, typeWord } from "../src/formulaErrors";

const columns = ["region", "quantity", "unit price", "unit_price", "order_date"];
const functions = ["round", "length", "upper", "lower", "date_trunc", "sum"];
const explain = (raw: string, sql: string) => friendlyError(raw, sql, columns, functions);
const fixed = (sql: string, raw?: string) => {
  const e = raw === undefined ? precheck(sql) : explain(raw, sql);
  return e?.fix ? applyFix(sql, e.fix) : null;
};

describe("precheck: what's unfinished", () => {
  test("a finished expression passes", () => {
    for (const sql of ["", "revenue / quantity", "CASE WHEN x > 1 THEN 'a' ELSE 'b' END", "round(x, 2)", "x::INTEGER"]) {
      expect({ sql, e: precheck(sql) }).toEqual({ sql, e: null });
    }
  });

  test("unclosed quotes and comments, with the closing mark as the fix", () => {
    expect(precheck("region || ' x")?.msg).toBe("A text value is missing its closing quote.");
    expect(fixed("region || ' x")).toBe("region || ' x'");
    expect(fixed('"unit price')).toBe('"unit price"');
    expect(fixed("x /* note")).toBe("x /* note */");
  });

  test("parentheses", () => {
    expect(precheck("round(revenue / quantity")).toEqual({
      msg: "The “(” after round is never closed.",
      incomplete: true,
      fix: { label: "Add )", s: 24, e: 24, text: ")" },
    });
    expect(precheck("x + 1)")?.msg).toBe("There’s a “)” without a “(”.");
    expect(fixed("x + 1)")).toBe("x + 1");
  });

  test("an expression that ends too soon", () => {
    expect(precheck("revenue /")?.msg).toBe("It ends too soon: something should follow “/”.");
    expect(precheck("round(x,")?.msg).toBe("It ends too soon: something should follow “,”.");
    expect(precheck("a > 1 and")?.msg).toBe("It ends too soon: something should follow “AND”.");
    expect(precheck("revenue /")?.incomplete).toBe(true);
  });

  test("a CASE without its END", () => {
    expect(precheck("CASE WHEN x > 1 THEN 'a'")?.msg).toBe("The CASE needs WHEN … THEN … and an END.");
    expect(fixed("CASE WHEN x > 1 THEN 'a'")).toBe("CASE WHEN x > 1 THEN 'a' END");
  });
});

describe("DuckDB's errors in plain words", () => {
  test("a misspelled column, with the nearest as the fix", () => {
    const raw =
      'Binder Error: Referenced column "quantty" not found in FROM clause!\nCandidate bindings: "quantity", "unit price"\n\nLINE 1: ...';
    expect(explain(raw, "revenue / quantty").msg).toBe("There’s no column called “quantty”.");
    expect(fixed("revenue / quantty", raw)).toBe("revenue / quantity");
  });

  test("a word that isn't a column may be text", () => {
    const raw = 'Binder Error: Referenced column "West" not found in FROM clause!';
    expect(explain(raw, "region = West").msg).toBe("There’s no column called “West”. If it’s text, it needs single quotes.");
    expect(fixed("region = West", raw)).toBe("region = 'West'");
    const quoted = 'Binder Error: Referenced column "West" not found in FROM clause!';
    expect(explain(quoted, 'region = "West"').msg).toBe("There’s no column called “West”. Text values take single quotes.");
    expect(fixed('region = "West"', quoted)).toBe("region = 'West'");
  });

  test("a name with a space takes double quotes", () => {
    const raw = 'Parser Error: syntax error at or near "price"\n\nLINE 1: ...';
    expect(explain(raw, "unit price * 2").msg).toBe(
      "There’s no column called “unit”. A name with a space takes double quotes."
    );
    expect(fixed("unit price * 2", raw)).toBe('"unit price" * 2');
  });

  test("other syntax errors", () => {
    expect(explain('Parser Error: syntax error at or near "quantity"', "revenue quantity").msg).toBe(
      "Didn’t expect “quantity” here. Is an operator or a comma missing before it?"
    );
    expect(explain("Parser Error: syntax error at end of input", "x +").msg).toBe("It ends too soon.");
  });

  test("Tad's refusals, with fixes", () => {
    const lenght = explain("There’s no function called “lenght”.", "lenght(region)");
    expect(lenght.msg).toBe("There’s no function called “lenght”.");
    expect(fixed("lenght(region)", "There’s no function called “lenght”.")).toBe("length(region)");
    const sum =
      "sum() combines many rows into one, but a calculated column has a value for each row. To see totals by group, pivot the rows.";
    expect(explain(sum, "sum(quantity) * 2").msg).toBe(sum);
    expect(fixed("sum(quantity) * 2", sum)).toBe("quantity * 2");
  });

  test("values of the wrong type", () => {
    const plus =
      "Binder Error: No function matches the given name and argument types '+(VARCHAR, INTEGER_LITERAL)'. You might need to add explicit type casts.\n\tCandidate functions:\n\t\"+\"(x TINYINT, /) -> TINYINT\n";
    expect(explain(plus, "region + 1").msg).toBe("“+” adds numbers, but one side is text. To join text, use ||.");
    expect(fixed("region + 1", plus)).toBe("region || 1");
    const times = "Binder Error: No function matches the given name and argument types '*(VARCHAR, INTEGER_LITERAL)'.";
    expect(explain(times, "region * 2").msg).toBe("“*” can’t combine text and a whole number.");
    const round =
      "Binder Error: No function matches the given name and argument types 'round(VARCHAR, INTEGER_LITERAL)'. You might need to add explicit type casts.\n\tCandidate functions:\n\tround(x TINYINT) -> TINYINT\n\tround(x TINYINT, \"precision\" INTEGER) -> TINYINT\n\tround(x SMALLINT) -> SMALLINT\n";
    expect(explain(round, "round(region, 1)").msg).toBe("round() can’t take text and a whole number.");
  });

  test("values that can't be converted", () => {
    expect(explain("Conversion Error: Could not convert string 'abc' to INT32", "x::INTEGER").msg).toBe(
      "'abc' isn’t a whole number."
    );
  });

  test("anything else: its first line, without the kind of error", () => {
    expect(explain("Binder Error: Something new\nLINE 1: ...", "x").msg).toBe("Something new.");
  });
});

test("nearest names and type words", () => {
  expect(nearest("quantty", columns)).toBe("quantity");
  expect(nearest("zzz", columns)).toBeNull();
  expect(typeWord("VARCHAR")).toBe("text");
  expect(typeWord("BIGINT")).toBe("a whole number");
  expect(typeWord("DECIMAL(18,3)")).toBe("a number");
  expect(typeWord("TIMESTAMP WITH TIME ZONE")).toBe("a timestamp");
});
