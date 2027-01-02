/*
 * The formula bar's and calculated columns' actions (doc/direct-plan.md,
 * phase 3): open and close the bar, show its draft as a preview, add or save
 * the column (one undo step), and delete one.
 */
import { mutableGet, StateRef, update } from "oneref";
import { AppState } from "./AppState";
import { recheckCalcColumns, showToast, undoView, vpUpdate } from "./actions";
import { calcBaseQuery, CalcTemplate, dependents, numberStats, orderCalcs, templatesFor, uniqueName } from "./calcColumns";
import { templateFormat } from "./components/ui/NewColumnMenu";
import * as edits from "./columnEdits";
import { ViewParams } from "./ViewParams";
import { FxState, ViewState, withFx } from "./ViewState";

let fxSeq = 0;

export type FxOpen = Omit<FxState, "seq" | "preview" | "format" | "after" | "cid"> &
  Partial<Pick<FxState, "format" | "after" | "cid">>;

const vsUpdate =
  (f: (vs: ViewState) => ViewState) =>
  (s: AppState): AppState =>
    s.viewState == null ? s : (s.set("viewState", f(s.viewState)) as AppState);

/** Open the formula bar (again, if it's open), with these values. */
export const openFormula = (spec: FxOpen, stateRef: StateRef<AppState>): void => {
  const fx: FxState = { cid: null, after: null, format: null, ...spec, seq: ++fxSeq, preview: null };
  update(stateRef, vsUpdate((vs) => withFx(vs, fx)));
};

/** Open the formula bar to edit calculated column `cid`. */
export const editFormula = (cid: string, stateRef: StateRef<AppState>): void => {
  const calc = mutableGet(stateRef).viewState?.viewParams.calcColumns.find((c) => c.id === cid);
  if (calc !== undefined) {
    openFormula({ mode: "edit", cid, name: cid, sql: calc.sql }, stateRef);
  }
};

export const closeFormula = (stateRef: StateRef<AppState>): void =>
  update(stateRef, vsUpdate((vs) => (vs.fx === null ? vs : withFx(vs, null))));

/** Show the bar's draft (that checks) as the preview, or none. */
export const setFormulaPreview = (
  seq: number,
  preview: FxState["preview"],
  stateRef: StateRef<AppState>
): void =>
  update(
    stateRef,
    vsUpdate((vs) => {
      const fx = vs.fx;
      if (fx === null || fx.seq !== seq) {
        return vs;
      }
      const p = fx.preview;
      if (p === preview || (p !== null && preview !== null && p.sql === preview.sql && p.type === preview.type && p.label === preview.label)) {
        return vs;
      }
      return withFx(vs, { ...fx, preview });
    })
  );

const omitKeys = <T>(o: { readonly [k: string]: T }, ks: string[]) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !ks.includes(k)));

/** Add the bar's column, or save the one it edits (and close the bar). */
export const commitFormula = (
  seq: number,
  name: string,
  sql: string,
  type: string,
  stateRef: StateRef<AppState>
): void => {
  const vs = mutableGet(stateRef).viewState;
  const fx = vs?.fx;
  if (vs == null || fx == null || fx.seq !== seq) {
    return;
  }
  const vp = vs.viewParams;
  let next: ViewParams;
  let cleared = [name];
  if (fx.mode === "new") {
    next = edits.addCalcColumn(vp, vs.baseSchema.columns, { id: name, sql, type }, fx.after, fx.format);
  } else {
    const cid = fx.cid!;
    next = cid !== name ? edits.renameColumn(vp, cid, name) : vp;
    next = edits.setCalcSql(next, name, sql, type);
    next = next.set("calcColumns", orderCalcs(next.calcColumns)) as ViewParams;
    cleared = [cid, name];
  }
  update(stateRef, (s) => {
    const v = s.viewState;
    if (v == null) {
      return s;
    }
    let closed = withFx(v.set("calcErrors", omitKeys(v.calcErrors, cleared)) as ViewState, null);
    if (fx.mode === "edit" && fx.cid !== name) {
      // The selection follows the column's new name:
      const swap = (c: string | null) => (c === fx.cid ? name : c);
      const cs = closed.colSel;
      closed = closed.set("colSel", { ...cs, sel: cs.sel.map((c) => swap(c)!), anchor: swap(cs.anchor), cardAt: swap(cs.cardAt) }) as ViewState;
    }
    return vpUpdate(() => next)(s.set("viewState", closed) as AppState);
  });
  // The columns that use it may work now, or not:
  recheckCalcColumns(stateRef);
};

/** Delete calculated column `cid`: the ones that use it stop working. */
export const deleteCalcColumn = (cid: string, stateRef: StateRef<AppState>): void => {
  const vs = mutableGet(stateRef).viewState;
  if (vs == null) {
    return;
  }
  const vp = vs.viewParams;
  const users = dependents(vp.calcColumns, cid);
  const next = edits.deleteColumns(vp, [cid]);
  update(stateRef, (s) => {
    const v = s.viewState;
    if (v == null) {
      return s;
    }
    const errors = { ...v.calcErrors };
    for (const u of users) {
      errors[u] = errors[u] ?? `There’s no column called “${cid}”.`;
    }
    const editing = v.fx !== null && v.fx.mode === "edit" && v.fx.cid === cid;
    const v1 = (editing ? withFx(v, null) : v).set("calcErrors", errors) as ViewState;
    return vpUpdate(() => next)(s.set("viewState", v1) as AppState);
  });
  // The columns that used it stop working (they're listed, with their ƒx
  // marked), until it's back:
  if (users.length > 0) {
    const list = users.length === 1 ? users[0] : users.slice(0, -1).join(", ") + " and " + users[users.length - 1];
    showToast(
      `Deleted ${cid}. ${list} used it, so ${users.length === 1 ? "it doesn’t" : "they don’t"} work now.`,
      stateRef,
      { actionLabel: "Undo", onAction: () => undoView(stateRef) }
    );
  }
};

/**
 * Too many keys to spread (the cap notice's fixes): pivot the columns by a
 * coarser column made from `c` instead, as the mock-up's swapColPivot: its
 * month or quarter, for a date, or ranges, for a number (`which`). An
 * existing calculated column with the same SQL is used, if there is one.
 */
export const swapColPivot = async (
  c: string,
  which: "Month" | "Quarter" | "Ranges",
  stateRef: StateRef<AppState>
): Promise<void> => {
  const vs = mutableGet(stateRef).viewState;
  if (vs == null || vs.tableQuery == null) {
    return;
  }
  const kind = vs.baseSchema.columnType(c).kind;
  const base = calcBaseQuery(vs.tableQuery, vs.viewParams.calcColumns, vs.calcErrors);
  let stats = null;
  if (which === "Ranges") {
    try {
      stats = await numberStats(vs.dbc, base, c);
    } catch (e) {
      console.error("swapColPivot: ", e);
      return;
    }
  }
  const t = templatesFor(c, kind, vs.baseSchema.columns, stats, false, [], vs.viewParams.showsUTC(c))
    .flatMap((x) => (x.kind === "template" ? [x.t] : []))
    .find((x: CalcTemplate) => x.label.startsWith(which));
  if (t === undefined) {
    return;
  }
  const norm = (s: string) => s.replace(/\s+/g, "");
  const vp = vs.viewParams;
  const existing = vp.calcColumns.find((x) => norm(x.sql) === norm(t.sql) && !(x.id in vs.calcErrors));
  let next = vp;
  let name: string;
  if (existing !== undefined) {
    name = existing.id;
  } else {
    const d = await vs.dbc.describeExpr(base, t.sql);
    if (d.error !== undefined) {
      showToast(`Couldn’t make ${t.name}: ${d.error}`, stateRef);
      return;
    }
    name = uniqueName(t.name, vs.baseSchema.columns);
    next = edits.addCalcColumn(vp, vs.baseSchema.columns, { id: name, sql: t.sql, type: d.sqlType }, c, templateFormat(t));
  }
  const prev = next;
  next = next.set("colPivot", next.colPivot.map((x) => (x === c ? name : x))) as ViewParams;
  const change = edits.applyPivotRule(prev, next, [...vs.baseSchema.columns, name]);
  update(stateRef, (s) => (s.viewState?.viewParams !== vp ? s : vpUpdate(() => change.vp)(s)));
};
