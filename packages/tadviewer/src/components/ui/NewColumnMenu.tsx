/*
 * "New column ›" in a column's header menu (doc/direct-plan.md, phase 3), as
 * in the mock-up: ready-made ways to make a column from this one (by its
 * type), each with an example from the row with the middle value, and a
 * custom expression. Each opens the formula bar; a partial one opens it
 * unfinished, for the other column or the text.
 */
import * as React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { StateRef } from "oneref";
import * as reltab from "reltab";
import { AppState } from "../../AppState";
import * as calcActions from "../../calcActions";
import {
  CalcTemplate,
  holdsUrls,
  NumberStats,
  numberStats,
  quoteId,
  templateExamples,
  templatesFor,
} from "../../calcColumns";
import { NumFormatOptions } from "../../NumFormatOptions";
import { ViewParams } from "../../ViewParams";
import { ownColumns, ViewState } from "../../ViewState";
import { ChevronRightGlyph, NewColumnGlyph } from "./glyphs";

/** Whether the view's data source has calculated columns (DuckDB's do). */
export const canCalc = (vs: ViewState): boolean => vs.baseSchema.dialect.dialectName === "duckdb";

/** A template's display format, as the column's own. */
export const templateFormat = (t: CalcTemplate): NumFormatOptions | null =>
  t.format?.names
    ? new NumFormatOptions({ commas: false, decimalPlaces: 0, names: true })
    : t.format?.rangeStep
    ? new NumFormatOptions({ commas: true, decimalPlaces: 0, rangeStep: t.format.rangeStep })
    : null;

/** Open the formula bar from a template. */
export const openTemplate = (t: CalcTemplate, after: string, stateRef: StateRef<AppState>) =>
  calcActions.openFormula(
    {
      mode: "new",
      name: t.partial ? "" : t.name,
      sql: t.sql,
      after,
      format: templateFormat(t),
      caret: t.caret,
      autoName: !!t.partial,
      acForce: !!t.partial,
    },
    stateRef
  );

/** Open the formula bar with a custom expression, starting from column `c`. */
export const openCustom = (c: string | null, stateRef: StateRef<AppState>) =>
  calcActions.openFormula(
    c === null
      ? { mode: "new", name: "", sql: "", focusName: true }
      : { mode: "new", name: "", sql: quoteId(c) + " ", after: c },
    stateRef
  );

/** The templates' data: a number column's range, whether text holds URLs, the examples. */
const useTemplateData = (column: string, vs: ViewState) => {
  const kind = vs.baseSchema.columnType(column).kind;
  const [stats, setStats] = React.useState<NumberStats | null | undefined>(undefined);
  const [urls, setUrls] = React.useState(false);
  const [examples, setExamples] = React.useState<{ [sql: string]: string }>({});
  const { dbc, baseQuery } = vs;
  React.useEffect(() => {
    let live = true;
    const fail = (e: unknown) => console.warn("New column templates: ", e);
    if (kind === "integer" || kind === "real") {
      numberStats(dbc, baseQuery, column).then((s) => live && setStats(s), (e) => (fail(e), live && setStats(null)));
    } else {
      setStats(null);
      if (kind === "string") {
        holdsUrls(dbc, baseQuery, column).then((u) => live && setUrls(u), fail);
      }
    }
    return () => {
      live = false;
    };
  }, [dbc, baseQuery, column, kind]);
  // The table's own columns (not Rec, nor calculated ones), for "Times this row appears":
  const rowColumns = React.useMemo(() => {
    const calcs = new Set(vs.viewParams.calcColumns.map((c) => c.id));
    return ownColumns(vs).filter((c) => !calcs.has(c));
  }, [vs.baseSchema, vs.viewParams.calcColumns, vs.recordCount]);
  const items = React.useMemo(
    () => templatesFor(column, kind, vs.baseSchema.columns, stats ?? null, urls, rowColumns, vs.viewParams.showsUTC(column)),
    [column, kind, vs.baseSchema, stats, urls, rowColumns]
  );
  React.useEffect(() => {
    let live = true;
    const ts = items.flatMap((it) => (it.kind === "template" && !it.t.partial && !it.t.example ? [it.t] : []));
    if (ts.length === 0) {
      return;
    }
    templateExamples(dbc, baseQuery, column, ts.map((t) => t.sql))
      .then(({ values, schema }) => {
        if (!live || schema === null) {
          return;
        }
        const out: { [sql: string]: string } = {};
        ts.forEach((t, i) => {
          if (!(t.sql in values)) {
            return;
          }
          const id = `_t${Object.keys(values).indexOf(t.sql)}`;
          const type = schema.columnType(id).sqlTypeName;
          let vp = new ViewParams().set("calcColumns", [{ id, sql: t.sql, type }]) as ViewParams;
          const f = templateFormat(t);
          if (f !== null) {
            vp = vp.setColumnFormat(id, f);
          }
          const v = values[t.sql];
          out[t.sql] = v == null ? "NULL" : vp.getColumnFormatter(schema, id)(v) ?? String(v);
        });
        setExamples(out);
      })
      .catch((e) => console.warn("New column examples: ", e));
    return () => {
      live = false;
    };
  }, [dbc, baseQuery, column, items]);
  return { items, examples };
};

const Templates: React.FC<{ column: string; viewState: ViewState; stateRef: StateRef<AppState> }> = ({
  column,
  viewState,
  stateRef,
}) => {
  const { items, examples } = useTemplateData(column, viewState);
  const q = quoteId(column);
  return (
    <>
      <div className="tui-achead">From {viewState.baseSchema.displayName(column)}</div>
      {items.map((it, i) =>
        it.kind === "sep" ? (
          <DropdownMenu.Separator key={i} className="tui-sep" />
        ) : it.kind === "ops" ? (
          <div key={i} className="tui-oprow" role="group" aria-label="With another column">
            <span>With another column</span>
            <div className="tui-opbs">
              {it.ops.map((o) => (
                <DropdownMenu.Item
                  key={o.op}
                  className="tui-opb"
                  title={o.title}
                  aria-label={o.title}
                  onSelect={() =>
                    calcActions.openFormula(
                      { mode: "new", name: "", sql: `${q} ${o.op} `, after: column, autoName: true, acForce: true },
                      stateRef
                    )
                  }
                >
                  {o.sym}
                </DropdownMenu.Item>
              ))}
            </div>
          </div>
        ) : (
          <DropdownMenu.Item
            key={i}
            className="tui-mi"
            title={it.t.sql}
            onSelect={() => openTemplate(it.t, column, stateRef)}
          >
            <span>{it.t.label}</span>
            <span className="tui-ex">{it.t.example ?? examples[it.t.sql] ?? ""}</span>
          </DropdownMenu.Item>
        )
      )}
      {items.length > 0 ? <DropdownMenu.Separator className="tui-sep" /> : null}
      <DropdownMenu.Item className="tui-mi" title="Write your own SQL expression" onSelect={() => openCustom(column, stateRef)}>
        <span>Custom expression…</span>
      </DropdownMenu.Item>
    </>
  );
};

/** The submenu: its trigger in the column menu, and the templates. */
export const NewColumnSub: React.FC<{
  column: string;
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  /** The item's label (the card's menu says "New column from revenue…"), and whether it has the icon. */
  label?: string;
  icon?: boolean;
}> = ({ label = "New column", icon = true, ...props }) => (
  <DropdownMenu.Sub>
    <DropdownMenu.SubTrigger className="tui-mi">
      {icon ? (
        <span className="tui-mi-icon" aria-hidden="true">
          <NewColumnGlyph />
        </span>
      ) : null}
      <span>{label}</span>
      <span className="tui-mi-chev" aria-hidden="true">
        <ChevronRightGlyph size={12} />
      </span>
    </DropdownMenu.SubTrigger>
    <DropdownMenu.Portal>
      <DropdownMenu.SubContent className="tad-ui tui-menu tui-newcol" sideOffset={-4} alignOffset={-4} collisionPadding={8}>
        <Templates {...props} />
      </DropdownMenu.SubContent>
    </DropdownMenu.Portal>
  </DropdownMenu.Sub>
);
