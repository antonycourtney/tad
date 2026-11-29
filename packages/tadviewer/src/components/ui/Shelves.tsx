/*
 * The sidebar's shelves, as on the mock-up's Direct boards: under "Pivot and
 * sort", a Rows row (the columns the rows are pivoted by) and a Sort row, each
 * a line of chips. Drag a chip to reorder it, or drag a column from the list
 * onto a shelf to add it there. A click on a chip selects its column (as in
 * the list: ⌘-click adds it, Shift-click a run); × removes it, and a sort
 * chip's asc/desc button flips its direction.
 *
 * With a column pivot (phase 4), a Columns row (a column for each of their
 * values) and, once it has columns, a Values row (what's spread across
 * them, each with how it's combined); a note under them says when there
 * are too many keys to spread, with a way out.
 *
 * Under the shelves, once the rows are pivoted: what labels the leaf rows.
 *
 * The drag and drop itself (one DndContext for the shelves and the column
 * list) is ViewSidebar's; the helpers it uses are here.
 */
import * as React from "react";
import {
  closestCenter,
  CollisionDetection,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  UniqueIdentifier,
  useDndContext,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { StateRef } from "oneref";
import { Schema } from "reltab";
import * as actions from "../../actions";
import * as columnActions from "../../columnActions";
import { AppState } from "../../AppState";
import { ViewParams } from "../../ViewParams";
import * as aggtree from "aggtree";
import * as calcActions from "../../calcActions";
import { CP_CAP, CP_MAX, Spread } from "../../colPivots";
import { aggLabel, aggShortLabel, aggTitleFor, columnAggChoices, formulaNote, SHOW_AS, showAsLabel, ViewAgg } from "./aggs";
import type { ShowAs } from "aggtree";
import { ColumnSelect } from "./ColumnSelect";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ColPivotGlyph, PivotGlyph, SortRowsGlyph, TickGlyph, ValuesGlyph } from "./glyphs";
import { ArrowDown, ArrowUp, ChevronDown, X } from "./icons";
import { getNumberLocale } from "../../numberLocale";

/** Sensors for dragging by mouse (after a few pixels, so clicks work) or keyboard. */
export const useDragSensors = () =>
  useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

/** The new order of `ids` after a drag, or null if it didn't change. */
export const reordered = (ids: string[], e: DragEndEvent): string[] | null => {
  const { active, over } = e;
  if (!over || active.id === over.id) {
    return null;
  }
  const from = ids.indexOf(String(active.id));
  const to = ids.indexOf(String(over.id));
  return from < 0 || to < 0 ? null : arrayMove(ids, from, to);
};

export type ShelfName = "pivot" | "cp" | "values" | "sort";

/*
 * Drag ids: "col:<column>" for the column list's rows, "pivot:<column>",
 * "cp:<column>", "values:<column>" and "sort:<column>" for the chips, and
 * "shelf:pivot" (and so on) for the shelves themselves.
 */
export const dragId = (kind: string, column: string) => `${kind}:${column}`;

export const parseDragId = (id: UniqueIdentifier): [string, string] => {
  const s = String(id);
  const i = s.indexOf(":");
  return [s.slice(0, i), s.slice(i + 1)];
};

const kindOf = (id: UniqueIdentifier) => parseDragId(id)[0];

/**
 * Where a drag would drop: a chip (the one it's on, or for a chip of the
 * shelf, the nearest) or the end of a shelf when the pointer is over a
 * shelf, otherwise the nearest item of the kind being dragged. (By
 * keyboard, items only move within their own list.)
 */
export const collisions: CollisionDetection = (args) => {
  const kind = kindOf(args.active.id);
  const shelfHits = pointerWithin({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => kindOf(c.id) === "shelf"),
  });
  if (shelfHits.length > 0) {
    const shelf = parseDragId(shelfHits[0].id)[1];
    const chips = args.droppableContainers.filter((c) => kindOf(c.id) === shelf);
    if (kind === shelf) {
      // (A chip moving along its own shelf: to the nearest place.)
      return chips.length > 0 ? closestCenter({ ...args, droppableContainers: chips }) : shelfHits;
    }
    // From elsewhere, as in the mock-up: before the chip it's dropped on,
    // or at the end of the shelf.
    const onChip = pointerWithin({ ...args, droppableContainers: chips });
    return onChip.length > 0 ? onChip : shelfHits;
  }
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => kindOf(c.id) === kind),
  });
};

/** `list` with `item` moved (or added) to just before `before`, or to the end. */
export const placed = (list: string[], item: string, before: string | null): string[] => {
  if (before === item) {
    return list;
  }
  const rest = list.filter((x) => x !== item);
  const at = before === null ? -1 : rest.indexOf(before);
  return at < 0 ? [...rest, item] : [...rest.slice(0, at), item, ...rest.slice(at)];
};

/** The six dots of a drag handle, as in the mock-up. */
export const Grip: React.FC = () => (
  <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">
    <circle cx="3" cy="3" r="1.1" />
    <circle cx="7" cy="3" r="1.1" />
    <circle cx="3" cy="7" r="1.1" />
    <circle cx="7" cy="7" r="1.1" />
    <circle cx="3" cy="11" r="1.1" />
    <circle cx="7" cy="11" r="1.1" />
  </svg>
);

/** Whether something from elsewhere (not this shelf's own chips) is being dragged over it. */
const useDropping = (shelf: ShelfName, target?: string): boolean => {
  const { active, over } = useDndContext();
  if (!active || !over || kindOf(active.id) === shelf) {
    return false;
  }
  const overId = String(over.id);
  return target !== undefined
    ? overId === dragId(shelf, target)
    : overId === dragId("shelf", shelf) || kindOf(overId) === shelf;
};

const ShelfChip: React.FC<{
  shelf: ShelfName;
  column: string;
  label: string;
  /** Whether its column is selected. */
  picked: boolean;
  onPick: (e: React.MouseEvent) => void;
  /** Where × takes it out of: "the rows", "sort". */
  from: string;
  extra?: React.ReactNode;
  onRemove: () => void;
}> = ({ shelf, column, label, picked, onPick, from, extra, onRemove }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dragId(shelf, column),
  });
  const dropBefore = useDropping(shelf, column);
  return (
    <div
      ref={setNodeRef}
      className={
        "tui-shelfchip" +
        (picked ? " tui-picked" : "") +
        (isDragging ? " tui-dragging" : "") +
        (dropBefore ? " tui-drop" : "")
      }
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-column={column}
    >
      <span
        className="tui-shelfchip-name"
        {...attributes}
        {...listeners}
        aria-label={`${label} (drag to reorder)`}
        aria-roledescription="sortable"
        title={`Select ${label}. Drag to reorder`}
        onClick={onPick}
      >
        <span className="tui-grip">
          <Grip />
        </span>
        <span className="tui-shelfchip-label">{label}</span>
      </span>
      {extra}
      <button
        type="button"
        className="tui-chipx"
        aria-label={`Remove ${label} from ${from}`}
        onClick={onRemove}
      >
        <X size={12} strokeWidth={1.8} />
      </button>
    </div>
  );
};

const Shelf: React.FC<{
  shelf: ShelfName;
  title: string;
  icon: React.ReactNode;
  tip: string;
  columns: string[];
  separator: string;
  chip: (column: string) => React.ReactNode;
}> = ({ shelf, title, icon, tip, columns, separator, chip }) => {
  const { setNodeRef } = useDroppable({ id: dragId("shelf", shelf) });
  const dropping = useDropping(shelf);
  return (
    <div className="tui-shrow">
      <span className="tui-shlbl" title={tip} aria-hidden="true">
        {icon}
        <span>{title}</span>
      </span>
      <div
        ref={setNodeRef}
        className={
          "tui-shelf" + (columns.length === 0 ? " tui-empty" : "") + (dropping ? " tui-drop" : "")
        }
        role="group"
        aria-label={title}
      >
        {columns.length === 0 ? <span className="tui-hint">Drag columns here</span> : null}
        <SortableContext items={columns.map((c) => dragId(shelf, c))} strategy={rectSortingStrategy}>
          {columns.map((c, i) => (
            <React.Fragment key={c}>
              {i > 0 && separator ? (
                <span className="tui-shelfsep" aria-hidden="true">
                  {separator}
                </span>
              ) : null}
              {chip(c)}
            </React.Fragment>
          ))}
        </SortableContext>
      </div>
    </div>
  );
};

/** For a pivoted view: the column that labels the leaf rows, if any (from the column list, as Filter's). */
const LeafLabel: React.FC<{
  schema: Schema;
  viewParams: ViewParams;
  stateRef: StateRef<AppState>;
}> = ({ schema, viewParams, stateRef }) => (
  <div className="tui-opt tui-leafopt">
    <span>Label leaf rows with</span>
    <ColumnSelect
      schema={schema}
      choices={schema.columns}
      value={viewParams.pivotLeafColumn ?? ""}
      noneLabel="Nothing"
      label="Label leaf rows with"
      searchLabel="Find a column to label leaf rows with"
      onChange={(c) => actions.setPivotLeafColumn(c || null, stateRef)}
      className="tui-leafsel"
      wrapClassName="tui-flush"
    />
  </div>
);

/**
 * A value chip's aggregation: a button with the choices for its type, and
 * how its keys' columns show it (phase 6: the values, or the change from
 * the previous key).
 */
const ValueAgg: React.FC<{
  column: string;
  schema: Schema;
  viewParams: ViewParams;
  stateRef: StateRef<AppState>;
}> = ({ column, schema, viewParams, stateRef }) => {
  const agg = viewParams.getAggFn(schema, column);
  const how = viewParams.showAs(column);
  const label = schema.displayName(column);
  const fx = agg === "ofTotals" ? formulaNote(viewParams, schema, column) : null;
  const shown = aggShortLabel(agg) + (how !== "value" ? " · " + showAsLabel(how) : "");
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="tui-aggb"
          aria-label={`${label}: ${shown}. Change how values are combined and shown`}
          title="How values are combined and shown"
        >
          {shown}
          <ChevronDown size={11} strokeWidth={1.8} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="tad-ui tui-menu tui-aggmenu"
          align="start"
          sideOffset={4}
          collisionPadding={8}
        >
          <DropdownMenu.RadioGroup
            value={agg}
            onValueChange={(v) => columnActions.setAggs([column], v as ViewAgg, stateRef)}
          >
            {columnAggChoices(viewParams, schema, column)
              .filter((a) => a !== "null")
              .map((a) => (
                <DropdownMenu.RadioItem
                  key={a}
                  value={a}
                  className="tui-mi"
                  title={aggTitleFor(viewParams, schema, column, a)}
                >
                  <span>{aggLabel(a)}</span>
                  {a === agg ? (
                    <span className="tui-mi-check">
                      <TickGlyph size={13} stroke={2} />
                    </span>
                  ) : null}
                </DropdownMenu.RadioItem>
              ))}
          </DropdownMenu.RadioGroup>
          {fx !== null ? <div className="tui-mnote tui-fxnote">{fx}</div> : null}
          <DropdownMenu.Separator className="tui-sep" />
          <DropdownMenu.Label className="tui-mlabel">Show as</DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={how}
            onValueChange={(v) => columnActions.setShowAs(column, v as ShowAs, stateRef)}
          >
            {SHOW_AS.map((s) => (
              <DropdownMenu.RadioItem key={s.how} value={s.how} className="tui-mi" title={s.title}>
                <span>{s.label}</span>
                {s.how === how ? (
                  <span className="tui-mi-check">
                    <TickGlyph size={13} stroke={2} />
                  </span>
                ) : null}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
};

/**
 * Too many keys to spread: what shows, and ways out (as the mock-up's
 * cpnote): all of them, if there aren't too many, or a coarser column made
 * from the one pivot column: a date's month or quarter, a number's ranges.
 */
const CapNote: React.FC<{
  schema: Schema;
  viewParams: ViewParams;
  spread: Spread;
  stateRef: StateRef<AppState>;
}> = ({ schema, viewParams, spread, stateRef }) => {
  const { total, keys, colPivot } = spread;
  if (total <= keys.length) {
    return null;
  }
  const names = colPivot.map((c) => schema.displayName(c)).join(" › ");
  const fixes: { label: string; pick: () => void }[] = [];
  if (total <= CP_MAX && !viewParams.colPivotOptions.allKeys) {
    fixes.push({
      label: `Show all ${total.toLocaleString(getNumberLocale())}`,
      pick: () => columnActions.setColPivotOptions({ allKeys: true }, stateRef),
    });
  }
  if (colPivot.length === 1) {
    const c = colPivot[0];
    const k = schema.columnType(c).kind;
    const calc = viewParams.calcColumns.find((x) => x.id === c);
    // (Not for a column that's already a date's period.)
    const coarse = calc !== undefined && /^date_trunc\('(month|quarter|year)'/.test(calc.sql.trim());
    if ((k === "date" || k === "timestamp") && !coarse) {
      fixes.push({ label: "Use its month", pick: () => calcActions.swapColPivot(c, "Month", stateRef) });
      fixes.push({ label: "Use its quarter", pick: () => calcActions.swapColPivot(c, "Quarter", stateRef) });
    } else if ((k === "integer" || k === "real") && !/(^|_)id$/i.test(c)) {
      fixes.push({ label: "Use ranges", pick: () => calcActions.swapColPivot(c, "Ranges", stateRef) });
    }
  }
  return (
    <div className="tui-cpnote" role="status">
      <span>
        {names} has {total.toLocaleString(getNumberLocale())} values, so only the first {keys.length} get columns.
      </span>
      {fixes.map((x) => (
        <button key={x.label} type="button" className="tui-link" onClick={x.pick}>
          {x.label}
        </button>
      ))}
    </div>
  );
};

export const Shelves: React.FC<{
  schema: Schema;
  viewParams: ViewParams;
  stateRef: StateRef<AppState>;
  /** The selected columns. */
  selected: readonly string[];
  /** A click on a chip: select its column. */
  onPick: (column: string, e: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }) => void;
  /** The column pivot, as the last query spread it. */
  spread: Spread | null;
}> = ({ schema, viewParams, stateRef, selected, onPick, spread }) => {
  const sortKey = viewParams.sortKey;
  const has = (c: string) => schema.columns.includes(c);
  const colPivot = viewParams.colPivot.filter(has);
  const values = viewParams.values.filter(has);
  // A sort chip for one of the spread's columns names its value and key:
  const sortLabel = (id: string): string => {
    const v = aggtree.sortIdValue(id);
    if (v === null) {
      return schema.displayName(id);
    }
    const sc = spread?.columns.find((x) => x.sortId === id);
    const vname = viewParams.colPivotOptions.valueNames[v] || schema.displayName(v);
    if (sc === undefined) {
      return vname;
    }
    const fmts = spread!.colPivot.map((c) => viewParams.getColumnFormatter(schema, c));
    const key = sc.key.map((k, i) => (k === null ? "NULL" : String(fmts[i](k) ?? k))).join(" › ");
    return `${vname} · ${key}${sc.kind === "sub" ? " total" : ""}`;
  };
  return (
    <div className="tui-vs-shelves">
      <section className="tui-vs-shelfsec" aria-label="Pivot and sort">
        <div className="tui-lbl">Pivot and sort</div>
        <div className="tui-shrows">
          <Shelf
            shelf="pivot"
            title="Rows"
            icon={<PivotGlyph size={12} />}
            tip="Group the rows by these columns"
            columns={viewParams.vpivots}
            separator="›"
            chip={(c) => (
              <ShelfChip
                key={c}
                shelf="pivot"
                column={c}
                label={schema.displayName(c)}
                picked={selected.includes(c)}
                onPick={(e) => onPick(c, e)}
                from="the rows"
                onRemove={() => columnActions.setPivotRows([c], false, stateRef)}
              />
            )}
          />
          <Shelf
            shelf="cp"
            title="Columns"
            icon={<ColPivotGlyph size={12} />}
            tip="Make a column for each value of these columns"
            columns={colPivot}
            separator="›"
            chip={(c) => (
              <ShelfChip
                key={c}
                shelf="cp"
                column={c}
                label={schema.displayName(c)}
                picked={selected.includes(c)}
                onPick={(e) => onPick(c, e)}
                from="the columns"
                onRemove={() => columnActions.setPivotRole([c], null, stateRef)}
              />
            )}
          />
          {colPivot.length > 0 ? (
            <Shelf
              shelf="values"
              title="Values"
              icon={<ValuesGlyph size={12} />}
              tip="The columns whose values are spread across the new columns"
              columns={values}
              separator=""
              chip={(c) => (
                <ShelfChip
                  key={c}
                  shelf="values"
                  column={c}
                  label={schema.displayName(c)}
                  picked={selected.includes(c)}
                  onPick={(e) => onPick(c, e)}
                  from="the values"
                  extra={<ValueAgg column={c} schema={schema} viewParams={viewParams} stateRef={stateRef} />}
                  onRemove={() => columnActions.setPivotRole([c], null, stateRef)}
                />
              )}
            />
          ) : null}
          <Shelf
            shelf="sort"
            title="Sort"
            icon={<SortRowsGlyph />}
            tip="Sort the rows by these columns, in order"
            columns={sortKey.map(([c]) => c)}
            separator="then"
            chip={(c) => {
              const asc = sortKey.find(([k]) => k === c)![1];
              const name = sortLabel(c);
              return (
                <ShelfChip
                  key={c}
                  shelf="sort"
                  column={c}
                  label={name}
                  picked={selected.includes(c)}
                  onPick={(e) => onPick(c, e)}
                  from="the sort"
                  onRemove={() => actions.toggleSort(c, stateRef)}
                  extra={
                    <button
                      type="button"
                      className="tui-dirb"
                      aria-label={`Sort ${name} ${asc ? "descending" : "ascending"}`}
                      title={asc ? "Ascending: click for descending" : "Descending: click for ascending"}
                      onClick={() => actions.setSortDir(c, !asc, stateRef)}
                    >
                      {asc ? (
                        <ArrowUp size={11} strokeWidth={2} />
                      ) : (
                        <ArrowDown size={11} strokeWidth={2} />
                      )}
                      {asc ? "asc" : "desc"}
                    </button>
                  }
                />
              );
            }}
          />
        </div>
        {spread !== null ? (
          <CapNote schema={schema} viewParams={viewParams} spread={spread} stateRef={stateRef} />
        ) : null}
        {viewParams.vpivots.length > 0 ? (
          <LeafLabel schema={schema} viewParams={viewParams} stateRef={stateRef} />
        ) : null}
      </section>
    </div>
  );
};
