/*
 * A column header's menu (its ▾ button, or right-click): sort, pivot,
 * filter, format, aggregation, hide. When the column is one of several
 * selected, the menu is for the selection instead (as on the mock-up's
 * Direct-Many board). "Format…" opens the column's settings card in the
 * sidebar. The grid (DomDataGrid) owns the menu's root and trigger; this is
 * the menu itself.
 */
import * as React from "react";
import { DateFormatOptions } from "../../DateFormatOptions";
import { TimeZoneFormatOptions } from "../../TimeZoneFormatOptions";
import { calcInfo } from "../../calcColumns";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { StateRef } from "oneref";
import { AggFn, hasTimeZone } from "reltab";
import * as actions from "../../actions";
import * as columnActions from "../../columnActions";
import { nCols } from "../../columnActions";
import { inListOrder } from "../../columnEdits";
import * as sel from "../../columnSelection";
import { AppState } from "../../AppState";
import { filteredColumns } from "../../filterChips";
import { requestColumnFilter } from "../../uiEvents";
import { ViewState } from "../../ViewState";
import { HeaderPanel } from "../gridTypes";
import {
  editableFormat,
  formatSummary,
  FormatEditor,
  loadedRows,
  sampleValues,
} from "./FormatEditor";
import {
  FilterGlyph,
  FormatGlyph,
  HideGlyph,
  PivotGlyph,
  ColPivotGlyph,
  ValuesGlyph,
  ShowGlyph,
  SortDownGlyph,
  SortUpGlyph,
  TickGlyph,
  TrashGlyph,
} from "./glyphs";
import { canCalc, NewColumnSub } from "./NewColumnMenu";
import * as calcActions from "../../calcActions";
import { kindsOf } from "./ColumnCard";
import { typeIcon } from "./typeIcon";
import {
  aggChoices,
  aggLabel,
  aggTitle,
  aggTitleFor,
  columnAggChoices,
  columnsAggChoices,
  formulaNote,
  ViewAgg,
} from "./aggs";
import { canColor, colorable, colorSources, columnColors, colorWords, defaultColorSettings } from "../../colorScales";
import { directionOptions, NoneGlyph, swatchOptions } from "./ColorControls";
import { OWN_VALUES } from "./ColorByPicker";
import { ChevronDown } from "./icons";
import "./ui.css";

/**
 * "Color by value": the swatches, as radio items (picking one keeps the menu
 * open, as with the aggregations). `value` is the palette that's on, null
 * for none, or undefined when the columns differ. `defState` marks the type
 * default's choice.
 */
const MenuSwatches: React.FC<{
  value: string | null | undefined;
  defState?: string | null;
  apply: (palette: string | null) => void;
}> = ({ value, defState, apply }) => (
  <DropdownMenu.RadioGroup
    className="tui-swrow"
    aria-label="Color by value"
    value={value === undefined ? "" : String(value)}
    onValueChange={(v) => apply(v === "null" ? null : v)}
  >
    {swatchOptions(defState, "").map((o) => {
      const title = o.title + (o.def ? ", the type’s default" : "");
      return (
        <DropdownMenu.RadioItem
          key={String(o.v)}
          value={String(o.v)}
          className={"tui-swb" + (value === o.v ? " tui-on" : "") + (o.def ? " tui-def" : "")}
          style={{ background: o.bg }}
          title={title}
          aria-label={title}
          onSelect={(e) => e.preventDefault()}
        >
          {o.v === null ? <NoneGlyph /> : null}
        </DropdownMenu.RadioItem>
      );
    })}
  </DropdownMenu.RadioGroup>
);

export interface HeaderMenuProps {
  column: string;
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  /** Show a panel (see HeaderPanelContent) in place of the menu. */
  showPanel: (panel: HeaderPanel) => void;
}

const Item: React.FC<{
  icon?: React.ReactNode;
  checked?: boolean;
  aside?: string;
  danger?: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}> = ({ icon, checked, aside, danger, onSelect, children }) => (
  <DropdownMenu.Item className={"tui-mi" + (danger ? " tui-danger" : "")} onSelect={onSelect}>
    <span className="tui-mi-icon">{icon}</span>
    <span>{children}</span>
    {aside ? <span className="tui-mi-aside">{aside}</span> : null}
    {checked ? (
      <span className="tui-mi-check" aria-label="(current)">
        <TickGlyph />
      </span>
    ) : null}
  </DropdownMenu.Item>
);

/** The menu, as in the mock-up: a title, then sort, pivot, filter, format, hide, and the aggregation. */
export const HeaderMenu: React.FC<HeaderMenuProps> = (props) => {
  const { column, viewState } = props;
  const { sel: selected } = viewState.colSel;
  return selected.length > 1 && selected.includes(column) ? (
    <SelectionMenu {...props} />
  ) : (
    <ColumnMenu {...props} />
  );
};

const ColumnMenu: React.FC<HeaderMenuProps> = ({ column, viewState, stateRef }) => {
  const { viewParams, baseSchema: schema } = viewState;
  const sortKey = viewParams.sortKey;
  const sortIdx = sortKey.findIndex(([c]) => c === column);
  const sortAsc = sortIdx >= 0 ? sortKey[sortIdx][1] : null;
  const pivoted = viewParams.vpivots.includes(column);
  const inCols = viewParams.colPivot.includes(column);
  const inVals = viewParams.values.includes(column);
  const crosstab = viewParams.colPivot.length > 0 && viewParams.values.length > 0;
  const ct = schema.columnType(column);
  const name = schema.displayName(column);
  const agg = viewParams.getAggFn(schema, column);
  const colors = columnColors(viewParams, schema, column);
  const typeColors = defaultColorSettings(viewParams, ct.kind);
  const ownFormat = viewParams.columnFormats.has(column);
  // A date's format (as on the mock-up, dates have one too):
  const ownDate = viewParams.columnFormats.get(column);
  const format =
    editableFormat({ column }, viewParams, schema) ??
    (ct.kind === "date" || ct.kind === "timestamp"
      ? ownDate instanceof DateFormatOptions || ownDate instanceof TimeZoneFormatOptions
        ? ownDate
        : ct.kind === "date" || calcInfo(viewParams.calcColumns.find((c) => c.id === column)?.sql ?? "").grain
        ? new DateFormatOptions()
        : hasTimeZone(ct)
        ? new TimeZoneFormatOptions()
        : null
      : null);
  const isCalc = viewParams.calcColumns.some((c) => c.id === column);
  // Whether the chosen item opens something that takes the focus (so the
  // menu mustn't give it back to its button as it closes):
  const focusElsewhere = React.useRef(false);

  // Sorting by a column the view already sorts by changes its direction;
  // otherwise it replaces the sort (as clicking the header does).
  const sortBy = (asc: boolean, by: string = column) =>
    actions.setSortKey(
      sortKey.some(([c]) => c === by)
        ? sortKey.map(([c, a]) => [c, c === by ? asc : a] as [string, boolean])
        : [[by, asc]],
      stateRef
    );
  // Coloured by another column: sorting by the colours sorts by that column,
  // aggregated as the colours are (phase 6, proposal 2).
  const colorBy = colors?.by ?? null;
  const colorByAsc = colorBy === null ? null : sortKey.find(([c]) => c === colorBy)?.[1] ?? null;
  const colorByName = colorBy === null ? "" : schema.displayName(colorBy);

  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        className="tad-ui tui-menu tui-colmenu"
        align="end"
        sideOffset={4}
        collisionPadding={8}
        // (In the window even when its ▾ isn't: a column pivot's header can
        // be wider than the window.)
        sticky="always"
        aria-label={`${name} column`}
        onCloseAutoFocus={(e) => focusElsewhere.current && e.preventDefault()}
      >
        <DropdownMenu.Label className="tui-mtitle">
          <span className="tui-typeicon" aria-hidden="true">
            {typeIcon(ct.kind)}
          </span>
          <span className="tui-mtitle-name">{name}</span>
          <span className="tui-mtitle-type">{ct.sqlTypeName.toUpperCase()}</span>
        </DropdownMenu.Label>
        <Item icon={<SortUpGlyph />} checked={sortAsc === true} onSelect={() => sortBy(true)}>
          Sort ascending
        </Item>
        <Item icon={<SortDownGlyph />} checked={sortAsc === false} onSelect={() => sortBy(false)}>
          Sort descending
        </Item>
        {colorBy !== null ? (
          <>
            <Item icon={<SortDownGlyph />} checked={colorByAsc === false} onSelect={() => sortBy(false, colorBy)}>
              Sort by {colorByName} (the colors), high to low
            </Item>
            <Item icon={<SortUpGlyph />} checked={colorByAsc === true} onSelect={() => sortBy(true, colorBy)}>
              Sort by {colorByName} (the colors), low to high
            </Item>
          </>
        ) : null}
        {sortIdx >= 0 || colorByAsc !== null ? (
          <Item
            onSelect={() =>
              actions.setSortKey(
                sortKey.filter(([c]) => c !== column && c !== colorBy),
                stateRef
              )
            }
          >
            Clear sort
          </Item>
        ) : null}
        <DropdownMenu.Separator className="tui-sep" />
        <Item
          icon={<PivotGlyph />}
          onSelect={() => columnActions.setPivotRole([column], pivoted ? null : "rows", stateRef)}
        >
          {pivoted ? "Remove from pivot rows" : `Pivot rows by ${name}`}
        </Item>
        <Item
          icon={<ColPivotGlyph />}
          onSelect={() => columnActions.setPivotRole([column], inCols ? null : "cols", stateRef)}
        >
          {inCols ? "Remove from pivot columns" : `Pivot columns by ${name}`}
        </Item>
        {viewParams.colPivot.length > 0 && !inCols ? (
          <Item
            icon={<ValuesGlyph />}
            onSelect={() => columnActions.setPivotRole([column], inVals ? null : "vals", stateRef)}
          >
            {inVals ? "Remove from values" : "Add to values"}
          </Item>
        ) : null}
        <Item
          icon={<FilterGlyph />}
          onSelect={() => {
            focusElsewhere.current = true;
            requestColumnFilter(column);
          }}
        >
          {filteredColumns(viewParams.filterExp, schema).includes(column)
            ? "Edit filter…"
            : "Filter…"}
        </Item>
        <DropdownMenu.Separator className="tui-sep" />
        {canCalc(viewState) ? <NewColumnSub column={column} viewState={viewState} stateRef={stateRef} /> : null}
        {isCalc ? (
          <Item
            icon={<span className="tui-fxtag">ƒx</span>}
            onSelect={() => {
              focusElsewhere.current = true;
              calcActions.editFormula(column, stateRef);
            }}
          >
            Edit calculation…
          </Item>
        ) : null}
        {format ? (
          <Item
            icon={<FormatGlyph />}
            aside={ownFormat ? formatSummary(format) : "Default"}
            onSelect={() => columnActions.openColumnCard([column], stateRef)}
          >
            Format…
          </Item>
        ) : null}
        <Item
          icon={<HideGlyph />}
          onSelect={() =>
            // (Under a column pivot, a value's column isn't shown as itself.)
            crosstab && inVals
              ? columnActions.setPivotRole([column], null, stateRef)
              : columnActions.setShown([column], false, stateRef)
          }
        >
          Hide column
        </Item>
        {isCalc ? (
          <Item danger icon={<TrashGlyph />} onSelect={() => calcActions.deleteCalcColumn(column, stateRef)}>
            Delete column
          </Item>
        ) : null}
        <DropdownMenu.Separator className="tui-sep" />
        <DropdownMenu.Group className="tui-mgroup">
          <DropdownMenu.Label className="tui-mgroup-label">In pivot rows, show</DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            className="tui-seg tui-wrap"
            value={agg}
            onValueChange={(v) => actions.setAggFn(column, v as ViewAgg, stateRef)}
          >
            {columnAggChoices(viewParams, schema, column).map((fn) => (
              <DropdownMenu.RadioItem
                key={fn}
                value={fn}
                className="tui-segb"
                title={aggTitleFor(viewParams, schema, column, fn)}
                // Picking one keeps the menu open, as in the mock-up:
                onSelect={(e) => e.preventDefault()}
              >
                {aggLabel(fn)}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          {agg === "ofTotals" ? (
            <span className="tui-mgroup-note tui-fxnote">{formulaNote(viewParams, schema, column)}</span>
          ) : null}
        </DropdownMenu.Group>
        {canColor(schema, column) ? (
          <DropdownMenu.Group className="tui-mgroup">
            <DropdownMenu.Label className="tui-mgroup-label">
              {colorable(ct.kind) ? "Color by value" : "Color by a number column"}
            </DropdownMenu.Label>
            <MenuSwatches
              value={colors?.palette.id ?? null}
              defState={colorable(ct.kind) && typeColors.on ? typeColors.palette : null}
              apply={(v) => columnActions.setColorPalette([column], v, stateRef)}
            />
            {colors ? (
              <>
                <div className="tui-dirrow">
                  <span className="tui-mgroup-note">By</span>
                  <span className="tui-aggwrap tui-bywrap">
                    <select
                      className={"tui-aggsel tui-bysel" + (colors.by ? " tui-own" : "")}
                      value={colors.by ?? ""}
                      aria-label="Color by"
                      // (The keys are the select's, not the menu's.)
                      onKeyDown={(e) => e.stopPropagation()}
                      onChange={(e) => columnActions.setColorBy([column], e.target.value, stateRef)}
                    >
                      {/* (Only a number column can be colored by its own values.) */}
                      {colorable(ct.kind) ? <option value="">{OWN_VALUES}</option> : null}
                      {colorSources(schema, column)
                        .map((c) => (
                          <option key={c} value={c}>
                            {schema.displayName(c)}
                          </option>
                        ))}
                    </select>
                    <ChevronDown size={12} strokeWidth={1.7} />
                  </span>
                </div>
                <div className="tui-dirrow">
                  <span className="tui-mgroup-note">Low → high</span>
                  <DropdownMenu.RadioGroup
                    className="tui-seg"
                    aria-label="Low → high"
                    value={String(colors.reversed)}
                    onValueChange={(v) =>
                      columnActions.setColorField([column], "reversed", v === "true", "Flipped the colors", stateRef)
                    }
                  >
                    {directionOptions(colors.palette).map((o) => (
                      <DropdownMenu.RadioItem
                        key={String(o.v)}
                        value={String(o.v)}
                        className="tui-segb"
                        title={o.title}
                        aria-label={o.title}
                        onSelect={(e) => e.preventDefault()}
                      >
                        {o.label}
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.RadioGroup>
                </div>
                <span className="tui-mgroup-note">
                  {colors.by
                    ? `${colors.by}: ${colorWords(colors).charAt(0).toLowerCase()}${colorWords(colors).slice(1)}`
                    : colorWords(colors)}
                </span>
              </>
            ) : null}
          </DropdownMenu.Group>
        ) : null}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
};

/** The menu for a selection of columns, from the header of one of them. */
const SelectionMenu: React.FC<HeaderMenuProps> = ({ column, viewState, stateRef }) => {
  const { viewParams: vp, baseSchema: schema, colSel } = viewState;
  const cs = inListOrder(vp, schema.columns, colSel.sel as string[]);
  const names = cs.map((c) => schema.displayName(c));
  const allPiv = cs.every((c) => vp.vpivots.includes(c));
  const valueNums = cs.filter((c) => {
    const k = schema.columnType(c).kind;
    return k === "integer" || k === "real";
  });
  const allVals = cs.every((c) => vp.values.includes(c));
  const aggs = cs.map((c) => vp.getAggFn(schema, c));
  const common = aggs.every((a) => a === aggs[0]) ? aggs[0] : "";
  const choices = columnsAggChoices(vp, schema, cs);
  const isNum = (c: string) => ["integer", "real"].includes(schema.columnType(c).kind);
  const texts = cs.filter((c) => schema.columnType(c).kind === "string");
  const fmts = cs.map((c) => editableFormat({ column: c }, vp, schema));
  const fmt0 = fmts[0] ? formatSummary(fmts[0]) : "";
  const fmtAside = fmts.every((f) => f !== null && formatSummary(f) === fmt0) ? fmt0 : "Mixed";
  const textAggs = texts.length > 0 ? aggChoices(schema.columnType(texts[0])).map(aggLabel) : [];
  // Colours: the palette the columns share (null: none), or undefined if they
  // differ. (Columns that aren't numbers are colored by a number column's values.)
  const nums = cs.filter((c) => canColor(schema, c));
  const pals = nums.map((c) => columnColors(vp, schema, c)?.palette.id ?? null);
  const palC = pals.every((p) => p === pals[0]) ? pals[0] : undefined;
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        className="tad-ui tui-menu tui-colmenu tui-setmenu"
        align="end"
        sideOffset={4}
        collisionPadding={8}
        // (In the window even when its ▾ isn't: a column pivot's header can
        // be wider than the window.)
        sticky="always"
        aria-label={`The ${nCols(cs.length)} selected`}
      >
        <DropdownMenu.Label className="tui-mtitle">
          <span className="tui-mtitle-name">{nCols(cs.length)}</span>
          <span className="tui-mtitle-type">{kindsOf(schema, cs)}</span>
        </DropdownMenu.Label>
        <div className="tui-smnames">
          {names.slice(0, 5).join(", ") + (names.length > 5 ? ` and ${names.length - 5} more` : "")}
        </div>
        <Item icon={<SortUpGlyph />} onSelect={() => columnActions.sortBy(cs, "asc", stateRef)}>
          Sort ascending
        </Item>
        <Item icon={<SortDownGlyph />} onSelect={() => columnActions.sortBy(cs, "desc", stateRef)}>
          Sort descending
        </Item>
        <DropdownMenu.Separator className="tui-sep" />
        <Item icon={<PivotGlyph />} onSelect={() => columnActions.setPivotRows(cs, !allPiv, stateRef)}>
          {allPiv ? "Remove them from pivot rows" : "Pivot rows by these, in order"}
        </Item>
        {vp.colPivot.length > 0 && valueNums.length > 0 ? (
          <Item
            icon={<ValuesGlyph />}
            onSelect={() => columnActions.setValues(cs, !allVals, stateRef)}
          >
            {allVals ? "Remove them from values" : "Add the numbers to values"}
          </Item>
        ) : null}
        <DropdownMenu.Separator className="tui-sep" />
        <Item icon={<ShowGlyph />} onSelect={() => columnActions.showOnly(cs, stateRef)}>
          Show only these
        </Item>
        <Item icon={<HideGlyph />} onSelect={() => columnActions.setShown(cs, false, stateRef)}>
          Hide these {cs.length}
        </Item>
        <Item
          icon={<FormatGlyph />}
          aside={fmtAside}
          onSelect={() => columnActions.openColumnCard(cs, stateRef)}
        >
          Format…
        </Item>
        <DropdownMenu.Separator className="tui-sep" />
        <DropdownMenu.Group className="tui-mgroup">
          <DropdownMenu.Label className="tui-mgroup-label">In pivot rows, show</DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            className="tui-seg tui-wrap"
            value={common}
            onValueChange={(v) => columnActions.setAggs(cs, v as ViewAgg, stateRef)}
          >
            {choices.map((fn) => (
              <DropdownMenu.RadioItem
                key={fn}
                value={fn}
                className="tui-segb"
                title={aggTitle(fn)}
                onSelect={(e) => e.preventDefault()}
              >
                {aggLabel(fn)}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          {texts.length > 0 && cs.some(isNum) ? (
            <span className="tui-mgroup-note">
              Text columns take {textAggs.slice(0, -1).join(", ")} or {textAggs[textAggs.length - 1]}
            </span>
          ) : null}
        </DropdownMenu.Group>
        {nums.length > 0 ? (
          <DropdownMenu.Group className="tui-mgroup">
            <DropdownMenu.Label className="tui-mgroup-label">Color by value</DropdownMenu.Label>
            <MenuSwatches value={palC} apply={(v) => columnActions.setColorPalette(cs, v, stateRef)} />
            <span className="tui-mgroup-note">
              {(palC === undefined ? "Mixed. " : "") +
                (nums.length < cs.length ? `For ${nums.length} of the ${cs.length} columns. ` : "") +
                (cs.some((c) => !colorable(schema.columnType(c).kind))
                  ? "Text and dates take a number column’s colors (the sorted one, until you choose). "
                  : "") +
                "Each column keeps its own range."}
            </span>
          </DropdownMenu.Group>
        ) : null}
        <DropdownMenu.Separator className="tui-sep" />
        <Item
          onSelect={() =>
            columnActions.updateSelection((s) => ({ ...s, sel: [column], anchor: column }), stateRef)
          }
        >
          Select only {schema.displayName(column)}
        </Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
};

/** A header menu's panel ("format": the column's format editor). */
export const HeaderPanelContent: React.FC<{
  column: string;
  panel: HeaderPanel;
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  onClose: () => void;
}> = ({ column, panel, viewState, stateRef, onClose }) => {
  if (panel !== "format") {
    return null;
  }
  return (
    <FormatEditor
      target={{ column }}
      viewParams={viewState.viewParams}
      schema={viewState.baseSchema}
      stateRef={stateRef}
      samples={sampleValues(loadedRows(viewState), column)}
      onClose={onClose}
    />
  );
};
