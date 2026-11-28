/*
 * A column pivot's header options (doc/direct-plan.md, phase 4), as the
 * mock-up's "Column headers" popover: where the values go (with more than
 * one), the keys' order, how each pivot column's keys read, the values'
 * names, whether the names show how they're combined, and the totals.
 */
import * as React from "react";
import { StateRef } from "oneref";
import { AppState } from "../../AppState";
import * as columnActions from "../../columnActions";
import { Spread } from "../../colPivots";
import { ViewState } from "../../ViewState";
import { aggLabel } from "./aggs";
import { labelChoices } from "./ColumnCard";
import { Switch } from "./FormatEditor";
import { X } from "./icons";

const SegRow: React.FC<{
  label: string;
  options: { label: string; on: boolean; pick: () => void }[];
  wrap?: boolean;
}> = ({ label, options, wrap }) => (
  <div className={"tui-frow" + (wrap ? " tui-frow-top" : "")}>
    <span className="tui-frow-label">{label}</span>
    <div className={"tui-seg" + (wrap ? " tui-wrap tui-cph-wrap" : "")} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.label}
          type="button"
          className="tui-segb"
          aria-pressed={o.on}
          onClick={o.pick}
        >
          {o.label}
        </button>
      ))}
    </div>
  </div>
);

/** A value's name in the headers: saved when it changes (empty for its column's name). */
const NameInput: React.FC<{ column: string; name: string; onName: (s: string) => void }> = ({
  column,
  name,
  onName,
}) => {
  const [text, setText] = React.useState(name);
  React.useEffect(() => setText(name), [name]);
  const save = () => {
    if (text.trim() !== name.trim()) {
      onName(text.trim());
    }
  };
  return (
    <input
      type="text"
      className="tui-nin"
      value={text}
      placeholder={column}
      aria-label={`Name for ${column} in the headers`}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          save();
        }
        e.stopPropagation();
      }}
    />
  );
};

export const ColPivotOptionsPanel: React.FC<{
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  spread: Spread;
  onClose: () => void;
}> = ({ viewState, stateRef, spread, onClose }) => {
  const { viewParams: vp, baseSchema: schema } = viewState;
  const opts = vp.colPivotOptions;
  const set = (patch: Partial<typeof opts>) => columnActions.setColPivotOptions(patch, stateRef);
  const values = spread.values;
  const cp = spread.colPivot;
  const first = schema.columnType(cp[0]).kind;
  const ordered = first === "date" || first === "timestamp" || first === "integer" || first === "real";
  const name = (v: string) => opts.valueNames[v] || schema.displayName(v);
  const a0 = values.length > 0 ? aggLabel(vp.getAggFn(schema, values[0])) : "Sum";
  // How each pivot column's keys can read, shown with one of its keys:
  const dims = cp.flatMap((c, i) => {
    const ks = spread.keys.map((k) => k[i]).filter((v) => v !== null);
    const lc = labelChoices(viewState, c, ks.length > 0 ? ks[Math.floor(ks.length / 2)] : undefined);
    return lc !== null && lc.options.length > 1 ? [{ c, lc }] : [];
  });
  return (
    <div className="tui-cph" role="dialog" aria-label="Column headers">
      <div className="tui-poph">
        <span className="tui-poph-title">Column headers</span>
        <span className="tui-poph-note tui-cph-sub">a column for each {cp.map((c) => schema.displayName(c)).join(" › ")}</span>
        <button type="button" className="tui-iconbtn" aria-label="Close" onClick={onClose}>
          <X size={12} strokeWidth={1.8} />
        </button>
      </div>
      {values.length > 1 ? (
        <>
          <SegRow
            label="Values"
            options={[
              { label: "Above", on: opts.valuesAt === "top", pick: () => set({ valuesAt: "top" }) },
              { label: "Below", on: opts.valuesAt === "bottom", pick: () => set({ valuesAt: "bottom" }) },
            ]}
          />
          <div className="tui-hint tui-cph-note">
            {opts.valuesAt === "top"
              ? "A block for each value, with the columns under it"
              : "The values side by side, under each column"}
          </div>
        </>
      ) : null}
      <SegRow
        label="Order"
        options={[
          { label: ordered ? "Oldest first" : "A to Z", on: !opts.newestFirst, pick: () => set({ newestFirst: false }) },
          { label: ordered ? "Newest first" : "Z to A", on: opts.newestFirst, pick: () => set({ newestFirst: true }) },
        ]}
      />
      {dims.map(({ c, lc }) => (
        <SegRow
          key={c}
          label={schema.displayName(c)}
          wrap
          options={lc.options.map((o, i) => ({
            label: o.text,
            on: i === lc.on,
            pick: () => columnActions.setFormats([c], () => o.patch, o.what, stateRef),
          }))}
        />
      ))}
      <div className="tui-psep" />
      <div className="tui-plbl">Names of the values</div>
      {values.map((v) => (
        <div key={v} className="tui-frow">
          <span className="tui-dim">{schema.displayName(v)}</span>
          <NameInput
            column={schema.displayName(v)}
            name={opts.valueNames[v] ?? ""}
            onName={(s) => {
              const m = { ...opts.valueNames };
              if (s) {
                m[v] = s;
              } else {
                delete m[v];
              }
              set({ valueNames: m });
            }}
          />
        </div>
      ))}
      <Switch label="Show how they’re combined" on={opts.aggInNames} onChange={(on) => set({ aggInNames: on })} />
      <div className="tui-hint tui-cph-note">
        {opts.aggInNames ? `Like ${name(values[0] ?? "revenue")} · ${a0}` : `Just ${name(values[0] ?? "revenue")}`}
      </div>
      <div className="tui-psep" />
      <Switch label="Total column" on={opts.totals} onChange={(on) => set({ totals: on })} />
      {cp.length > 1 ? (
        <Switch
          label={`A total for each ${cp.slice(0, -1).map((c) => schema.displayName(c)).join(" › ")}`}
          on={opts.subtotals}
          onChange={(on) => set({ subtotals: on })}
        />
      ) : null}
    </div>
  );
};
