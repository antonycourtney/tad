/*
 * The formula bar's errors (doc/direct-plan.md, phase 3), in the mock-up's
 * words: the ones that need no database (an unfinished expression), and
 * DuckDB's errors made plain, each with a fix when there's an obvious one
 * ("Use revenue", "Add )").
 */
import { quoteId, Token, tokenize } from "./calcColumns";

/** A fix: put `text` in place of the expression's [s, e). */
export interface FxFix {
  label: string;
  s: number;
  e: number;
  text: string;
}

export interface FxError {
  msg: string;
  /** Unfinished, rather than wrong: not shown in red while it's being typed. */
  incomplete?: boolean;
  fix?: FxFix;
}

/** The expression with a fix made. */
export const applyFix = (sql: string, fix: FxFix): string => sql.slice(0, fix.s) + fix.text + sql.slice(fix.e);

const lev = (a: string, b: string): number => {
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    d.push([i]);
  }
  for (let j = 1; j <= b.length; j++) {
    d[0][j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
};

/** The name a mistyped one was probably meant to be, if any (as in the mock-up). */
export const nearest = (word: string, names: Iterable<string>): string | null => {
  const w = word.toLowerCase();
  let best: string | null = null;
  let bd = 99;
  const all = Array.from(names);
  for (const c of all) {
    const d = lev(w, c.toLowerCase());
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  if (best !== null && bd <= (w.length <= 5 ? 1 : 2)) {
    return best;
  }
  if (w.length >= 3) {
    return all.find((c) => c.toLowerCase().startsWith(w)) ?? null;
  }
  return null;
};

const KEYWORD_ENDS = ["AND", "OR", "NOT", "WHEN", "THEN", "ELSE", "CASE", "IS", "IN", "LIKE", "BETWEEN"];

const isWord = (t: Token, w: string) => t.t === "id" && !t.quoted && t.v.toUpperCase() === w;

/**
 * What's unfinished or unbalanced in an expression, found without the
 * database, or null.
 */
export const precheck = (sql: string): FxError | null => {
  const toks = tokenize(sql).filter((t) => t.t !== "comment" || t.open);
  const end = sql.length;
  const last = toks[toks.length - 1];
  if (last === undefined) {
    return null;
  }
  if (last.t === "str" && last.open) {
    return { msg: "A text value is missing its closing quote.", incomplete: true, fix: { label: "Add '", s: end, e: end, text: "'" } };
  }
  if (last.t === "id" && last.quoted && last.open) {
    return { msg: "A quoted column name is missing its closing \".", incomplete: true, fix: { label: 'Add "', s: end, e: end, text: '"' } };
  }
  if (last.t === "comment") {
    return { msg: "A comment is missing its closing */.", incomplete: true, fix: { label: "Add */", s: end, e: end, text: " */" } };
  }
  const opens: number[] = [];
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.v === "(" && t.t === "punct") {
      opens.push(k);
    } else if (t.v === ")" && t.t === "punct") {
      if (opens.length === 0) {
        return { msg: "There’s a “)” without a “(”.", fix: { label: "Remove it", s: t.s, e: t.e, text: "" } };
      }
      opens.pop();
    }
  }
  const nCase = toks.filter((t) => isWord(t, "CASE")).length;
  const nEnd = toks.filter((t) => isWord(t, "END")).length;
  const tooSoon =
    (last.t === "op" && last.v !== "::") ||
    (last.t === "punct" && (last.v === "(" || last.v === ",")) ||
    KEYWORD_ENDS.some((w) => isWord(last, w));
  if (tooSoon) {
    return { msg: `It ends too soon: something should follow “${last.t === "id" ? last.v.toUpperCase() : last.v}”.`, incomplete: true };
  }
  if (opens.length > 0) {
    const k = opens[opens.length - 1];
    const before = toks[k - 1];
    const what = before !== undefined && before.t === "id" && !before.quoted ? ` after ${before.v}` : "";
    return { msg: `The “(”${what} is never closed.`, incomplete: true, fix: { label: "Add )", s: end, e: end, text: ")" } };
  }
  if (nCase > nEnd) {
    return { msg: "The CASE needs WHEN … THEN … and an END.", incomplete: true, fix: { label: "Add END", s: end, e: end, text: " END" } };
  }
  return null;
};

/** A type's name in words: VARCHAR is text, BIGINT a whole number … */
export const typeWord = (t: string): string => {
  const u = t.trim().toUpperCase();
  if (/^(VARCHAR|STRING_LITERAL|TEXT|STRING|CHAR)/.test(u)) {
    return "text";
  }
  if (/^U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)$|^INTEGER_LITERAL$|^U?INT\d*$/.test(u)) {
    return "a whole number";
  }
  if (/^(DOUBLE|FLOAT|REAL|DECIMAL)/.test(u)) {
    return "a number";
  }
  if (u === "DATE") {
    return "a date";
  }
  if (u.startsWith("TIMESTAMP")) {
    return "a timestamp";
  }
  if (u === "TIME") {
    return "a time";
  }
  if (u === "BOOLEAN" || u === "BOOL") {
    return "true or false";
  }
  if (u === "INTERVAL") {
    return "an interval";
  }
  return u;
};

const andList = (xs: string[]): string =>
  xs.length <= 1 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1];

/** A list of types, split at its top-level commas. */
const splitTypes = (s: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
    }
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) {
    out.push(cur.trim());
  }
  return out;
};

/** The call's tokens: the name's index, and its parentheses'. */
const callAt = (toks: Token[], name: string): { k: number; open: number; close: number } | null => {
  for (let k = 0; k + 1 < toks.length; k++) {
    if (toks[k].t === "id" && !toks[k].quoted && toks[k].v.toLowerCase() === name.toLowerCase() && toks[k + 1].v === "(") {
      let depth = 0;
      for (let j = k + 1; j < toks.length; j++) {
        if (toks[j].v === "(" && toks[j].t === "punct") {
          depth++;
        } else if (toks[j].v === ")" && toks[j].t === "punct" && --depth === 0) {
          return { k, open: k + 1, close: j };
        }
      }
      return null;
    }
  }
  return null;
};

const ensureStop = (s: string) => (/[.!?”]$/.test(s) ? s : s + ".");

/**
 * DuckDB's error (or Tad's refusal) for an expression, in plain words, with
 * a fix if there's an obvious one. `columns` are the names it can use;
 * `functions`, the functions it can.
 */
export const friendlyError = (
  raw: string,
  sql: string,
  columns: readonly string[],
  functions: Iterable<string>
): FxError => {
  const toks = tokenize(sql);
  const firstLine = raw.split("\n")[0].replace(/^[A-Za-z ]+ Error: /, "").trim();
  const tokFor = (pred: (t: Token) => boolean) => toks.find(pred);

  // A column that isn't there:
  let m = /Referenced column "((?:[^"]|"")+)" not found/.exec(raw);
  if (m) {
    const name = m[1].replace(/""/g, '"');
    const t = tokFor((x) => x.t === "id" && (x.quoted ? x.v === name : x.v.toLowerCase() === name.toLowerCase()));
    const near = nearest(name, columns);
    const at = t ?? { s: 0, e: 0, quoted: false };
    if (at.quoted) {
      if (near !== null) {
        return { msg: `There’s no column called “${name}”.`, fix: { label: `Use ${near}`, s: at.s, e: at.e, text: quoteId(near) } };
      }
      return {
        msg: `There’s no column called “${name}”. Text values take single quotes.`,
        fix: t ? { label: `Use '${name}'`, s: at.s, e: at.e, text: "'" + name.replace(/'/g, "''") + "'" } : undefined,
      };
    }
    if (near !== null) {
      return { msg: `There’s no column called “${name}”.`, fix: t ? { label: `Use ${near}`, s: at.s, e: at.e, text: quoteId(near) } : undefined };
    }
    return {
      msg: `There’s no column called “${name}”. If it’s text, it needs single quotes.`,
      fix: t ? { label: `Use '${name}'`, s: at.s, e: at.e, text: "'" + name.replace(/'/g, "''") + "'" } : undefined,
    };
  }

  // A syntax error, at a token:
  m = /syntax error at or near "(.*)"/.exec(firstLine);
  if (m) {
    const word = m[1];
    const k = toks.findIndex((x) => sql.slice(x.s, x.e) === word || (x.t === "id" && x.v === word));
    if (k > 0 && toks[k].t === "id" && !toks[k].quoted && toks[k - 1].t === "id" && !toks[k - 1].quoted) {
      // Two words that make a column's name: it takes double quotes.
      const two = `${toks[k - 1].v} ${toks[k].v}`;
      const c = columns.find((x) => x.toLowerCase() === two.toLowerCase());
      if (c !== undefined) {
        return {
          msg: `There’s no column called “${toks[k - 1].v}”. A name with a space takes double quotes.`,
          fix: { label: `Use ${quoteId(c)}`, s: toks[k - 1].s, e: toks[k].e, text: quoteId(c) },
        };
      }
    }
    if (k < 0) {
      return { msg: "It ends too soon.", incomplete: true };
    }
    return { msg: `Didn’t expect “${word}” here. Is an operator or a comma missing before it?` };
  }
  if (/syntax error at end of input/.test(firstLine)) {
    return { msg: "It ends too soon.", incomplete: true };
  }

  // Functions Tad refuses:
  m = /^There’s no function called “(.+)”\.$/.exec(raw);
  if (m) {
    const name = m[1];
    const near = nearest(name, functions);
    const t = tokFor((x) => x.t === "id" && !x.quoted && x.v === name);
    return { msg: raw, fix: near !== null && t ? { label: `Use ${near}`, s: t.s, e: t.e, text: near } : undefined };
  }
  m = /^(.+)\(\) combines many rows into one/.exec(raw);
  if (m) {
    const call = callAt(toks, m[1]);
    if (call !== null) {
      const inner = toks.slice(call.open + 1, call.close);
      const flat = inner.every((x) => x.v !== ",");
      const text = inner.length > 0 ? sql.slice(inner[0].s, inner[inner.length - 1].e) : "";
      if (flat && text && text !== "*") {
        return { msg: raw, fix: { label: `Use ${text}`, s: toks[call.k].s, e: toks[call.close].e, text } };
      }
    }
    return { msg: raw };
  }

  // Values of the wrong type:
  m = /No function matches the given name and argument types '(.+?)\((.*)\)'/.exec(raw);
  if (m) {
    const [name, args] = [m[1], splitTypes(m[2])];
    const words = args.map(typeWord);
    if (!/^[A-Za-z_]/.test(name)) {
      const ops = toks.filter((x) => x.t === "op" && x.v === name);
      if (name === "+" && words.includes("text")) {
        return {
          msg: "“+” adds numbers, but one side is text. To join text, use ||.",
          fix: ops.length === 1 ? { label: "Use ||", s: ops[0].s, e: ops[0].e, text: "||" } : undefined,
        };
      }
      if (args.length === 1) {
        return { msg: `“${name}” needs a number, but it’s ${words[0]}.` };
      }
      return { msg: `“${name}” can’t combine ${andList(words)}.` };
    }
    const sigs = Array.from(raw.matchAll(/\t"?[^"(\t]+"?\((.*)\) -> /g)).map((x) => x[1]);
    const takes =
      sigs.length > 0 && sigs.length <= 2
        ? " It takes " +
          sigs.map((p) => `${name}(${splitTypes(p).map((a) => a.replace(/"/g, "").split(" ")[0]).join(", ")})`).join(" or ") +
          "."
        : "";
    return { msg: `${name}() can’t take ${args.length === 0 ? "no values" : andList(words)}.${takes}` };
  }
  m = /Could not choose a best candidate function for the function call "(.+?)\((.*)\)"/.exec(raw);
  if (m) {
    const words = splitTypes(m[2]).map(typeWord);
    const hint = words.includes("text") ? " Text that’s a date takes DATE before it, like DATE '2026-03-14'." : "";
    return { msg: `${m[1]}() can’t take ${andList(words)}.${hint}` };
  }

  // Values that can't be converted (found when the rows are read):
  m = /Could not convert string '(.*)' to (\w+)/.exec(raw);
  if (m) {
    return { msg: `'${m[1]}' isn’t ${typeWord(m[2].replace(/^INT\d+$/, "INTEGER"))}.` };
  }
  m = /invalid date field format: "(.*?)"/.exec(raw);
  if (m) {
    return { msg: `'${m[1]}' isn’t a date. Write dates like '2026-03-14'.` };
  }
  return { msg: ensureStop(firstLine) };
};
