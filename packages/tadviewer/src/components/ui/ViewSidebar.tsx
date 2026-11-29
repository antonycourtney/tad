/*
 * The new UI's view settings sidebar, as on the mock-up's Direct boards
 * (doc/direct-plan.md, phase 1): the shelves under "Pivot and sort"; then
 * Columns: the type defaults, a search, and a list with a row per column;
 * then Options. The list scrolls; the rest stays put.
 *
 * A row has a chevron, the column's type (also its selection box), its name
 * and tags for its own settings, and Show, Pivot and Sort boxes. A click on
 * the name selects the column and opens its settings card under the row;
 * ⌘-click adds a column, Shift-click a run (see columnSelection.ts). A box on
 * a selected row applies to the whole selection. The All row above the list
 * shows the selection, with a menu of ways to select, and a box that shows
 * or hides every column.
 *
 * The list is in the view's column order (columnOrder: rows stay put when
 * their columns are shown or hidden), or A to Z. Dragging a row moves its
 * column; any row can be dragged onto a shelf. The eye beside the search
 * lists only the shown columns, which are then next to each other, in the
 * grid's order, to be put in order. While the list has the focus,
 * ⌘A selects every listed column, Esc clears the selection, and H, R and S
 * hide or show, pivot or unpivot, and sort the selected columns.
 *
 * The sidebar's width is the user's (SidebarSash).
 */
import * as React from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { DndContext, DragEndEvent, DragOverlay } from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  SortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { StateRef } from "oneref";
import { ColumnKind, Schema } from "reltab";
import * as actions from "../../actions";
import * as columnActions from "../../columnActions";
import { nCols } from "../../columnActions";
import { inListOrder, pivotRole, PivotShelf, sortDirOf } from "../../columnEdits";
import * as sel from "../../columnSelection";
import { ColumnSelection } from "../../columnSelection";
import { AppState } from "../../AppState";
import { ViewParams } from "../../ViewParams";
import { colorable, columnColors, defaultColorSettings, gradientCss, paletteById } from "../../colorScales";
import { ownColumns, ViewState } from "../../ViewState";
import { aggLabel, aggShortLabel } from "./aggs";
import { ColumnCard, DEFAULT_KINDS, isNumKind } from "./ColumnCard";
import { byName, OrderToggle, SearchField, useColumnsAZ } from "./ColumnSearch";
import { canCalc, openCustom } from "./NewColumnMenu";
import * as calcActions from "../../calcActions";
import { formatSummary, kindName, Switch } from "./FormatEditor";
import {
  ChevGlyph,
  ChevronDownGlyph,
  CloseGlyph,
  DashGlyph,
  FormatGlyph,
  HideGlyph,
  ColPivotGlyph,
  PivotGlyph,
  PlusGlyph,
  ShowGlyph,
  SortUpGlyph,
  TickGlyph,
  ValuesGlyph,
} from "./glyphs";
import { ArrowDown, ArrowUp } from "./icons";
import { collisions, dragId, Grip, parseDragId, placed, Shelves, useDragSensors } from "./Shelves";
import { SidebarSash, useSidebarWidthStyle } from "./SidebarSash";
import { typeIcon } from "./typeIcon";
import { NumFormatOptions } from "../../NumFormatOptions";
import { TextFormatOptions } from "../../TextFormatOptions";
import "./ui.css";

export { aggChoices, aggLabel, aggTitle } from "./aggs";

export interface ViewSidebarProps {
  expanded: boolean;
  viewState: ViewState;
  stateRef: StateRef<AppState>;
}

const isDateKind = (k: ColumnKind) =>
  k === "date" || k === "time" || k === "datetime" || k === "timestamp";

export const ViewSidebar: React.FC<ViewSidebarProps> = ({ expanded, viewState, stateRef }) => {
  const { baseSchema: schema, viewParams, colSel } = viewState;
  const [search, setSearchText] = useState("");
  // Only the shown columns, to put them in order. A column hidden meanwhile
  // keeps its row (dimmed, as hidden rows are), so that its Show box doesn't
  // go from under the pointer, until the list is next filtered.
  const [shownOnly, setShownOnly] = useState(false);
  const [kept, setKept] = useState<string[]>([]);
  const setSearch = (text: string) => {
    setSearchText(text);
    setKept(viewParams.displayColumns);
  };
  const toggleShownOnly = () => {
    setKept(viewParams.displayColumns);
    setShownOnly(!shownOnly);
  };
  const [dragging, setDragging] = useState<string | null>(null);
  const sensors = useDragSensors();
  const widthStyle = useSidebarWidthStyle();
  const az = useColumnsAZ();
  const q = search.trim().toLowerCase();
  const order = viewParams.orderedColumns(schema.columns);
  const sorted = az ? byName(order, schema) : order;
  const nShown = schema.columns.filter((c) => viewParams.displayColumns.includes(c)).length;
  const inList = (c: string) =>
    (!shownOnly || viewParams.displayColumns.includes(c) || kept.includes(c)) &&
    (q === "" || schema.displayName(c).toLowerCase().includes(q));
  const listed = sorted.filter(inList);
  const sortKey = viewParams.sortKey;
  const selected = inListOrder(viewParams, schema.columns, colSel.sel as string[]);

  const setSel = (f: (s: ColumnSelection) => ColumnSelection) =>
    columnActions.updateSelection(f, stateRef);
  const pick = (c: string, m: sel.Modifiers) => setSel((s) => sel.pickColumn(s, c, m, listed));

  // Rows move within the list when it's in the view's order (not A to Z, and
  // not while searching; with only the shown columns, a row goes before the
  // next one listed). Any row can be dragged onto a shelf.
  const canReorder = q === "" && !az;
  const draggingCol = dragging !== null && parseDragId(dragging)[0] === "col";
  const listStrategy: SortingStrategy = (args) =>
    draggingCol && canReorder ? verticalListSortingStrategy(args) : null;

  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const { active, over } = e;
    if (!over) {
      return;
    }
    const [from, column] = parseDragId(active.id);
    const [to, target] = parseDragId(over.id);
    const shelf = to === "shelf" ? target : to;
    const pivotShelf: PivotShelf | null =
      shelf === "pivot" ? "vpivots" : shelf === "cp" ? "colPivot" : shelf === "values" ? "values" : null;
    if (pivotShelf !== null && pivotShelf !== "vpivots") {
      // The column pivot's shelves: a column moves to it from wherever it was.
      const ids = viewParams[pivotShelf];
      if (from === shelf && (to === "shelf" || target === column)) {
        return;
      }
      const next =
        from === shelf
          ? arrayMove(ids, ids.indexOf(column), ids.indexOf(target))
          : placed(ids, column, to === "shelf" ? null : target);
      columnActions.setShelf(pivotShelf, next, stateRef);
    } else if (shelf === "pivot" || shelf === "sort") {
      const ids = shelf === "pivot" ? viewParams.vpivots : sortKey.map(([c]) => c);
      let next: string[];
      if (from === shelf) {
        if (to === "shelf" || target === column) {
          return;
        }
        next = arrayMove(ids, ids.indexOf(column), ids.indexOf(target));
      } else {
        next = placed(ids, column, to === "shelf" ? null : target);
      }
      if (shelf === "pivot") {
        columnActions.setShelf("vpivots", next, stateRef);
      } else {
        actions.setSortKey(
          next.map((c) => sortKey.find(([k]) => k === c) ?? [c, true]),
          stateRef
        );
      }
    } else if (from === "col" && to === "col" && target !== column && canReorder) {
      const next = arrayMove(listed, listed.indexOf(column), listed.indexOf(target));
      const at = next.indexOf(column);
      columnActions.moveColumn(column, next[at + 1] ?? null, stateRef);
    }
  };

  return (
    <aside
      className={
        "sidebar tad-ui tui-sidebar " + (expanded ? "sidebar-expanded" : "sidebar-collapsed")
      }
      aria-label="View settings"
      style={widthStyle}
    >
      {expanded ? <SidebarSash /> : null}
      <div className="sidebar-content">
        <DndContext
          sensors={sensors}
          collisionDetection={collisions}
          onDragStart={(e) => setDragging(String(e.active.id))}
          onDragCancel={() => setDragging(null)}
          onDragEnd={onDragEnd}
        >
          <div className="tui-vs">
            <Shelves
              schema={schema}
              viewParams={viewParams}
              stateRef={stateRef}
              selected={colSel.sel}
              onPick={pick}
              spread={viewState.queryView?.spread ?? null}
            />

            <section className="tui-vs-cols" aria-label="Columns">
              <div className="tui-lbl">Columns</div>
              <DefaultsRow viewState={viewState} stateRef={stateRef} />
              <div className="tui-findrow">
                <SearchField
                  value={search}
                  onChange={setSearch}
                  placeholder={
                    shownOnly ? `Find among ${nShown} shown columns` : `Find among ${schema.columns.length} columns`
                  }
                  label="Find a column"
                />
                <button
                  type="button"
                  className="tui-orderbtn"
                  aria-pressed={shownOnly}
                  aria-label="Only shown columns"
                  title={
                    shownOnly
                      ? "Shown columns, in the grid’s order: drag them to rearrange. Click to list every column"
                      : "List only the shown columns (to rearrange them)"
                  }
                  onClick={toggleShownOnly}
                >
                  <ShowGlyph size={15} stroke={1.4} />
                </button>
                <OrderToggle />
                {canCalc(viewState) ? (
                  <button
                    type="button"
                    className="tui-orderbtn"
                    aria-label="New column"
                    title="New column, calculated from the others"
                    onClick={() => openCustom(null, stateRef)}
                  >
                    <PlusGlyph />
                  </button>
                ) : null}
              </div>
              <div className="tui-mhead" aria-hidden="true">
                <span className="tui-mhead-name">Column</span>
                <span className="tui-tgc">Show</span>
                <span className="tui-tgc">Pivot</span>
                <span className="tui-tgc">Sort</span>
              </div>
              <AllRow
                schema={schema}
                own={ownColumns(viewState)}
                viewParams={viewParams}
                stateRef={stateRef}
                colSel={colSel}
                listed={listed}
                search={search.trim()}
                shownOnly={shownOnly}
              />
              <ColumnList
                viewState={viewState}
                stateRef={stateRef}
                listed={listed}
                order={order}
                selected={selected}
                strategy={listStrategy}
                canReorder={canReorder}
                onPick={pick}
                empty={q === "" && shownOnly ? "No columns are shown" : "No columns match"}
                setTitle={setCardTitle(selected.length, listed.length, search.trim(), shownOnly)}
              />
            </section>

            <section className="tui-vs-opts" aria-label="Options">
              <div className="tui-lbl">Options</div>
              <Switch
                label="Column histograms"
                on={viewParams.showColumnHistograms}
                onChange={(on) => actions.setShowColumnHistograms(stateRef, on)}
              />
              <Switch
                label="Totals as top row"
                on={viewParams.showRoot}
                onChange={(on) => actions.setShowRoot(on, stateRef)}
              />
            </section>
          </div>
          {createPortal(
            <DragOverlay dropAnimation={null}>
              {dragging ? (
                <div className="tad-ui tui-shelfchip tui-dragchip">
                  <span className="tui-shelfchip-name">
                    <span className="tui-grip">
                      <Grip />
                    </span>
                    <span className="tui-shelfchip-label">
                      {schema.displayName(parseDragId(dragging)[1])}
                    </span>
                  </span>
                </div>
              ) : null}
            </DragOverlay>,
            document.body
          )}
        </DndContext>
      </div>
    </aside>
  );
};

// --- The type defaults: a chip each, which opens its card under the row ---

/** The swatch for "not colored" (a white swatch, struck through). */
const OFF_SWATCH = "linear-gradient(135deg, #ffffff 42%, #a8a29e 42%, #a8a29e 58%, #ffffff 58%)";

/** A row's tag for its own colours (on, with its palette, or off), if it has any. */
const ownColorTag = (vp: ViewParams, schema: Schema, c: string): React.ReactNode => {
  if (!(c in vp.columnColors) || !colorable(schema.columnType(c).kind)) {
    return null;
  }
  const spec = columnColors(vp, schema, c);
  return (
    <span
      key="colors"
      className="tui-tag tui-tag-sw"
      title={spec ? `Colored: ${spec.palette.name}, its own` : "Not colored, its own setting"}
    >
      <span
        className="tui-tsw"
        style={{ background: spec ? gradientCss(spec.palette, spec.reversed) : OFF_SWATCH }}
      />
    </span>
  );
};

/** The select menu's "Colored": the columns coloured by value. */
const coloredItem = (vp: ViewParams, schema: Schema, listed: string[]): SelectItem => {
  const columns = listed.filter((c) => columnColors(vp, schema, c) !== null);
  const first = columns.length > 0 ? columnColors(vp, schema, columns[0]) : null;
  return {
    label: "Colored",
    columns,
    tag: first ? (
      <span className="tui-tag tui-tag-sw">
        <span className="tui-tsw" style={{ background: gradientCss(first.palette, first.reversed) }} />
      </span>
    ) : undefined,
  };
};

const DefaultsRow: React.FC<{ viewState: ViewState; stateRef: StateRef<AppState> }> = ({
  viewState,
  stateRef,
}) => {
  const { baseSchema: schema, viewParams: vp, colSel } = viewState;
  const rowRef = useRef<HTMLDivElement>(null);
  const [beak, setBeak] = useState<number | undefined>(undefined);
  const open = colSel.cardDef;
  // Point the card's beak at its chip.
  useLayoutEffect(() => {
    const row = rowRef.current;
    const chip = row?.querySelector<HTMLElement>(".tui-defchip.tui-picked");
    if (row && chip) {
      const r = row.getBoundingClientRect();
      const c = chip.getBoundingClientRect();
      setBeak(Math.round(c.left - r.left + c.width / 2 - 6));
    }
  }, [open]);
  return (
    <>
      <div
        className="tui-defrow"
        ref={rowRef}
        onKeyDown={(e) => {
          // Esc on a chip closes its card (as it does in the card).
          if (e.key === "Escape" && open !== null) {
            e.preventDefault();
            columnActions.clearSelection(stateRef);
          }
        }}
      >
        <span className="tui-deflbl" title="What each type of column starts with. A column’s own settings win">
          Defaults
        </span>
        {DEFAULT_KINDS.map((k) => {
          const on = open === k;
          const n = schema.columns.filter((c) => schema.columnType(c).kind === k).length;
          const kl = kindName(k).toLowerCase();
          const ct = schema.dialect.coreColumnTypes[k as "integer" | "real" | "string"];
          const f = vp.defaultFormats.get(k);
          const hd = colorable(k) ? defaultColorSettings(vp, k) : null;
          const hp = hd?.on ? paletteById(hd.palette) : undefined;
          const parts = [
            aggLabel(vp.getDefaultAggFn(ct)),
            f instanceof NumFormatOptions || f instanceof TextFormatOptions ? formatSummary(f) : "",
            hp ? "colored " + hp.name : "",
          ].filter(Boolean);
          return (
            <button
              key={k}
              type="button"
              className={"tui-defchip" + (on ? " tui-picked" : "")}
              aria-pressed={on}
              aria-expanded={on}
              data-kind={k}
              title={
                `What every ${kl} column starts with: ${parts.join(", ")}. ` +
                (n > 0 ? `${nCols(n, kl + " column")} here` : "None here yet") +
                (on ? ". Click to close" : "")
              }
              onClick={() => columnActions.updateSelection((s) => sel.toggleDefaultCard(s, k), stateRef)}
            >
              <span className="tui-ticon">{typeIcon(k)}</span>
              {kindName(k)}
              <span className="tui-dn">{n}</span>
              {hp ? (
                <span
                  className="tui-tsw tui-tsw-chip"
                  style={{ background: gradientCss(hp, hd!.reversed) }}
                  aria-hidden="true"
                />
              ) : null}
            </button>
          );
        })}
      </div>
      {open !== null ? (
        <ColumnCard target={{ kind: open }} viewState={viewState} stateRef={stateRef} beak={beak} />
      ) : null}
    </>
  );
};

// --- The All row: what's selected, ways to select, and show or hide them all ---

interface SelectItem {
  label: string;
  columns: string[];
  tag?: React.ReactNode;
}

/** The selection's own card's name: "3 selected", or "All 10" (matching a search, or shown) when it's every listed column. */
const setCardTitle = (nSel: number, nListed: number, search: string, shownOnly: boolean): string =>
  nSel === nListed && nSel > 1
    ? `All ${nListed}` + (search !== "" ? ` matching “${search}”` : shownOnly ? " shown" : "")
    : `${nSel} selected`;

const AllRow: React.FC<{
  schema: Schema;
  /** The columns that "all" means: not the record count column (#9). */
  own: string[];
  viewParams: ViewParams;
  stateRef: StateRef<AppState>;
  colSel: ColumnSelection;
  listed: string[];
  search: string;
  /** The list has only the shown columns. */
  shownOnly: boolean;
}> = ({ schema, own, viewParams: vp, stateRef, colSel, listed, search, shownOnly }) => {
  const nSel = colSel.sel.length;
  const allSel = listed.length > 0 && listed.every((c) => colSel.sel.includes(c));
  const nHidden = listed.filter((c) => own.includes(c) && !vp.displayColumns.includes(c)).length;
  const nShown = vp.displayColumns.length;
  const allShown = own.every((c) => vp.displayColumns.includes(c));
  const setSel = (cs: string[]) => columnActions.updateSelection((s) => sel.selectColumns(s, cs), stateRef);
  const kindOf = (c: string) => schema.columnType(c).kind as ColumnKind;
  const groups: [string, SelectItem[]][] = [
    [
      "By type",
      [
        { label: "Numbers", columns: listed.filter((c) => isNumKind(kindOf(c))) },
        { label: "Text", columns: listed.filter((c) => kindOf(c) === "string") },
        { label: "Dates", columns: listed.filter((c) => isDateKind(kindOf(c))) },
      ],
    ],
    [
      "By setting",
      [
        {
          label: "Shown",
          columns: listed.filter((c) => vp.displayColumns.includes(c)),
          tag: (
            <span className="tui-tag">
              <ShowGlyph size={11} stroke={1.6} />
            </span>
          ),
        },
        {
          label: "Hidden",
          columns: listed.filter((c) => !vp.displayColumns.includes(c)),
          tag: (
            <span className="tui-tag">
              <HideGlyph size={11} stroke={1.6} />
            </span>
          ),
        },
        {
          label: "In the pivot",
          columns: listed.filter((c) => vp.vpivots.includes(c)),
          tag: (
            <span className="tui-tag">
              <PivotGlyph size={11} stroke={1.6} />
            </span>
          ),
        },
        {
          label: "Sorted",
          columns: listed.filter((c) => sortDirOf(vp, c) !== null),
          tag: (
            <span className="tui-tag">
              <SortUpGlyph size={11} stroke={1.6} />
            </span>
          ),
        },
        {
          label: "With their own aggregation",
          columns: listed.filter((c) => c in vp.aggMap),
          tag: <span className="tui-tag">{mostAgg(vp, listed)}</span>,
        },
        {
          label: "With their own format",
          columns: listed.filter((c) => vp.columnFormats.has(c)),
          tag: (
            <span className="tui-tag">
              <FormatGlyph size={11} stroke={1.6} />
            </span>
          ),
        },
        coloredItem(vp, schema, listed),
      ],
    ],
  ];
  const item = (key: string, label: string, cs: string[] | null, tag?: React.ReactNode) => (
    <DropdownMenu.Item key={key} className="tui-mi" onSelect={() => setSel(cs ?? [])}>
      <span className="tui-mtagw">{tag}</span>
      <span>{label}</span>
      {cs !== null ? <span className="tui-mi-aside">{cs.length}</span> : null}
    </DropdownMenu.Item>
  );
  // The chevron: the settings for the selection, or (with none) for every
  // listed column, in a card under this row (the selection's own place).
  const setCard = sel.setCardOpen(colSel);
  const chevLabel = setCard
    ? "Close the settings"
    : "Settings for " +
      (nSel > 0
        ? `the ${nSel} selected`
        : `all ${listed.length}` + (search !== "" ? " matching" : shownOnly ? " shown" : ""));
  return (
    <div className="tui-mrow tui-allrow">
      <span className="tui-grip" />
      <button
        type="button"
        className={"tui-chev" + (setCard ? " tui-open" : "")}
        aria-expanded={setCard}
        aria-label={chevLabel}
        title={chevLabel}
        disabled={listed.length === 0}
        onClick={() => columnActions.updateSelection((s) => sel.toggleSetCard(s, listed), stateRef)}
      >
        <ChevGlyph />
      </button>
      <span className="tui-ticon">
        <button
          type="button"
          className="tui-tg"
          aria-pressed={allSel ? true : nSel > 0 ? "mixed" : false}
          aria-label={allSel ? "Select none" : `Select all ${listed.length}`}
          title={allSel ? "Select none" : `Select all ${listed.length}`}
          onClick={() => setSel(allSel ? [] : listed)}
        >
          {allSel ? <TickGlyph size={11} stroke={2.4} /> : nSel > 0 ? <DashGlyph /> : null}
        </button>
      </span>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="tui-sellbl" title="Select: all, none, or by type or setting">
            {nSel > 0
              ? `${nSel} selected`
              : search !== ""
              ? `All ${listed.length} matching`
              : shownOnly
              ? `All ${listed.length} shown`
              : `All ${listed.length}`}
            <ChevronDownGlyph size={11} stroke={1.8} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className="tad-ui tui-menu tui-selmenu"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            aria-label="Select columns"
          >
            {item("all", search !== "" ? `All matching “${search}”` : "All", listed)}
            {item("none", "None", null)}
            {nSel > 0
              ? item(
                  "invert",
                  "Invert",
                  listed.filter((c) => !colSel.sel.includes(c))
                )
              : null}
            {groups.map(([title, items]) => {
              const its = items.filter((it) => it.columns.length > 0);
              return its.length === 0 ? null : (
                <React.Fragment key={title}>
                  <DropdownMenu.Separator className="tui-sep" />
                  <DropdownMenu.Label className="tui-mhd">{title}</DropdownMenu.Label>
                  {its.map((it) => item(it.label, it.label, it.columns, it.tag))}
                </React.Fragment>
              );
            })}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <span className="tui-dim tui-allnote">{nSel === 0 && nHidden > 0 ? `· ${nHidden} hidden` : ""}</span>
      {nSel > 0 ? (
        <button
          type="button"
          className="tui-selact"
          aria-label="Clear the selection"
          title="Clear the selection (Esc)"
          onClick={() => columnActions.clearSelection(stateRef)}
        >
          <CloseGlyph />
        </button>
      ) : null}
      <span className="tui-tgc">
        <button
          type="button"
          className="tui-tg"
          aria-label="Show all columns"
          aria-pressed={allShown ? true : nShown > 0 ? "mixed" : false}
          title={allShown ? "Hide every column" : "Show every column"}
          onClick={() => columnActions.toggleAllShown(stateRef)}
        >
          {allShown ? <TickGlyph size={11} stroke={2.4} /> : nShown > 0 ? <DashGlyph /> : null}
        </button>
      </span>
      <span className="tui-tgc" />
      <span className="tui-tgc" />
    </div>
  );
};

/** The most common of the listed columns' own aggregations. */
const mostAgg = (vp: ViewParams, listed: string[]): string => {
  const n = new Map<string, number>();
  let best: string | null = null;
  for (const c of listed) {
    const a = vp.aggMap[c];
    if (a !== undefined) {
      n.set(a, (n.get(a) ?? 0) + 1);
      if (best === null || n.get(a)! > n.get(best)!) {
        best = a;
      }
    }
  }
  return best === null ? "" : aggLabel(best as any);
};

// --- The list ---

const ColumnList: React.FC<{
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  listed: string[];
  /** Every column, in the view's order (what the selection's changes go by). */
  order: string[];
  selected: string[];
  strategy: SortingStrategy;
  canReorder: boolean;
  onPick: (c: string, m: sel.Modifiers) => void;
  /** What an empty list says. */
  empty: string;
  /** The selection's own card's name (see setCardTitle). */
  setTitle: string;
}> = ({ viewState, stateRef, listed, order, selected, strategy, canReorder, onPick, empty, setTitle }) => {
  const { viewParams: vp, baseSchema: schema, colSel } = viewState;
  const cardAt = sel.cardColumn(colSel);
  // The selection's own card is at the top, under the summary row:
  const setCard = sel.setCardOpen(colSel);
  const cardShown = setCard || (cardAt !== null && listed.includes(cardAt));
  const oftype = colSel.cardDef;

  const onKeyDown = (e: React.KeyboardEvent) => {
    const k = e.key;
    const cmd = e.metaKey || e.ctrlKey;
    if (cmd && (k === "a" || k === "A")) {
      e.preventDefault();
      columnActions.updateSelection((s) => sel.selectColumns(s, listed), stateRef);
      return;
    }
    if (k === "Escape") {
      e.preventDefault();
      columnActions.clearSelection(stateRef);
      return;
    }
    // Keys typed in the card are the card's (a select takes letters, say).
    if (cmd || e.altKey || selected.length === 0 || (e.target as Element).closest(".tui-dcard")) {
      return;
    }
    const SC = selected;
    if (k === "h" || k === "H") {
      e.preventDefault();
      columnActions.setShown(SC, SC.every((c) => !vp.displayColumns.includes(c)), stateRef);
    } else if (k === "r" || k === "R") {
      e.preventDefault();
      columnActions.setPivotRole(SC, SC.every((c) => vp.vpivots.includes(c)) ? null : "rows", stateRef);
    } else if (k === "s" || k === "S") {
      e.preventDefault();
      const dirs = SC.map((c) => sortDirOf(vp, c));
      columnActions.setSortDir(
        SC,
        dirs.every((d) => d === "asc") ? "desc" : dirs.every((d) => d === "desc") ? null : "asc",
        stateRef
      );
    }
  };

  const rows = listed.map((c) => (
    <ColumnRow
      key={c}
      column={c}
      viewState={viewState}
      stateRef={stateRef}
      order={order}
      picked={colSel.sel.includes(c)}
      carded={cardAt === c}
      oftype={oftype !== null && schema.columnType(c).kind === oftype}
      reorderable={canReorder}
      onPick={onPick}
    />
  ));
  const cut = setCard ? 0 : cardShown ? listed.indexOf(cardAt!) + 1 : rows.length;
  return (
    <div
      className={"tui-vs-scroll tui-rlist" + (colSel.sel.length > 0 ? " tui-anysel" : "")}
      tabIndex={0}
      role="list"
      aria-label="Columns"
      onKeyDown={onKeyDown}
    >
      <SortableContext items={listed.map((c) => dragId("col", c))} strategy={strategy}>
        {rows.slice(0, cut)}
        {cardShown ? (
          <div role="listitem" className="tui-cardwrap">
            <ColumnCard
              target={setCard ? { columns: selected, title: setTitle } : { columns: selected }}
              viewState={viewState}
              stateRef={stateRef}
            />
          </div>
        ) : null}
        {rows.slice(cut)}
      </SortableContext>
      {listed.length === 0 ? (
        <div className="tui-hint" style={{ padding: "8px 4px" }}>
          {empty}
        </div>
      ) : null}
    </div>
  );
};

const ColumnRow: React.FC<{
  column: string;
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  order: string[];
  picked: boolean;
  carded: boolean;
  oftype: boolean;
  reorderable: boolean;
  onPick: (c: string, m: sel.Modifiers) => void;
}> = ({ column: c, viewState, stateRef, order, picked, carded, oftype, reorderable, onPick }) => {
  const { viewParams: vp, baseSchema: schema, colSel } = viewState;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dragId("col", c),
  });
  const name = schema.displayName(c);
  const ct = schema.columnType(c);
  const calc = vp.calcColumns.find((x) => x.id === c);
  const broken = viewState.calcErrors[c];
  const T = sel.targets(colSel, c, order);
  const many = T.length > 1;
  const grp = many ? `the ${T.length} selected` : name;
  const hid = !vp.displayColumns.includes(c);
  const role = pivotRole(vp, c);
  const roleList = role === "rows" ? vp.vpivots : role === "cols" ? vp.colPivot : role === "vals" ? vp.values : [];
  const pi = roleList.indexOf(c);
  const inPivot = role === "rows" || role === "cols";
  const manyPivots = roleList.length > 1;
  const d = sortDirOf(vp, c);
  const sk = vp.sortKey.findIndex(([x]) => x === c);
  const tags: React.ReactNode[] = [];
  if (c in vp.aggMap) {
    tags.push(
      <span key="agg" className="tui-tag" title={`Aggregate: ${aggLabel(vp.aggMap[c])}, its own`}>
        {aggShortLabel(vp.aggMap[c])}
      </span>
    );
  }
  const own = vp.columnFormats.get(c);
  if (own instanceof NumFormatOptions || own instanceof TextFormatOptions) {
    tags.push(
      <span key="fmt" className="tui-tag" title={`Format: ${formatSummary(own)}, its own`}>
        <FormatGlyph size={11} stroke={1.6} />
      </span>
    );
  }
  const colorTag = ownColorTag(vp, schema, c);
  if (colorTag) {
    tags.push(colorTag);
    const by = columnColors(vp, schema, c)?.by;
    if (by) {
      const byHidden = !vp.displayColumns.includes(by) && !vp.values.includes(by);
      tags.push(
        <span
          key="by"
          className="tui-tag tui-tag-by"
          title={`Colored by ${by}’s values` + (byHidden ? " (hidden as a column)" : "")}
        >
          by {by}
        </span>
      );
    }
  }
  const nameTitle = carded
    ? "Click to close its settings"
    : "Click for its settings. ⌘-click adds it to the selection, Shift-click a run";
  return (
    <div
      ref={setNodeRef}
      role="listitem"
      className={
        "tui-mrow" +
        (picked ? " tui-picked" : "") +
        (oftype ? " tui-oftype" : "") +
        (isDragging ? " tui-dragging" : "")
      }
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-column={c}
    >
      <span
        className="tui-grip"
        {...attributes}
        {...listeners}
        aria-label={
          reorderable ? `Move ${name} (drag, or Space and the arrow keys)` : `Drag ${name} onto a shelf`
        }
        aria-roledescription="sortable"
        title={reorderable ? "Drag to reorder, or onto a shelf" : "Drag onto a shelf"}
      >
        <Grip />
      </span>
      <button
        type="button"
        className={"tui-chev" + (carded ? " tui-open" : "")}
        aria-expanded={carded}
        aria-label={carded ? `Close the settings for ${name}` : `Settings for ${grp}`}
        title={carded ? `Close the settings for ${name}` : `Settings for ${grp}`}
        onClick={() => columnActions.updateSelection((s) => sel.toggleCard(s, c), stateRef)}
      >
        <ChevGlyph />
      </button>
      <button
        type="button"
        className={"tui-selb" + (picked ? " tui-on" : "")}
        aria-label={`Select ${name}`}
        aria-pressed={picked}
        title={`${kindName(ct.kind)}. Click to add it to the selection`}
        onClick={() => onPick(c, { metaKey: true })}
      >
        <span className="tui-ticon">{typeIcon(ct.kind)}</span>
        <span className="tui-selbox">
          <TickGlyph size={9} stroke={2.4} />
        </span>
      </button>
      <span
        className={"tui-mname" + (hid && !inPivot ? " tui-off" : "")}
        title={nameTitle}
        onClick={(e) => onPick(c, e)}
      >
        {name}
      </span>
      {calc !== undefined ? (
        <button
          type="button"
          className={"tui-fxb" + (broken !== undefined ? " tui-bad" : "")}
          aria-label={`Edit the calculation for ${name}`}
          title={broken !== undefined ? `Can’t be calculated: ${broken}` : `= ${calc.sql} (click to edit)`}
          onClick={() => calcActions.editFormula(c, stateRef)}
        >
          ƒx
        </button>
      ) : null}
      <span className="tui-tags" title={nameTitle} onClick={(e) => onPick(c, e)}>
        {tags}
      </span>
      <span className="tui-tgc">
        <button
          type="button"
          className="tui-tg"
          aria-label={`Show ${name}`}
          aria-pressed={!hid}
          title={
            hid && inPivot && vp.pivotHidden.includes(c)
              ? "In the pivot, so not shown as a column. Click to show it as a column too"
              : (hid ? "Hidden. Click to show " : "Shown. Click to hide ") + grp
          }
          onClick={() => columnActions.setShown(T, hid, stateRef)}
        >
          {hid ? null : <TickGlyph size={11} stroke={2.4} />}
        </button>
      </span>
      <span className="tui-tgc">
        <button
          type="button"
          className="tui-tg tui-wide tui-pv"
          aria-label={`Pivot by ${name}`}
          aria-pressed={role !== null}
          title={
            role === "rows"
              ? `Rows${manyPivots ? `, level ${pi + 1}` : ""}. Click to make ${many ? "them" : "it"} the pivot’s columns`
              : role === "cols"
              ? `Columns${manyPivots ? `, level ${pi + 1}` : ""}. Click to take ${many ? "them" : "it"} out of the pivot`
              : role === "vals"
              ? "A value under the pivot’s columns. Click to group the rows by it instead"
              : `Not in the pivot. Click to group the rows by ${grp}`
          }
          onClick={() => columnActions.cyclePivotRole(c, T, stateRef)}
        >
          {role === "rows" ? <PivotGlyph size={10} stroke={1.8} /> : null}
          {role === "cols" ? <ColPivotGlyph size={10} stroke={1.8} /> : null}
          {role === "vals" ? <ValuesGlyph size={10} stroke={1.8} /> : null}
          {inPivot && (manyPivots || pi > 0) ? pi + 1 : null}
        </button>
      </span>
      <span className="tui-tgc">
        <button
          type="button"
          className="tui-tg tui-wide"
          aria-label={`Sort by ${name}`}
          aria-pressed={d !== null}
          title={
            d
              ? `Sorted ${d === "asc" ? "ascending" : "descending"}` +
                (vp.sortKey.length > 1 ? `, key ${sk + 1} of ${vp.sortKey.length}` : "") +
                `. Click for ${d === "asc" ? "descending" : "no sort"}`
              : `Not sorted. Click to sort by ${grp}, ascending`
          }
          onClick={() =>
            many
              ? columnActions.setSortDir(T, d === null ? "asc" : d === "asc" ? "desc" : null, stateRef)
              : columnActions.cycleSort(c, stateRef)
          }
        >
          {d !== null && vp.sortKey.length > 1 ? sk + 1 : null}
          {d === "asc" ? (
            <ArrowUp size={9} strokeWidth={2.6} />
          ) : d === "desc" ? (
            <ArrowDown size={9} strokeWidth={2.6} />
          ) : null}
        </button>
      </span>
    </div>
  );
};
