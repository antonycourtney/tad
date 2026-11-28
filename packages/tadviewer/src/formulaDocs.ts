/*
 * The functions and keywords the formula bar suggests first, with how to
 * call them, as in the mock-up (its FNS and KW_ITEMS). Other allowed DuckDB
 * functions are suggested too, without these notes, once a name is typed.
 *
 * Types are the mock-up's: int, dbl, num (either), text, date, bool, any;
 * "...": more of the one before; "?": optional. A return of "same" is the
 * argument's type, "common" the arguments' common type, "first" the first's.
 */
export interface FnDoc {
  args: string[];
  ret: string;
  sig: string;
  doc: string;
}

export const FNS: Record<string, FnDoc> = {
  year: { args: ["date"], ret: "int", sig: "year(date)", doc: "The year, like 2026." },
  quarter: { args: ["date"], ret: "int", sig: "quarter(date)", doc: "The quarter, 1 to 4." },
  month: { args: ["date"], ret: "int", sig: "month(date)", doc: "The month, 1 to 12." },
  day: { args: ["date"], ret: "int", sig: "day(date)", doc: "The day of the month, 1 to 31." },
  week: { args: ["date"], ret: "int", sig: "week(date)", doc: "The ISO week of the year, 1 to 53." },
  isodow: { args: ["date"], ret: "int", sig: "isodow(date)", doc: "The day of the week, from Monday = 1 to Sunday = 7." },
  dayname: { args: ["date"], ret: "text", sig: "dayname(date)", doc: "The name of the day, like Monday." },
  monthname: { args: ["date"], ret: "text", sig: "monthname(date)", doc: "The name of the month, like March." },
  date_trunc: {
    args: ["text", "date"],
    ret: "date",
    sig: "date_trunc(part, date)",
    doc: "The first day of the date's 'year', 'quarter', 'month' or 'week'.",
  },
  today: { args: [], ret: "date", sig: "today()", doc: "Today’s date." },
  strftime: {
    args: ["date", "text"],
    ret: "text",
    sig: "strftime(date, format)",
    doc: "Formats a date: '%Y-%m' gives 2026-03 and '%a %d %b' gives Sat 14 Mar.",
  },
  round: { args: ["num", "int?"], ret: "same", sig: "round(number, digits)", doc: "Rounds to that many decimal places, or to a whole number." },
  floor: { args: ["num"], ret: "same", sig: "floor(number)", doc: "Rounds down to a whole number." },
  ceil: { args: ["num"], ret: "same", sig: "ceil(number)", doc: "Rounds up to a whole number." },
  abs: { args: ["num"], ret: "same", sig: "abs(number)", doc: "The number without its sign." },
  sqrt: { args: ["num"], ret: "dbl", sig: "sqrt(number)", doc: "The square root." },
  ln: { args: ["num"], ret: "dbl", sig: "ln(number)", doc: "The natural logarithm." },
  log10: { args: ["num"], ret: "dbl", sig: "log10(number)", doc: "The logarithm to base 10." },
  greatest: { args: ["any", "..."], ret: "common", sig: "greatest(a, b, …)", doc: "The largest of the values." },
  least: { args: ["any", "..."], ret: "common", sig: "least(a, b, …)", doc: "The smallest of the values." },
  lower: { args: ["text"], ret: "text", sig: "lower(text)", doc: "The text in lower case." },
  upper: { args: ["text"], ret: "text", sig: "upper(text)", doc: "The text in upper case." },
  length: { args: ["text"], ret: "int", sig: "length(text)", doc: "The number of characters." },
  left: { args: ["text", "int"], ret: "text", sig: "left(text, count)", doc: "The first count characters." },
  right: { args: ["text", "int"], ret: "text", sig: "right(text, count)", doc: "The last count characters." },
  trim: { args: ["text"], ret: "text", sig: "trim(text)", doc: "The text without spaces at either end." },
  split_part: {
    args: ["text", "text", "int"],
    ret: "text",
    sig: "split_part(text, separator, n)",
    doc: "Splits the text and takes part n: split_part('Ana Berg', ' ', 2) gives Berg.",
  },
  replace: { args: ["text", "text", "text"], ret: "text", sig: "replace(text, find, with)", doc: "Replaces every find in the text." },
  contains: { args: ["text", "text"], ret: "bool", sig: "contains(text, part)", doc: "Whether the text contains part. Case matters." },
  starts_with: { args: ["text", "text"], ret: "bool", sig: "starts_with(text, part)", doc: "Whether the text starts with part." },
  concat: { args: ["any", "..."], ret: "text", sig: "concat(a, b, …)", doc: "Joins the values into text, skipping NULLs." },
  coalesce: { args: ["any", "..."], ret: "common", sig: "coalesce(a, b, …)", doc: "The first of the values that isn’t NULL." },
  nullif: { args: ["any", "any"], ret: "first", sig: "nullif(a, b)", doc: "NULL when a equals b, otherwise a." },
};

export interface KwItem {
  label: string;
  insert: string;
  caretAt?: number;
  doc: string;
}

export const KW_ITEMS: KwItem[] = [
  { label: "AND", insert: "AND ", doc: "True when the conditions on both sides are." },
  { label: "OR", insert: "OR ", doc: "True when either condition is." },
  { label: "NOT", insert: "NOT ", doc: "Turns true into false, and false into true." },
  { label: "IS NULL", insert: "IS NULL", doc: "Whether the value is missing." },
  { label: "IS NOT NULL", insert: "IS NOT NULL", doc: "Whether the value is there." },
  {
    label: "CASE",
    insert: "CASE WHEN  THEN  ELSE  END",
    caretAt: 10,
    doc: "Picks a value by condition: CASE WHEN revenue > 1000 THEN 'big' ELSE 'small' END.",
  },
];

/** A column kind as the mock-up's type: int, dbl, text, date or bool. */
export const mockType = (kind: string): string => {
  switch (kind) {
    case "integer":
      return "int";
    case "real":
      return "dbl";
    case "boolean":
      return "bool";
    case "date":
    case "timestamp":
    case "datetime":
      return "date";
    default:
      return "text";
  }
};

/** What the text before the caret is: the word being typed, the call it's in … (the mock-up's scanAt). */
export interface CaretContext {
  inString: boolean;
  prefix: string;
  /** Where the word being typed starts and ends. */
  ps: number;
  pe: number;
  /** The documented function call the caret is in, and which argument. */
  call: { name: string; arg: number } | null;
  /** Whether a value would go here (after an operator, a comma, "("…). */
  wants: boolean;
  /** After an arithmetic operator. */
  numOp: boolean;
}

export const scanAt = (src: string, caret: number): CaretContext => {
  const stack: { name: string | null; arg: number }[] = [];
  let inStr = false;
  let inQ = false;
  let word: { s: number; e: number } | null = null;
  let last = "start";
  let lastWord = "";
  let lastOp = "";
  for (let i = 0; i < caret; i++) {
    const ch = src[i];
    if (inStr) {
      if (ch === "'") {
        inStr = false;
      }
      continue;
    }
    if (inQ) {
      if (ch === '"') {
        inQ = false;
        last = "value";
      }
      continue;
    }
    if (ch === "'") {
      inStr = true;
      last = "value";
      word = null;
      continue;
    }
    if (ch === '"') {
      inQ = true;
      word = null;
      continue;
    }
    if (/[A-Za-z0-9_]/.test(ch)) {
      if (!word || word.e !== i) {
        word = { s: i, e: i };
      }
      word.e = i + 1;
      lastWord = src.slice(word.s, word.e);
      last = "word";
      continue;
    }
    if (/\s/.test(ch)) {
      continue;
    }
    if (ch === "(") {
      stack.push({ name: word && last === "word" ? src.slice(word.s, word.e) : null, arg: 0 });
      last = "open";
    } else if (ch === ")") {
      stack.pop();
      last = "value";
    } else if (ch === ",") {
      if (stack.length) {
        stack[stack.length - 1].arg++;
      }
      last = "comma";
    } else {
      last = "op";
      lastOp = ch;
    }
    word = null;
  }
  const m = inStr || inQ ? null : /[A-Za-z_][A-Za-z0-9_]*$/.exec(src.slice(0, caret));
  const prefix = m ? m[0] : "";
  const rest = /^[A-Za-z0-9_]*/.exec(src.slice(caret))![0];
  let call: CaretContext["call"] = null;
  for (let j = stack.length - 1; j >= 0; j--) {
    const nm = stack[j].name;
    if (nm && FNS[nm.toLowerCase()]) {
      call = { name: nm, arg: stack[j].arg };
      break;
    }
  }
  const afterKw =
    last === "word" && !prefix && ["AND", "OR", "NOT", "WHEN", "THEN", "ELSE", "CASE"].includes(lastWord.toUpperCase());
  return {
    inString: inStr || inQ,
    prefix,
    ps: caret - prefix.length,
    pe: caret + rest.length,
    call,
    wants: !prefix && (last === "start" || last === "open" || last === "comma" || last === "op" || afterKw),
    numOp: last === "op" && "+-*/%".includes(lastOp),
  };
};

/** The type the call's argument at the caret takes (the mock-up's argType). */
export const argType = (call: { name: string; arg: number }): string | null => {
  const f = FNS[call.name.toLowerCase()];
  let a = f.args[Math.min(call.arg, f.args.length - 1)];
  if (a === "...") {
    a = f.args[f.args.indexOf("...") - 1];
  }
  return a ? a.replace("?", "") : null;
};
