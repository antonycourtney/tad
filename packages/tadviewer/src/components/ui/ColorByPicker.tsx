/*
 * The By row (colours by another column: doc/direct-plan.md, phase 5): whose
 * values set the colours, the column's own or another number column's. It's
 * the mock-up's select, as a list with a search for wide tables (journey 6),
 * and, when the view is pivoted, with the source's aggregation, which sets
 * its values in the pivot rows (the plan's findings for phase 5).
 */
import * as React from "react";
import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { AggFn, Schema } from "reltab";
import { aggChoices, aggLabel, aggTitle } from "./aggs";
import { byName, ColumnSearch, useColumnsAZ } from "./ColumnSearch";
import { TickGlyph } from "./glyphs";
import { ChevronDown } from "./icons";
import { typeIcon } from "./typeIcon";
import "./ui.css";

/** The words for a column's own values. */
export const OWN_VALUES = "Its own values";

/** With more choices than this, the list has a search. */
const SEARCH_FROM = 8;

export const ColorByPicker: React.FC<{
  schema: Schema;
  /** The number columns to choose from. */
  choices: string[];
  /** The source: a column, "" for the columns' own values, or null when they differ. */
  value: string | null;
  /** Another column was chosen (a setting of the columns' own). */
  own: boolean;
  /** The source's aggregation, when the view is pivoted. */
  agg: AggFn | null;
  onAggChange: (fn: AggFn) => void;
  /** A column, or "" for the columns' own values. */
  onChange: (by: string) => void;
}> = ({ schema, choices, value, own, agg, onAggChange, onChange }) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const az = useColumnsAZ();
  const q = search.trim().toLowerCase();
  const listed = (az ? byName(choices, schema) : choices).filter(
    (c) => q === "" || schema.displayName(c).toLowerCase().includes(q)
  );
  const items = q === "" ? ["", ...listed] : listed;
  const pick = (by: string) => {
    setOpen(false);
    if (by !== value) {
      onChange(by);
    }
  };
  const name = (c: string) => (c === "" ? OWN_VALUES : schema.displayName(c));
  const label = value === null ? "Mixed" : name(value);
  return (
    <span className="tui-aggwrap tui-bywrap">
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
            className={
              "tui-aggsel tui-cardsel tui-bysel" +
              (value === null ? " tui-mixed" : own ? " tui-own" : "")
            }
            aria-label="Color by"
            title={
              value
                ? `Colored by ${label}’s values` +
                  (agg ? `, ${aggLabel(agg)} in pivot rows` : "")
                : undefined
            }
          >
            <span className="tui-bysel-name">{label}</span>
            {value && agg ? (
              <span className="tui-bysel-agg">· {aggLabel(agg)}</span>
            ) : null}
          </button>
        </Popover.Trigger>
        <ChevronDown size={12} strokeWidth={1.7} />
        <Popover.Portal>
          <Popover.Content
            className="tad-ui tui-pop tui-narrow tui-bypop"
            side="bottom"
            align="end"
            sideOffset={4}
            collisionPadding={8}
            aria-label="Color by"
          >
            {choices.length > SEARCH_FROM ? (
              <ColumnSearch
                value={search}
                onChange={setSearch}
                autoFocus
                placeholder="Find a column"
                label="Find a column to color by"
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
            {value && agg ? (
              <div className="tui-byagg">
                <span>In pivot rows, {name(value)} shows</span>
                <span className="tui-aggwrap">
                  <select
                    className="tui-aggsel"
                    value={agg}
                    aria-label={`How ${name(value)} is combined`}
                    onChange={(e) => onAggChange(e.target.value as AggFn)}
                  >
                    {aggChoices(schema.columnType(value)).map((fn) => (
                      <option key={fn} value={fn} title={aggTitle(fn)}>
                        {aggLabel(fn)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={12} strokeWidth={1.7} />
                </span>
              </div>
            ) : null}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </span>
  );
};
