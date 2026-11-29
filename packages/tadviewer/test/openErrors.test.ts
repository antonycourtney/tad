import { openErrorText, openTitle } from "../src/openErrors";

test("an open error's text: DuckDB's first paragraph, without its options", () => {
  const duck =
    "Error invoking remote method 'x': Error: Invalid Input Error: CSV Error on Line: 2\n" +
    "Original Line: name,city\nInvalid unicode (byte sequence mismatch) detected.\n\n" +
    "Possible Solution: Set the correct encoding\n\n  file = /tmp/a.csv\n  delimiter = ,";
  expect(openErrorText(new Error(duck))).toBe(
    "Invalid Input Error: CSV Error on Line: 2\nOriginal Line: name,city\nInvalid unicode (byte sequence mismatch) detected."
  );
  expect(openErrorText("Error: Bad thing\nParser options:\n  file=x")).toBe("Bad thing");
  expect(openErrorText(undefined)).toBe("Tad couldn't read it.");
  expect(openErrorText("x".repeat(700)).length).toBe(601);
});

test("an open error's title names the file", () => {
  expect(openTitle("/home/me/data/sales.csv")).toBe("Couldn't open sales.csv");
  expect(openTitle("C:\\data\\sales.csv")).toBe("Couldn't open sales.csv");
  expect(openTitle('"s2"."t"')).toBe('Couldn\'t open "s2"."t"');
});
