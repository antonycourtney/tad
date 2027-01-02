/*
 * The settings card of the Direct design (doc/direct-plan.md, phase 1): it
 * opens under a column's row in the sidebar's list, for that column or for
 * the selection, or under the Defaults row for a type default. As on the
 * mock-up's Direct-One, Direct-Many and Direct-Default boards.
 *
 * Each row is a setting: Aggregate, Format (Auto, Full, Custom or Sci, then
 * the decimals and the 1,000s separator), Text (Plain or Links) and, for
 * numbers, Colors (a palette, or none), Low → high and Center. For several
 * columns a choice is on when every column has it, and part-on when some do;
 * a select shows Mixed. Blue marks a column's own setting (for a type
 * default: one that differs from Tad's), and ↺ goes back to the default.
 *
 * The footer says where the other settings come from, with a link to the
 * type default's card (and from there, back).
 */
import * as React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Immutable from "immutable";
import { StateRef } from "oneref";
import { AggFn, aggFns, ColumnKind, defaultAggFn, hasTimeZone, localTimeString, Schema, utcTimeString } from "reltab";
import * as columnActions from "../../columnActions";
import { nCols } from "../../columnActions";
import * as sel from "../../columnSelection";
import { builtinColors, hasOwnDisplay } from "../../columnEdits";
import { canColor, colorable, columnColors, ColorSpec, defaultColorSettings, paletteById } from "../../colorScales";
import { ColorByPicker } from "./ColorByPicker";
import { directionOptions, Swatches, swatchOptions } from "./ColorControls";
import { AppState } from "../../AppState";
import { FormatOptions } from "../../FormatOptions";
import { NumFormatOptions, FormatMethod } from "../../NumFormatOptions";
import { TextFormatOptions } from "../../TextFormatOptions";
import { builtinDefaultFormat, ViewParams } from "../../ViewParams";
import { ViewState } from "../../ViewState";
import {
  aggChoices,
  aggLabel,
  aggTitle,
  aggTitleFor,
  columnAggChoices,
  formulaNote,
  inAggOrder,
  ViewAgg,
} from "./aggs";
import { formatSummary, kindName, loadedRows } from "./FormatEditor";
import { CloseGlyph, MoreGlyph, ResetGlyph } from "./glyphs";
import { ChevronDown } from "./icons";
import * as calcActions from "../../calcActions";
import { calcInfo, hasPartNames, partName, rangeLabel } from "../../calcColumns";
import { DateFormatOptions, formatDateAs, GRAIN_FORMATS } from "../../DateFormatOptions";
import { TimeZoneChoice } from "../../TimeZoneFormatOptions";
import { canCalc, NewColumnSub } from "./NewColumnMenu";
import "./ui.css";
import { getNumberLocale } from "../../numberLocale";

/** A card's columns (`title`: its name, when it's the selection's own card, as "3 selected"), or a type default. */
export type CardTarget = { columns: string[]; title?: string } | { kind: ColumnKind };

/** The kinds of column that have a type default card. */
export const DEFAULT_KINDS: ColumnKind[] = ["integer", "real", "string"];

export const isNumKind = (kind: ColumnKind) => kind === "integer" || kind === "real";

/** "2 Sum, 1 Avg": what the columns have, when they differ (otherwise ""). */
const tally = <T,>(vals: T[], name: (v: T) => string): string => {
  const counts = new Map<string, number>();
  vals.forEach((v) => counts.set(name(v), (counts.get(name(v)) ?? 0) + 1));
  return counts.size > 1
    ? Array.from(counts.entries())
        .map(([k, n]) => `${n} ${k}`)
        .join(", ")
    : "";
};

/** "a, b or c". */
const orList = (items: string[]) =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;

/** "2 integer, 1 text": how many of each kind. */
export const kindsOf = (schema: Schema, cs: readonly string[]): string =>
  tallyAll(cs.map((c) => kindName(schema.columnType(c).kind).toLowerCase()));

const tallyAll = (names: string[]): string => {
  const counts = new Map<string, number>();
  names.forEach((k) => counts.set(k, (counts.get(k) ?? 0) + 1));
  return Array.from(counts.entries())
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
};

// --- The rows ---

interface SegOption<V> {
  v: V;
  label: React.ReactNode;
  title?: string;
}

/** Segmented choices: on when every value is this one, part-on when some are. */
function Seg<V>(props: {
  label: string;
  vals: V[];
  options: SegOption<V>[];
  allOwn: boolean;
  apply: (v: V) => void;
  className?: string;
}) {
  const { label, vals, options, allOwn, apply, className } = props;
  return (
    <div className={"tui-seg" + (className ? " " + className : "")} role="group" aria-label={label}>
      {options.map((o) => {
        const n = vals.filter((v) => v === o.v).length;
        const on = vals.length > 0 && n === vals.length;
        const part = n > 0 && !on;
        return (
          <button
            key={String(o.v)}
            type="button"
            className={"tui-segb" + (part ? " tui-part" : "") + (on && allOwn ? " tui-own" : "")}
            aria-pressed={on ? true : part ? "mixed" : false}
            aria-label={typeof o.label === "string" ? undefined : o.title}
            title={o.title}
            onClick={() => apply(o.v)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const CardRow: React.FC<{
  label: string;
  tip?: string;
  reset?: { title: string; onReset: () => void } | null;
  note?: string;
  children: React.ReactNode;
}> = ({ label, tip, reset, note, children }) => (
  <>
    <div className="tui-irow">
      <span className="tui-ilbl" title={tip}>
        {label}
      </span>
      <div className="tui-ictl">{children}</div>
      <span className="tui-ist">
        {reset ? (
          <button
            type="button"
            className="tui-rst"
            aria-label={reset.title}
            title={reset.title}
            onClick={reset.onReset}
          >
            <ResetGlyph />
          </button>
        ) : null}
      </span>
    </div>
    {note ? <div className="tui-inote">{note}</div> : null}
  </>
);

/** The aggregation select, with Mixed when the columns differ. */
const AggSelect: React.FC<{
  label: string;
  value: ViewAgg | null;
  choices: ViewAgg[];
  own: boolean;
  onChange: (fn: ViewAgg) => void;
  /** An aggregation's tooltip (Of the totals': the formula). */
  titleOf?: (fn: ViewAgg) => string | undefined;
}> = ({ label, value, choices, own, onChange, titleOf = aggTitle }) => (
  <span className="tui-aggwrap">
    <select
      className={"tui-aggsel tui-cardsel" + (value === null ? " tui-mixed" : own ? " tui-own" : "")}
      value={value ?? ""}
      aria-label={label}
      onChange={(e) => e.target.value && onChange(e.target.value as ViewAgg)}
    >
      <option value="" disabled>
        Mixed
      </option>
      {choices.map((fn) => (
        <option key={fn} value={fn} title={titleOf(fn)}>
          {aggLabel(fn)}
        </option>
      ))}
    </select>
    <ChevronDown size={12} strokeWidth={1.7} />
  </span>
);

/**
 * How a number column's values show: the mock-up's Auto, Full and Custom,
 * and (beyond the mock-up, which has no scientific notation) Sci: Custom's
 * fixed decimal places in scientific notation.
 */
type Method = FormatMethod | "sci" | "pct";

const methodOf = (f: NumFormatOptions): Method =>
  f.percent ? "pct" : f.formatMethod === "toLocaleString" && f.exponential ? "sci" : f.formatMethod;

/** Custom, Sci and % have a number of decimal places. */
const hasDecimals = (f: NumFormatOptions) => f.formatMethod === "toLocaleString";

const METHODS: SegOption<Method>[] = [
  { v: "auto", label: "Auto", title: "Up to 12 significant digits" },
  { v: "toString", label: "Full", title: "Every digit, as stored" },
  { v: "toLocaleString", label: "Custom", title: "A fixed number of decimal places" },
  { v: "sci", label: "Sci", title: "Scientific notation, with a fixed number of decimal places" },
  { v: "pct", label: "%", title: "A percentage, with a fixed number of decimal places: 0.125 shows as 12.5%" },
];

const METHOD_WHAT: Record<Method, string> = {
  auto: "Automatic numbers",
  toString: "Full precision",
  toLocaleString: "Custom decimals",
  sci: "Scientific notation",
  pct: "Percentages",
};

/**
 * The format change for choosing method `m`: Custom starts at 0 decimal
 * places for whole numbers and 2 for the rest, Sci at 2 and % at 1; each
 * keeps the decimal places of a format that has them.
 */
const methodPatch = (m: Method, f: NumFormatOptions, kind: string): Record<string, any> => {
  const decimalPlaces = hasDecimals(f)
    ? f.decimalPlaces
    : m === "pct"
    ? 1
    : m === "sci" || kind !== "integer"
    ? 2
    : 0;
  return m === "pct"
    ? { formatMethod: "toLocaleString", exponential: false, percent: true, decimalPlaces }
    : m === "sci"
    ? { formatMethod: "toLocaleString", exponential: true, percent: false, decimalPlaces }
    : m === "toLocaleString"
    ? { formatMethod: m, exponential: false, percent: false, decimalPlaces }
    : { formatMethod: m, exponential: false, percent: false };
};

const methodLabel = (m: Method) => String(METHODS.find((o) => o.v === m)?.label);

/** 1,000s separators, for Auto and Custom. */
const takesCommas = (f: NumFormatOptions) => ["auto", "toLocaleString", "pct"].includes(methodOf(f));

const COMMAS: SegOption<boolean>[] = [
  { v: true, label: "1,234", title: "With 1,000s separators" },
  { v: false, label: "1234", title: "Without 1,000s separators" },
];

const MAX_DECIMALS = 10;

/** The decimals stepper (Custom and Sci), then the 1,000s separators (Auto and Custom). */
const DigitsRow: React.FC<{
  /** The decimal places: the fewest and the most, if they all have them; else null. */
  decimals: [number, number] | null;
  /** With separators or not, for each column that takes them (none: no choice). */
  commas: boolean[];
  allOwn: boolean;
  onStep: (step: number) => void;
  onCommas: (on: boolean) => void;
}> = ({ decimals, commas, allOwn, onStep, onCommas }) => (
  // No reset of its own (Format's covers it), so its controls take that room too.
  <div className="tui-irow tui-digits">
    <span className="tui-ilbl" />
    <div className="tui-ictl">
      {decimals !== null ? (
        <>
          <div className="tui-dstep">
            <button
              type="button"
              aria-label="One fewer decimal place"
              disabled={decimals[1] <= 0}
              onClick={() => onStep(-1)}
            >
              −
            </button>
            <output aria-label="Decimal places">
              {decimals[0] === decimals[1] ? decimals[0] : `${decimals[0]}–${decimals[1]}`}
            </output>
            <button
              type="button"
              aria-label="One more decimal place"
              disabled={decimals[0] >= MAX_DECIMALS}
              onClick={() => onStep(1)}
            >
              +
            </button>
          </div>
          <span className="tui-dim tui-small tui-declbl">decimals</span>
        </>
      ) : null}
      {commas.length > 0 ? (
        <Seg
          label="Digits"
          className="tui-pushright"
          vals={commas}
          options={COMMAS}
          allOwn={allOwn}
          apply={onCommas}
        />
      ) : null}
    </div>
  </div>
);

const TEXT_OPTIONS: SegOption<boolean>[] = [
  { v: false, label: "Plain", title: "Plain text" },
  { v: true, label: "Links", title: "Show URLs as links" },
];

// --- The card ---

export interface ColumnCardProps {
  target: CardTarget;
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  /** Where the beak points, from the card's left edge (px). */
  beak?: number;
}

/** The ⋯ menu's items: [label, action], an item of its own, or null for a separator. */
type CardAction = [string, () => void] | { node: React.ReactNode } | null;

const CardShell: React.FC<{
  className: string;
  ariaLabel: string;
  title: string;
  sub: string;
  subTitle?: string;
  actions: CardAction[];
  beak?: number;
  onClose: () => void;
  foot: React.ReactNode;
  children: React.ReactNode;
}> = ({ className, ariaLabel, title, sub, subTitle, actions, beak, onClose, foot, children }) => (
  <div
    className={"tui-dcard " + className}
    role="group"
    aria-label={ariaLabel}
    style={beak !== undefined ? ({ "--tui-beak": `${beak}px` } as React.CSSProperties) : undefined}
    onKeyDown={(e) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    }}
  >
    <div className="tui-ihead">
      <div className="tui-ititles">
        <span className="tui-ititle">{title}</span>
        <span className="tui-isub" title={subTitle}>
          {sub}
        </span>
      </div>
      <div className="tui-iacts">
        {actions.length > 0 ? (
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <button type="button" className="tui-selact" aria-label={`More for ${title}`} title="More">
                <MoreGlyph />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="tad-ui tui-menu tui-cardmenu"
                align="end"
                sideOffset={4}
                collisionPadding={8}
              >
                {actions.map((a, i) =>
                  a === null ? (
                    <DropdownMenu.Separator key={i} className="tui-sep" />
                  ) : "node" in a ? (
                    <React.Fragment key={i}>{a.node}</React.Fragment>
                  ) : (
                    <DropdownMenu.Item key={i} className="tui-mi" onSelect={a[1]}>
                      <span>{a[0]}</span>
                    </DropdownMenu.Item>
                  )
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : null}
        <button
          type="button"
          className="tui-selact"
          aria-label="Close the settings"
          title="Close (Esc)"
          onClick={onClose}
        >
          <CloseGlyph />
        </button>
      </div>
    </div>
    <div className="tui-irows">{children}</div>
    {foot}
  </div>
);

export const ColumnCard: React.FC<ColumnCardProps> = (props) =>
  "kind" in props.target ? (
    <DefaultCard {...props} kind={props.target.kind} />
  ) : (
    <ColumnsCard {...props} columns={props.target.columns} setTitle={props.target.title} />
  );

/** The largest loaded value of a number column (it shows the most of a format). */
const largestLoaded = (viewState: ViewState, column: string): number | bigint | null => {
  let max: number | bigint | null = null;
  for (const r of loadedRows(viewState)) {
    const v = r?.[column];
    if ((typeof v === "number" || typeof v === "bigint") && (max === null || v > max)) {
      max = v;
    }
  }
  return max;
};

const asNum = (f: FormatOptions | undefined): NumFormatOptions | null =>
  f instanceof NumFormatOptions ? f : null;

/** The calculated column's SQL, if `c` is one. */
const calcSql = (vp: ViewParams, c: string): string | null => vp.calcColumns.find((x) => x.id === c)?.sql ?? null;

/** Whether a number column shows as names (Mar) or ranges (500–1,000), not as numbers. */
const showsAsLabel = (vp: ViewParams, c: string): boolean => {
  const own = asNum(vp.columnFormats.get(c));
  const sql = calcSql(vp, c);
  return (
    !!own?.rangeStep ||
    (sql !== null && hasPartNames(calcInfo(sql).part) && !!own?.names)
  );
};

/** A value from the middle of the loaded ones (as the mock-up's examples are), or null. */
const middleLoaded = (viewState: ViewState, c: string): any => {
  const vs: any[] = [];
  for (const r of loadedRows(viewState)) {
    const v = r?.[c];
    if (v != null) {
      vs.push(v);
    }
  }
  vs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return vs.length > 0 ? vs[Math.floor(vs.length / 2)] : null;
};

interface LabelChoices {
  /** The row's label: Format for a date, Show as for a number. */
  label: string;
  options: { text: string; title?: string; patch: Record<string, any>; what: string }[];
  /** The option that's on. */
  on: number;
}

/**
 * The ways a column's values can read, as the mock-up's labelOpts: a date in
 * the formats that suit its grain; a month, weekday or quarter number as a
 * name or the number; a range's start as the range or the number. Each
 * option shows a value from the column that way. Null for other columns.
 */
export const labelChoices = (viewState: ViewState, c: string, example?: any): LabelChoices | null => {
  const { viewParams: vp, baseSchema: schema } = viewState;
  const ct = schema.columnType(c);
  const sql = calcSql(vp, c);
  const info = sql !== null ? calcInfo(sql) : {};
  const own = vp.columnFormats.get(c);
  const sample = example !== undefined ? example : middleLoaded(viewState, c);
  if (ct.kind === "date" || (ct.kind === "timestamp" && info.grain !== undefined)) {
    const ids = GRAIN_FORMATS[info.grain ?? "day"];
    const cur = own instanceof DateFormatOptions && ids.includes(own.dateFormat) ? own.dateFormat : ids[0];
    const text = sample !== null ? ct.stringRender(sample) : new Date().toISOString().slice(0, 10);
    return {
      label: "Format",
      options: ids.map((id) => ({
        text: formatDateAs(text, id),
        patch: { dateFormat: id },
        what: "Dates as " + formatDateAs(text, id),
      })),
      on: ids.indexOf(cur),
    };
  }
  if (hasTimeZone(ct)) {
    const v = sample ?? new Date();
    const zones: { text: string; title: string; timeZone: TimeZoneChoice }[] = [
      { text: "This computer’s", title: localTimeString(v), timeZone: "local" },
      { text: "UTC", title: utcTimeString(v), timeZone: "UTC" },
    ];
    return {
      label: "Time zone",
      options: zones.map(({ text, title, timeZone }) => ({
        text,
        title,
        patch: { timeZone },
        what: timeZone === "UTC" ? "Times in UTC" : "Times in this computer’s time zone",
      })),
      on: vp.showsUTC(c) ? 1 : 0,
    };
  }
  if (ct.kind !== "integer" && ct.kind !== "real") {
    return null;
  }
  const n = sample === null ? null : Number(sample);
  const num = asNum(own);
  if (hasPartNames(info.part)) {
    const v = n ?? (info.part === "isodow" ? 1 : 3);
    return {
      label: "Show as",
      options: [
        { text: partName(info.part, v) ?? String(v), patch: { names: true, commas: false }, what: "Names" },
        { text: String(v), patch: { names: false, commas: false }, what: "Numbers" },
      ],
      on: num?.names ? 0 : 1,
    };
  }
  const step = num?.rangeStep ?? info.range;
  if (step) {
    const v = n ?? step;
    return {
      label: "Show as",
      options: [
        { text: rangeLabel(v, step, ct.kind === "integer"), patch: { rangeStep: step }, what: "Ranges" },
        { text: v.toLocaleString(getNumberLocale()), patch: { rangeStep: null }, what: "Numbers" },
      ],
      on: num?.rangeStep ? 0 : 1,
    };
  }
  return null;
};

const ColumnsCard: React.FC<ColumnCardProps & { columns: string[]; setTitle?: string }> = ({
  columns: SC,
  setTitle,
  viewState,
  stateRef,
  beak,
}) => {
  const { viewParams: vp, baseSchema: schema, colSel } = viewState;
  const kindOf = (c: string) => schema.columnType(c).kind as ColumnKind;
  const one = SC.length === 1 ? SC[0] : null;
  const nums = SC.filter((c) => isNumKind(kindOf(c)));
  const texts = SC.filter((c) => kindOf(c) === "string");
  const both = nums.length > 0 && texts.length > 0;
  const fmtOf = (c: string) => vp.getColumnFormat(schema, c);
  const ownFmt = (c: string) => vp.columnFormats.has(c);
  const close = () => columnActions.clearSelection(stateRef);
  const kn = one ? kindName(kindOf(one)) : "";
  const defaultFormatOf = (c: string) => vp.defaultFormats.get(kindOf(c)) as FormatOptions | undefined;
  const hidden = (c: string) => !vp.displayColumns.includes(c);

  const rows: React.ReactNode[] = [];

  // Aggregate
  const aggV = SC.map((c) => vp.getAggFn(schema, c));
  const aggOwn = SC.map((c) => c in vp.aggMap);
  const sameAgg = aggV.every((a) => a === aggV[0]);
  const choices = inAggOrder(
    Array.from(new Set(SC.flatMap((c): ViewAgg[] => [...aggFns(schema.columnType(c)), ...columnAggChoices(vp, schema, c)])))
  );
  const fxNote = one !== null && sameAgg && aggV[0] === "ofTotals" ? formulaNote(vp, schema, one) : null;
  const textChoices = texts.length > 0 ? aggChoices(schema.columnType(texts[0])).map(aggLabel) : [];
  rows.push(
    <CardRow
      key="agg"
      label="Aggregate"
      tip="What pivot rows and the totals row show"
      reset={
        aggOwn.some(Boolean)
          ? {
              title: one
                ? `Use the ${kn} default (${aggLabel(vp.getDefaultAggFn(schema.columnType(one)))})`
                : "Use each column’s type default",
              onReset: () => columnActions.clearAggs(SC, stateRef),
            }
          : null
      }
      note={
        !sameAgg
          ? tally(aggV, aggLabel)
          : fxNote !== null
          ? fxNote
          : nums.length > 0 && nums.length < SC.length && texts.length > 0
          ? `Text columns take ${orList(textChoices)}`
          : vp.vpivots.length === 0
          ? "Shown when the rows are pivoted"
          : ""
      }
    >
      <AggSelect
        label="Aggregate"
        value={sameAgg ? aggV[0] : null}
        choices={choices}
        own={aggOwn.every(Boolean)}
        onChange={(fn) => columnActions.setAggs(SC, fn, stateRef)}
        titleOf={(fn) => (one !== null ? aggTitleFor(vp, schema, one, fn) : aggTitle(fn))}
      />
    </CardRow>
  );

  // How a single date, or a number that stands for a name or a range, reads:
  const labels = one ? labelChoices(viewState, one) : null;
  const plainNums = nums.filter((c) => !showsAsLabel(vp, c));

  // Format, for the numbers
  if (plainNums.length > 0) {
    const cs = plainNums;
    const fs = cs.map((c) => asNum(fmtOf(c))!);
    const mV = fs.map(methodOf);
    const fOwn = cs.map(ownFmt);
    let example = "";
    if (one) {
      const v = largestLoaded(viewState, one);
      const s = v !== null ? fmtOf(one).getFormatter(kindOf(one))(v) : null;
      example = s ? `Shows ${s}` : "";
    }
    const def1 = one ? asNum(defaultFormatOf(one)) : null;
    rows.push(
      <CardRow
        key="fmt"
        label={both ? "Numbers" : "Format"}
        tip={"How the numbers show" + (tally(mV, methodLabel) ? ". Now " + tally(mV, methodLabel) : "")}
        reset={
          fOwn.some(Boolean)
            ? {
                title:
                  one && def1
                    ? `Use the ${kn} default (${formatSummary(def1)})`
                    : "Use each column’s type default",
                onReset: () => columnActions.clearFormats(cs, stateRef),
              }
            : null
        }
        note={(cs.length < SC.length && !both ? `For the ${nCols(cs.length, "number column")}` : "") || example}
      >
        <Seg
          label="Format"
          vals={mV}
          options={METHODS}
          allOwn={fOwn.every(Boolean)}
          apply={(m) =>
            columnActions.setFormats(
              cs,
              (f, c) => (f instanceof NumFormatOptions ? methodPatch(m, f, kindOf(c)) : null),
              METHOD_WHAT[m],
              stateRef
            )
          }
        />
      </CardRow>
    );
    const notFull = cs.filter((c) => asNum(fmtOf(c))!.formatMethod !== "toString");
    if (notFull.length > 0) {
      const custom = notFull.filter((c) => hasDecimals(asNum(fmtOf(c))!));
      const dps = custom.map((c) => asNum(fmtOf(c))!.decimalPlaces ?? 0);
      const withCommas = notFull.filter((c) => takesCommas(asNum(fmtOf(c))!));
      rows.push(
        <DigitsRow
          key="digits"
          decimals={
            custom.length > 0 && custom.length === notFull.length
              ? [Math.min(...dps), Math.max(...dps)]
              : null
          }
          commas={withCommas.map((c) => asNum(fmtOf(c))!.commas)}
          allOwn={notFull.every(ownFmt)}
          onStep={(step) =>
            columnActions.setFormats(
              custom,
              (f) =>
                f instanceof NumFormatOptions
                  ? { decimalPlaces: Math.max(0, Math.min(MAX_DECIMALS, (f.decimalPlaces ?? 0) + step)) }
                  : null,
              step < 0 ? "One fewer decimal place" : "One more decimal place",
              stateRef
            )
          }
          onCommas={(on) =>
            columnActions.setFormats(
              withCommas,
              (f) => (f instanceof NumFormatOptions ? { commas: on } : null),
              on ? "1,000s separators" : "No 1,000s separators",
              stateRef
            )
          }
        />
      );
    }
  }

  if (labels !== null) {
    const own = ownFmt(one!);
    rows.push(
      <CardRow
        key="labels"
        label={labels.label}
        tip="How its values read"
        reset={own ? { title: `Use the ${kn} default`, onReset: () => columnActions.clearFormats([one!], stateRef) } : null}
      >
        <Seg
          label={labels.label}
          className="tui-wrap"
          vals={[labels.on]}
          options={labels.options.map((o, i) => ({ v: i, label: o.text, title: o.title ?? o.text }))}
          allOwn={own}
          apply={(i) => columnActions.setFormats([one!], () => labels.options[i].patch, labels.options[i].what, stateRef)}
        />
      </CardRow>
    );
  }

  // Text
  if (texts.length > 0) {
    const lV = texts.map((c) => (fmtOf(c) as TextFormatOptions).urlsAsHyperlinks);
    rows.push(
      <CardRow
        key="text"
        label={both ? "Text" : "Format"}
        tip={"How text shows" + (tally(lV, (v) => (v ? "links" : "plain")) ? ". Now " + tally(lV, (v) => (v ? "links" : "plain")) : "")}
        reset={
          texts.some(ownFmt)
            ? { title: "Use the Text default", onReset: () => columnActions.clearFormats(texts, stateRef) }
            : null
        }
      >
        <Seg
          label="Text"
          vals={lV}
          options={TEXT_OPTIONS}
          allOwn={texts.every(ownFmt)}
          apply={(v) =>
            columnActions.setFormats(
              texts,
              (f) => (f instanceof TextFormatOptions ? { urlsAsHyperlinks: v } : null),
              v ? "URLs as links" : "Plain text",
              stateRef
            )
          }
        />
      </CardRow>
    );
  }

  // Colours by value: a number column's own, or (any column) a number column's.
  const tinted = SC.filter((c) => canColor(schema, c));
  if (tinted.length > 0) {
    rows.push(...colorRows(tinted, SC.length, one, vp, schema, stateRef, viewState));
  }

  // The footer: where the rest comes from.
  const ks = DEFAULT_KINDS.filter((k) => SC.some((c) => kindOf(c) === k));
  const own = SC.some((c) => hasOwnDisplay(vp, c));
  const openDefault = (k: ColumnKind) =>
    columnActions.updateSelection((s) => ({ ...s, cardDef: k }), stateRef);
  const foot =
    ks.length > 0 ? (
      <div className="tui-dfoot">
        <span>
          {(own ? "Blue is set here; the rest comes from " : "All of this comes from ") +
            (ks.length === 1 ? "the" : "their type defaults:")}
        </span>
        {ks.map((k) => {
          const n = schema.columns.filter((c) => kindOf(c) === k).length;
          return (
            <button
              key={k}
              type="button"
              className="tui-link"
              title={`What every ${kindName(k).toLowerCase()} column starts with (${nCols(n)})`}
              onClick={() => openDefault(k)}
            >
              {(ks.length === 1 ? `${kindName(k)} default` : kindName(k)) + " ›"}
            </button>
          );
        })}
      </div>
    ) : null;

  const ownD = SC.filter((c) => hasOwnDisplay(vp, c));
  const actions: CardAction[] = [
    [one ? "Show only this column" : `Show only these ${SC.length}`, () => columnActions.showOnly(SC, stateRef)],
  ];
  if (one && !hidden(one) && canCalc(viewState) && !(one in viewState.calcErrors)) {
    actions.push({
      node: (
        <NewColumnSub
          column={one}
          viewState={viewState}
          stateRef={stateRef}
          label={`New column from ${schema.displayName(one)}…`}
          icon={false}
        />
      ),
    });
  }
  if (one && vp.calcColumns.some((c) => c.id === one)) {
    actions.push(["Edit the calculation…", () => calcActions.editFormula(one, stateRef)]);
  }
  if (ownD.length > 0) {
    actions.push(null, ["Reset the display to the defaults", () => columnActions.resetDisplay(SC, stateRef)]);
  }

  const names = SC.map((c) => schema.displayName(c));
  return (
    <CardShell
      className="tui-cols"
      ariaLabel={"Settings for " + (one ? schema.displayName(one) : nCols(SC.length))}
      title={setTitle ?? (one ? schema.displayName(one) : nCols(SC.length))}
      sub={one ? kn + (hidden(one) ? ", hidden" : "") : `${kindsOf(schema, SC)}: ${names.join(", ")}`}
      subTitle={one ? undefined : names.join(", ")}
      actions={actions}
      beak={beak}
      onClose={close}
      foot={foot}
    >
      {rows}
    </CardShell>
  );
};

// --- Colours by value (the mock-up's Colors, Low → high and Center rows) ---

const CENTERS: SegOption<"zero" | "mean">[] = [
  { v: "zero", label: "Zero" },
  { v: "mean", label: "Average" },
];

/** The colour rows of the columns that can be coloured (`nums`: numbers by their own values, or any column by a number column's). */
const colorRows = (
  nums: string[],
  nSelected: number,
  one: string | null,
  vp: ViewParams,
  schema: Schema,
  stateRef: StateRef<AppState>,
  viewState: ViewState
): React.ReactNode[] => {
  const rows: React.ReactNode[] = [];
  const kindOf = (c: string) => schema.columnType(c).kind as ColumnKind;
  const specs = new Map<string, ColorSpec | null>(nums.map((c) => [c, columnColors(vp, schema, c)]));
  const colV = nums.map((c) => specs.get(c)?.palette.id ?? null);
  const nk1 = nums.every((c) => kindOf(c) === kindOf(nums[0])) ? kindOf(nums[0]) : null;
  const def1 = nk1 ? defaultColorSettings(vp, nk1) : null;
  const colOwn = (c: string) => {
    const o = vp.columnColors[c];
    return o != null && (o.on !== undefined || o.palette !== undefined);
  };
  const mix = tally(colV, (v) => (v ? paletteById(v)?.name ?? v : "no colors"));
  const inh = one ? defaultColorSettings(vp, kindOf(one)) : null;
  const allNums = nums.every((c) => colorable(kindOf(c)));
  // A pivoted column's colours colour its labels in the pivot column (the leaf label column's, the leaf rows').
  const labelNote =
    one !== null && vp.vpivots.includes(one)
      ? `Colors the ${schema.displayName(one)} labels in the pivot column`
      : one !== null && vp.pivotLeafColumn === one && vp.vpivots.length > 0
      ? "Colors the leaf rows’ labels in the pivot column too"
      : undefined;
  const note = nums.length < nSelected ? `For ${nums.length} of the ${nSelected} columns` : labelNote;
  rows.push(
    <CardRow
      key="colors"
      label="Colors"
      tip={
        (allNums
          ? "Color the cells by value: one color light to dark, or two either side of a center"
          : "Color the cells by a number column’s values: the sorted one, until you choose") +
        (mix ? ". Now " + mix : "")
      }
      reset={
        nums.some(colOwn)
          ? {
              title: inh
                ? colorable(kindOf(one!))
                  ? `Use the ${kindName(kindOf(one!))} default (${inh.on ? paletteById(inh.palette)?.name : "no colors"})`
                  : "No colors"
                : "Use each column’s type default",
              onReset: () => columnActions.clearColors(nums, stateRef),
            }
          : null
      }
      note={note}
    >
      <Swatches
        label="Colors"
        vals={colV}
        options={swatchOptions(
          def1 && nk1 && colorable(nk1) ? (def1.on ? def1.palette : null) : undefined,
          nk1 && colorable(nk1) ? kindName(nk1) : ""
        )}
        allOwn={nums.every(colOwn)}
        apply={(v) => columnActions.setColorPalette(nums, v, stateRef)}
      />
    </CardRow>
  );
  const colored = nums.filter((c) => specs.get(c) != null);
  if (colored.length > 0) {
    const cspecs = colored.map((c) => specs.get(c)!);
    const ownOf = (key: "reversed" | "center") => (c: string) => vp.columnColors[c]?.[key] !== undefined;
    // By: whose values set the colours (the mock-up's By row).
    const byV = cspecs.map((sp) => sp.by ?? "");
    const sameBy = byV.every((b) => b === byV[0]);
    const byOwn = byV.some((b) => b !== "");
    const src = sameBy && byV[0] !== "" ? byV[0] : null;
    // (Only number columns can be coloured by their own values.)
    const ownOK = colored.every((c) => colorable(kindOf(c)));
    const byNotes: string[] = [];
    if (src !== null && !vp.displayColumns.includes(src) && !vp.values.includes(src)) {
      byNotes.push(`${src} is hidden, but its values still set the colors`);
    }
    // (Below zero: in the range of the values that set the colours, at the top level.)
    const top = viewState.queryView?.levelStats?.[1];
    if (src !== null && colored.some((c) => (top?.[c]?.lo ?? 0) < 0) && cspecs.some((sp) => sp.palette.kind !== "div")) {
      byNotes.push(`${src} has values below zero: a diverging palette shows them`);
    }
    const pivoted = vp.vpivots.length > 0 || vp.colPivot.length > 0;
    rows.push(
      <CardRow
        key="by"
        label="By"
        tip={
          "Whose values set the colors: " +
          (ownOK ? "the column’s own, or another number column’s" : "a number column’s") +
          ", hidden or not" +
          (sameBy ? "" : ". Now " + tally(byV, (b) => b || "their own"))
        }
        reset={
          byOwn && colored.some((c) => colorable(kindOf(c)))
            ? {
                title: `Color by ${colored.length === 1 ? "its" : "their"} own values`,
                onReset: () =>
                  columnActions.setColorBy(
                    colored.filter((c) => colorable(kindOf(c))),
                    "",
                    stateRef
                  ),
              }
            : null
        }
        note={byNotes.length > 0 ? byNotes.join(". ") : undefined}
      >
        <ColorByPicker
          vp={vp}
          schema={schema}
          choices={schema.columns.filter((c) => colorable(schema.columnType(c).kind) && !(one !== null && c === one))}
          value={sameBy ? byV[0] : null}
          own={byOwn}
          ownOK={ownOK}
          agg={src !== null && pivoted ? vp.getAggFn(schema, src) : null}
          onAggChange={(fn) => columnActions.setAggs([src!], fn, stateRef)}
          onChange={(b) => columnActions.setColorBy(colored, b, stateRef)}
        />
      </CardRow>
    );
    rows.push(
      <CardRow
        key="direction"
        label="Low → high"
        tip="Which end of the palette the high values get"
        reset={
          colored.some(ownOf("reversed"))
            ? {
                title: "Use the default direction",
                onReset: () =>
                  columnActions.setColorField(colored, "reversed", undefined, "The default direction", stateRef),
              }
            : null
        }
      >
        <Seg
          label="Low → high"
          vals={cspecs.map((sp) => sp.reversed)}
          options={directionOptions(cspecs[0].palette)}
          allOwn={colored.every(ownOf("reversed"))}
          apply={(v) => columnActions.setColorField(colored, "reversed", v, "Flipped the colors", stateRef)}
        />
      </CardRow>
    );
    if (cspecs.every((sp) => sp.palette.kind === "div")) {
      rows.push(
        <CardRow
          key="center"
          label="Center"
          tip="The value that gets the neutral color"
          reset={
            colored.some(ownOf("center"))
              ? {
                  title: "Use the default center",
                  onReset: () =>
                    columnActions.setColorField(colored, "center", undefined, "The default center", stateRef),
                }
              : null
          }
        >
          <Seg
            label="Center"
            vals={cspecs.map((sp) => sp.center)}
            options={CENTERS}
            allOwn={colored.every(ownOf("center"))}
            apply={(v) =>
              columnActions.setColorField(
                colored,
                "center",
                v,
                v === "mean" ? "Centered on the average" : "Centered on zero",
                stateRef
              )
            }
          />
        </CardRow>
      );
    }
  }
  return rows;
};

/** A number type default's colour rows. */
const defaultColorRows = (k: ColumnKind, vp: ViewParams, stateRef: StateRef<AppState>): React.ReactNode[] => {
  const rows: React.ReactNode[] = [];
  const kl = kindName(k).toLowerCase();
  const hd = defaultColorSettings(vp, k);
  const b = builtinColors(k);
  const own = hd.on !== b.on || (hd.on && hd.palette !== b.palette);
  rows.push(
    <CardRow
      key="colors"
      label="Colors"
      tip={`Color every ${kl} column by value, or none of them`}
      reset={
        own
          ? {
              title: `Use Tad’s default (${b.on ? paletteById(b.palette)?.name : "no colors"})`,
              onReset: () => columnActions.setDefaultColors(k, { on: b.on, palette: b.palette }, stateRef),
            }
          : null
      }
      note={hd.on ? `Every ${kl} column is colored, unless it’s set not to be` : `Only the ${kl} columns you color`}
    >
      <Swatches
        label="Colors"
        vals={[hd.on ? hd.palette : null]}
        options={swatchOptions(undefined, "")}
        allOwn={own}
        apply={(v) =>
          columnActions.setDefaultColors(k, v !== null ? { on: true, palette: v } : { on: false }, stateRef)
        }
      />
    </CardRow>
  );
  const palette = paletteById(hd.palette);
  if (hd.on && palette) {
    const revOwn = hd.reversed !== b.reversed;
    rows.push(
      <CardRow
        key="direction"
        label="Low → high"
        tip="Which end of the palette the high values get"
        reset={
          revOwn
            ? { title: "Use Tad’s default", onReset: () => columnActions.setDefaultColors(k, { reversed: b.reversed }, stateRef) }
            : null
        }
      >
        <Seg
          label="Low → high"
          vals={[hd.reversed]}
          options={directionOptions(palette)}
          allOwn={revOwn}
          apply={(v) => columnActions.setDefaultColors(k, { reversed: v }, stateRef)}
        />
      </CardRow>
    );
  }
  return rows;
};

const DefaultCard: React.FC<ColumnCardProps & { kind: ColumnKind }> = ({
  kind: k,
  viewState,
  stateRef,
  beak,
}) => {
  const { viewParams: vp, baseSchema: schema, colSel } = viewState;
  const ct = schema.dialect.coreColumnTypes[k as "integer" | "real" | "string"];
  const kl = kindName(k).toLowerCase();
  const ofKind = schema.columns.filter((c) => schema.columnType(c).kind === k);
  const close = () => columnActions.clearSelection(stateRef);
  const rows: React.ReactNode[] = [];

  const agg = vp.getDefaultAggFn(ct);
  const builtinAgg = defaultAggFn(ct);
  rows.push(
    <CardRow
      key="agg"
      label="Aggregate"
      tip="What pivot rows and the totals row show"
      reset={
        agg !== builtinAgg
          ? {
              title: `Use Tad’s default (${aggLabel(builtinAgg)})`,
              onReset: () => columnActions.setDefaultAgg(k, null, stateRef),
            }
          : null
      }
    >
      <AggSelect
        label="Aggregate"
        value={agg}
        choices={aggChoices(ct)}
        own={agg !== builtinAgg}
        onChange={(fn) => columnActions.setDefaultAgg(k, fn as AggFn, stateRef)}
      />
    </CardRow>
  );

  const fd = vp.defaultFormats.get(k) as FormatOptions | undefined;
  const builtin = builtinDefaultFormat(k);
  const fOwn = fd != null && builtin != null && !Immutable.is(fd, builtin);
  const nf = asNum(fd);
  if (nf) {
    rows.push(
      <CardRow
        key="fmt"
        label="Format"
        tip="How the numbers show"
        reset={
          fOwn
            ? {
                title: `Use Tad’s default (${formatSummary(builtin as NumFormatOptions)})`,
                onReset: () => columnActions.setDefaultFormat(k, null, stateRef),
              }
            : null
        }
      >
        <Seg
          label="Format"
          vals={[methodOf(nf)]}
          options={METHODS}
          allOwn={fOwn}
          apply={(m) => columnActions.setDefaultFormat(k, methodPatch(m, nf, k), stateRef)}
        />
      </CardRow>
    );
    if (nf.formatMethod !== "toString") {
      const dp = nf.decimalPlaces ?? 0;
      rows.push(
        <DigitsRow
          key="digits"
          decimals={hasDecimals(nf) ? [dp, dp] : null}
          commas={takesCommas(nf) ? [nf.commas] : []}
          allOwn={fOwn}
          onStep={(step) =>
            columnActions.setDefaultFormat(
              k,
              { decimalPlaces: Math.max(0, Math.min(MAX_DECIMALS, dp + step)) },
              stateRef
            )
          }
          onCommas={(on) => columnActions.setDefaultFormat(k, { commas: on }, stateRef)}
        />
      );
    }
    rows.push(...defaultColorRows(k, vp, stateRef));
  } else if (fd instanceof TextFormatOptions) {
    rows.push(
      <CardRow
        key="text"
        label="Format"
        tip="How text shows"
        reset={
          fOwn
            ? {
                title: `Use Tad’s default (${(builtin as TextFormatOptions).urlsAsHyperlinks ? "links" : "plain text"})`,
                onReset: () => columnActions.setDefaultFormat(k, null, stateRef),
              }
            : null
        }
      >
        <Seg
          label="Text"
          vals={[fd.urlsAsHyperlinks]}
          options={TEXT_OPTIONS}
          allOwn={fOwn}
          apply={(v) => columnActions.setDefaultFormat(k, { urlsAsHyperlinks: v }, stateRef)}
        />
      </CardRow>
    );
  }

  const back = sel.cardColumn({ ...colSel, cardDef: null }) ?? (sel.setCardOpen({ ...colSel, cardDef: null }) ? sel.SET_CARD : null);
  const SC = schema.columns.filter((c) => colSel.sel.includes(c));
  const foot = (
    <div className="tui-dfoot">
      <span>Blue differs from Tad’s defaults. A column’s own settings win over these.</span>
      {back !== null ? (
        <button
          type="button"
          className="tui-link"
          title="Back to the column’s settings"
          onClick={() => columnActions.updateSelection((s) => ({ ...s, cardDef: null }), stateRef)}
        >
          ‹ Back to {SC.length === 1 ? schema.displayName(SC[0]) : nCols(SC.length)}
        </button>
      ) : null}
    </div>
  );

  const actions: CardAction[] = [];
  if (ofKind.length > 0) {
    actions.push([
      `Select the ${nCols(ofKind.length, kl + " column")}`,
      () => {
        const order = vp.orderedColumns(schema.columns);
        columnActions.updateSelection(() => sel.openCard(ofKind, order), stateRef);
      },
    ]);
  }
  actions.push(["Reset to Tad’s defaults", () => columnActions.resetTypeDefault(k, stateRef)]);

  return (
    <CardShell
      className="tui-def"
      ariaLabel={`Settings for ${kindName(k)} columns`}
      title={`${kindName(k)} default`}
      sub={
        ofKind.length > 0
          ? `The ${nCols(ofKind.length, kl + " column")} here start with these`
          : "None in this table yet. New ones start with these"
      }
      actions={actions}
      beak={beak}
      onClose={close}
      foot={foot}
    >
      {rows}
    </CardShell>
  );
};
