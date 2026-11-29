/*
 * The column selection of the Direct design (doc/direct-plan.md, phase 1),
 * shared by the sidebar's column list, the shelves' chips and the grid's
 * headers, and where the settings card is open.
 *
 * - A click on a column's name in the list selects it alone and opens its
 *   card under its row; another click closes it.
 * - ⌘-click (Ctrl-click) adds or removes a column; Shift-click selects the run
 *   from the last column clicked. The open card then applies to them all.
 * - The chevron opens the card under its row (for the selection, when the row
 *   is in it), or closes it.
 * - In the grid, ⌘-click on a header adds or removes its column, and
 *   Shift-click selects a run of headers; neither opens the card.
 * - The summary row's chevron opens the card for the selection as a whole
 *   (or, with nothing selected, for every listed column), under that row:
 *   the selection's own place (cardAt is SET_CARD).
 * - A type default's card (cardDef) opens under the Defaults row instead.
 *
 * It's the UI's state, not the view's: it isn't saved and isn't undone.
 */
import { ColumnKind } from "reltab";

export interface ColumnSelection {
  /** The selected columns, in the order they were picked. */
  readonly sel: readonly string[];
  /** Where Shift-click runs start. */
  readonly anchor: string | null;
  /** The column whose row the settings card is under (if it's selected), or SET_CARD. */
  readonly cardAt: string | null;
  /** The type default whose card is open under the Defaults row. */
  readonly cardDef: ColumnKind | null;
}

export const noSelection: ColumnSelection = { sel: [], anchor: null, cardAt: null, cardDef: null };

/** Where the card is for the selection as a whole: under the summary row. (No column's id has a NUL.) */
export const SET_CARD = "\u0000selection";

/** The card is open for the selection as a whole, under the summary row. */
export const setCardOpen = (s: ColumnSelection): boolean =>
  s.cardDef === null && s.cardAt === SET_CARD && s.sel.length > 0;

/** Keeps the card where it is if it's the selection's, or under a column still selected. */
const keepsCard = (cardAt: string | null, sel: string[]) => cardAt !== null && (cardAt === SET_CARD || sel.includes(cardAt));

export interface Modifiers {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
}

const isAdd = (m: Modifiers) => !!(m.metaKey || m.ctrlKey);

/** The run of `order` between a and b, both included. */
const run = (order: readonly string[], a: string, b: string): string[] => {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
};

/**
 * A click on a column's name in the list (or on a shelf's chip). `order` is
 * the list's order, for Shift-click runs.
 */
export function pickColumn(
  s: ColumnSelection,
  c: string,
  m: Modifiers,
  order: readonly string[]
): ColumnSelection {
  let sel: string[];
  let cardAt = s.cardAt;
  let anchor: string | null = c;
  if (isAdd(m)) {
    sel = s.sel.includes(c) ? s.sel.filter((x) => x !== c) : [...s.sel, c];
    if (!keepsCard(cardAt, sel)) {
      cardAt = sel.includes(c) ? c : order.find((x) => sel.includes(x)) ?? null;
    }
  } else if (m.shiftKey && s.anchor !== null && order.includes(s.anchor) && order.includes(c)) {
    sel = run(order, s.anchor, c);
    anchor = s.anchor;
    if (!keepsCard(cardAt, sel)) {
      cardAt = s.anchor;
    }
  } else if (s.sel.length === 1 && s.sel[0] === c && s.cardAt === c) {
    return noSelection;
  } else {
    sel = [c];
    cardAt = c;
  }
  return sel.length === 0 ? noSelection : { sel, anchor, cardAt, cardDef: null };
}

/** The chevron: open the card under this row, or close it. */
export function toggleCard(s: ColumnSelection, c: string): ColumnSelection {
  if (s.cardAt === c && s.sel.includes(c)) {
    return noSelection;
  }
  if (s.sel.length > 1 && s.sel.includes(c)) {
    return { ...s, cardAt: c, cardDef: null };
  }
  return { sel: [c], anchor: c, cardAt: c, cardDef: null };
}

/**
 * The summary row's chevron: open the card for the selection, or (with none)
 * for every listed column, under the summary row; or close it.
 */
export function toggleSetCard(s: ColumnSelection, listed: readonly string[]): ColumnSelection {
  if (setCardOpen(s)) {
    return noSelection;
  }
  if (s.sel.length > 0) {
    return { ...s, cardAt: SET_CARD, cardDef: null };
  }
  return listed.length === 0 ? s : { sel: listed.slice(), anchor: null, cardAt: SET_CARD, cardDef: null };
}

/** ⌘-click on a grid header: add or remove the column. The card stays as it is. */
export function toggleSelected(s: ColumnSelection, c: string): ColumnSelection {
  const sel = s.sel.includes(c) ? s.sel.filter((x) => x !== c) : [...s.sel, c];
  return sel.length === 0 ? noSelection : { ...s, sel, anchor: c };
}

/** Shift-click on a grid header: the run from the anchor, in the headers' order. */
export function selectRun(s: ColumnSelection, c: string, order: readonly string[]): ColumnSelection {
  if (s.anchor === null || !order.includes(s.anchor) || !order.includes(c)) {
    return { ...s, sel: [c], anchor: c };
  }
  return { ...s, sel: run(order, s.anchor, c) };
}

/** Select these columns (e.g. from the select menu); the card stays where it is. */
export function selectColumns(s: ColumnSelection, cs: readonly string[]): ColumnSelection {
  return cs.length === 0 ? noSelection : { ...s, sel: cs.slice(), anchor: null };
}

/**
 * Select these columns and open their card: one column's under its row,
 * several's under the summary row (their own place).
 */
export function openCard(cs: readonly string[], order: readonly string[]): ColumnSelection {
  const first = order.find((c) => cs.includes(c)) ?? cs[0] ?? null;
  return first === null
    ? noSelection
    : { sel: cs.slice(), anchor: first, cardAt: cs.length > 1 ? SET_CARD : first, cardDef: null };
}

/** Open (or close, if it's open) a type default's card. */
export function toggleDefaultCard(s: ColumnSelection, kind: ColumnKind): ColumnSelection {
  return { ...s, cardDef: s.cardDef === kind ? null : kind };
}

/**
 * The columns a change to c applies to: the whole selection (in `order`),
 * when c is in it with others; otherwise c alone.
 */
export function targets(s: ColumnSelection, c: string, order: readonly string[]): string[] {
  return s.sel.length > 1 && s.sel.includes(c) ? order.filter((x) => s.sel.includes(x)) : [c];
}

/** The selection without columns the view no longer has. */
export function pruneSelection(s: ColumnSelection, columns: readonly string[]): ColumnSelection {
  const known = new Set(columns);
  if (s.sel.every((c) => known.has(c)) && (s.cardAt === null || s.cardAt === SET_CARD || known.has(s.cardAt))) {
    return s;
  }
  const sel = s.sel.filter((c) => known.has(c));
  return sel.length === 0 && s.cardDef === null
    ? noSelection
    : {
        sel,
        anchor: s.anchor !== null && known.has(s.anchor) ? s.anchor : null,
        cardAt: s.cardAt !== null && (known.has(s.cardAt) || (s.cardAt === SET_CARD && sel.length > 0)) ? s.cardAt : null,
        cardDef: s.cardDef,
      };
}

/** Whether the column card is open (for the selection), and under which row. */
export const cardColumn = (s: ColumnSelection): string | null =>
  s.cardDef === null && s.cardAt !== null && s.sel.includes(s.cardAt) ? s.cardAt : null;
