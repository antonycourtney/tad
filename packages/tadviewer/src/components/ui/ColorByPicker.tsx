/*
 * The By row (colours by another column: doc/direct-plan.md, phase 5): whose
 * values set the colours, the column's own or another number column's. It's
 * the mock-up's select, as a list with a search for wide tables (journey 6),
 * and, when the view is pivoted, with the source's aggregation, which sets
 * its values in the pivot rows (the plan's findings for phase 5).
 */
import * as React from "react";
import { Schema } from "reltab";
import type { ViewParams } from "../../ViewParams";
import { aggLabel, aggTitleFor, columnAggChoices, ViewAgg } from "./aggs";
import { ColumnSelect } from "./ColumnSelect";
import { ChevronDown } from "./icons";
import "./ui.css";

/** The words for a column's own values. */
export const OWN_VALUES = "Its own values";

export const ColorByPicker: React.FC<{
  vp: ViewParams;
  schema: Schema;
  /** The number columns to choose from. */
  choices: string[];
  /** The source: a column, "" for the columns' own values, or null when they differ. */
  value: string | null;
  /** Another column was chosen (a setting of the columns' own). */
  own: boolean;
  /** The source's aggregation, when the view is pivoted. */
  agg: ViewAgg | null;
  onAggChange: (fn: ViewAgg) => void;
  /** A column, or "" for the columns' own values. */
  onChange: (by: string) => void;
  /** The columns can be colored by their own values (number columns). */
  ownOK?: boolean;
}> = ({ vp, schema, choices, value, own, agg, onAggChange, onChange, ownOK = true }) => {
  const name = (c: string) => (c === "" ? OWN_VALUES : schema.displayName(c));
  return (
    <ColumnSelect
      schema={schema}
      choices={choices}
      value={value}
      noneLabel={ownOK ? OWN_VALUES : undefined}
      label="Color by"
      searchLabel="Find a column to color by"
      onChange={onChange}
      className={"tui-cardsel tui-bysel" + (value === null ? " tui-mixed" : own ? " tui-own" : "")}
      wrapClassName="tui-bywrap"
      popClassName="tui-bypop"
      title={value ? `Colored by ${name(value)}’s values` + (agg ? `, ${aggLabel(agg)} in pivot rows` : "") : undefined}
      tag={value && agg ? <span className="tui-colsel-tag">· {aggLabel(agg)}</span> : null}
      footer={
        value && agg ? (
          <div className="tui-byagg">
            <span>In pivot rows, {name(value)} shows</span>
            <span className="tui-aggwrap">
              <select
                className="tui-aggsel"
                value={agg}
                aria-label={`How ${name(value)} is combined`}
                onChange={(e) => onAggChange(e.target.value as ViewAgg)}
              >
                {columnAggChoices(vp, schema, value).map((fn) => (
                  <option key={fn} value={fn} title={aggTitleFor(vp, schema, value, fn)}>
                    {aggLabel(fn)}
                  </option>
                ))}
              </select>
              <ChevronDown size={12} strokeWidth={1.7} />
            </span>
          </div>
        ) : null
      }
    />
  );
};
