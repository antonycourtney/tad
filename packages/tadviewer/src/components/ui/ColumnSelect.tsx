/*
 * A choice of one column, as a select that opens the column list the filter
 * bar's "Filter by column" has: a search (for wide tables), type marks, and
 * A to Z or the table's order. A tick marks the current choice. It's the
 * card's By row (ColorByPicker) and the pivot's "Label leaf rows with".
 */
import * as React from "react";
import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Schema } from "reltab";
import { byName, ColumnSearch, keepOpenWhileClearing, useColumnsAZ } from "./ColumnSearch";
import { TickGlyph } from "./glyphs";
import { ChevronDown } from "./icons";
import { typeIcon } from "./typeIcon";
import "./ui.css";

/** With more choices than this, the list has a search. */
const SEARCH_FROM = 8;

export const ColumnSelect: React.FC<{
  schema: Schema;
  /** The columns to choose from, in the table's order. */
  choices: string[];
  /** The choice: a column, "" for the first choice (none), or null when they differ ("Mixed"). */
  value: string | null;
  /** The words for "" (as "Nothing", or "Its own values"); without them, there's no "". */
  noneLabel?: string;
  /** The select's name (and the popover's). */
  label: string;
  /** The search's name. */
  searchLabel: string;
  /** A column, or "" for none. */
  onChange: (column: string) => void;
  /** The select's own classes (its width), and its wrapper's. */
  className?: string;
  wrapClassName?: string;
  popClassName?: string;
  title?: string;
  /** After the choice's name, in the select. */
  tag?: React.ReactNode;
  /** Under the list, in the popover. */
  footer?: React.ReactNode;
  align?: "start" | "end";
}> = ({
  schema,
  choices,
  value,
  noneLabel,
  label,
  searchLabel,
  onChange,
  className,
  wrapClassName,
  popClassName,
  title,
  tag,
  footer,
  align = "end",
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const az = useColumnsAZ();
  const q = search.trim().toLowerCase();
  const listed = (az ? byName(choices, schema) : choices).filter(
    (c) => q === "" || schema.displayName(c).toLowerCase().includes(q)
  );
  const items = q === "" && noneLabel !== undefined ? ["", ...listed] : listed;
  const pick = (c: string) => {
    setOpen(false);
    if (c !== value) {
      onChange(c);
    }
  };
  const name = (c: string) => (c === "" ? noneLabel ?? "" : schema.displayName(c));
  return (
    <span className={"tui-aggwrap" + (wrapClassName ? " " + wrapClassName : "")}>
      <Popover.Root
        open={open}
        onOpenChange={(o) => {
          setSearch("");
          setOpen(o);
        }}
      >
        <Popover.Trigger asChild>
          <button
            type="button"
            className={"tui-aggsel tui-colsel" + (className ? " " + className : "")}
            aria-label={label}
            title={title}
          >
            <span className="tui-colsel-name">{value === null ? "Mixed" : name(value)}</span>
            {tag}
          </button>
        </Popover.Trigger>
        <ChevronDown size={12} strokeWidth={1.7} />
        <Popover.Portal>
          <Popover.Content
            className={"tad-ui tui-pop tui-narrow tui-colpop" + (popClassName ? " " + popClassName : "")}
            side="bottom"
            align={align}
            sideOffset={4}
            collisionPadding={8}
            aria-label={label}
            onEscapeKeyDown={keepOpenWhileClearing}
          >
            {choices.length > SEARCH_FROM ? (
              <ColumnSearch
                value={search}
                onChange={setSearch}
                autoFocus
                placeholder="Find a column"
                label={searchLabel}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && items.length > 0) {
                    pick(items[0]);
                  }
                }}
              />
            ) : null}
            <div className="tui-vlist" role="menu">
              {items.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="menuitemradio"
                  aria-checked={c === value}
                  className="tui-mi"
                  data-column={c}
                  onClick={() => pick(c)}
                >
                  {c === "" ? null : (
                    <span className="tui-typeicon" aria-hidden="true">
                      {typeIcon(schema.columnType(c).kind)}
                    </span>
                  )}
                  <span>{name(c)}</span>
                  {c === value ? (
                    <span className="tui-mi-check">
                      <TickGlyph size={13} stroke={2} />
                    </span>
                  ) : null}
                </button>
              ))}
              {items.length === 0 ? (
                <div className="tui-hint" style={{ padding: 6 }}>
                  No columns match
                </div>
              ) : null}
            </div>
            {footer}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </span>
  );
};
