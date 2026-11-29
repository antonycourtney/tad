/*
 * The search field over a list of columns (the view sidebar's, and the filter
 * bar's "Filter by column"), with a button beside it that lists the columns
 * A to Z instead of in the table's order. The order is one choice for both
 * lists, remembered from one session to the next.
 *
 * A search with text has an × that clears it, and so does Esc (which then
 * doesn't close the popover the field is in: see keepOpenWhileClearing).
 */
import * as React from "react";
import { useRef } from "react";
import { Schema } from "reltab";
import { AZGlyph, CloseGlyph } from "./glyphs";
import { Search } from "./icons";
import { columnListOrder, usePref } from "./prefs";
import "./ui.css";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Columns A to Z by name (so c2 comes before c10). */
export const byName = (columns: string[], schema: Schema): string[] =>
  columns
    .map((c, i) => ({ c, name: schema.displayName(c), i }))
    .sort((a, b) => collator.compare(a.name, b.name) || a.i - b.i)
    .map(({ c }) => c);

/** Whether the column lists are A to Z (rather than in the table's order). */
export const useColumnsAZ = (): boolean => usePref(columnListOrder) === "az";

export const OrderToggle: React.FC = () => {
  const az = useColumnsAZ();
  return (
    <button
      type="button"
      className="tui-orderbtn"
      aria-pressed={az}
      aria-label="List columns A to Z"
      title={az ? "A to Z: click for table order" : "Table order: click for A to Z"}
      onClick={() => columnListOrder.set(az ? "table" : "az")}
    >
      <AZGlyph />
    </button>
  );
};

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
}

/**
 * For a popover with a search field (its onEscapeKeyDown): Esc in the field,
 * when it has text, clears the text and leaves the popover open.
 */
export const keepOpenWhileClearing = (e: KeyboardEvent): void => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.dataset.tadSearch !== undefined && t.value !== "") {
    e.preventDefault();
  }
};

/** A search field, with an × that clears it once it has text. */
export const SearchField: React.FC<SearchFieldProps> = ({
  value,
  onChange,
  placeholder,
  label,
  autoFocus,
  onKeyDown,
}) => {
  const input = useRef<HTMLInputElement>(null);
  return (
    <label className="tui-search">
      <Search size={14} strokeWidth={1.6} />
      <input
        ref={input}
        type="text"
        data-tad-search=""
        value={value}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value !== "") {
            e.stopPropagation();
            onChange("");
            return;
          }
          onKeyDown?.(e);
        }}
      />
      {value !== "" ? (
        <button
          type="button"
          className="tui-chipx tui-searchclear"
          aria-label="Clear the search"
          title="Clear the search (Esc)"
          // (The focus stays in the field, to type the next search.)
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <CloseGlyph size={11} stroke={1.8} />
        </button>
      ) : null}
    </label>
  );
};

export const ColumnSearch: React.FC<SearchFieldProps> = (props) => (
  <div className="tui-findrow">
    <SearchField {...props} />
    <OrderToggle />
  </div>
);
