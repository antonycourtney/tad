/*
 * PivotRequester against a fake data source whose queries take as long as a
 * test says, to check that a slow query for earlier view settings can't
 * replace the results for later ones, and that bursts of changes settle.
 */
import * as reltab from "reltab";
import { mkRef, mutableGet, update, StateRef } from "oneref";
import { AppState } from "../src/AppState";
import { ViewState } from "../src/ViewState";
import { ViewParams } from "../src/ViewParams";
import { PivotRequester, SETTLE_MS } from "../src/PivotRequester";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const schema = new reltab.Schema(reltab.DuckDBDialect, ["a", "b"], {
  a: { displayName: "a", columnType: "VARCHAR" },
  b: { displayName: "b", columnType: "INTEGER" },
});

/**
 * A data source whose nth row count takes delays[n] ms and returns
 * counts[n]; rows come back at once.
 */
const fakeConnection = (delays: number[], counts: number[]) => {
  let calls = 0;
  const dbc = {
    rowCount: async (_q: reltab.QueryExp) => {
      const n = calls++;
      await delay(delays[n] ?? 0);
      return counts[n] ?? 0;
    },
    evalQuery: async (q: reltab.QueryExp) => new reltab.TableRep(schema, []),
  };
  return { dbc, calls: () => calls };
};

const mkState = (dbc: any): StateRef<AppState> => {
  const viewParams = new ViewParams({ displayColumns: ["a", "b"] });
  const viewState = new ViewState({
    dbc,
    baseQuery: reltab.tableQuery("t"),
    baseSchema: schema,
    viewParams,
    initialViewParams: viewParams,
  });
  return mkRef(new AppState({ viewState }));
};

const changeView = (stateRef: StateRef<AppState>, f: (vp: ViewParams) => ViewParams) =>
  update(stateRef, (s) =>
    s.updateIn(["viewState", "viewParams"], (vp) => f(vp as ViewParams)) as AppState
  );

const baseRowCount = (stateRef: StateRef<AppState>) =>
  mutableGet(stateRef).viewState.queryView?.baseRowCount;

describe("PivotRequester", () => {
  test("a slow query for earlier settings doesn't replace a later one's results", async () => {
    // The first view's query takes 200ms; then the view changes, and its
    // query takes 10ms.
    const { dbc } = fakeConnection([200, 10], [100, 200]);
    const stateRef = mkState(dbc);
    new PivotRequester(stateRef);
    await delay(SETTLE_MS + 20);
    changeView(stateRef, (vp) => vp.set("showRoot", true) as ViewParams);
    await delay(400);
    // The later settings' count, not the slow earlier one's:
    expect(baseRowCount(stateRef)).toBe(200);
    expect(mutableGet(stateRef).viewState.dataView).not.toBeNull();
  });

  test("changes in quick succession are queried once they settle", async () => {
    const { dbc, calls } = fakeConnection([5, 5, 5, 5], [1, 2, 3, 4]);
    const stateRef = mkState(dbc);
    new PivotRequester(stateRef);
    await delay(SETTLE_MS + 20);
    expect(calls()).toBe(1);
    // A change after a pause is queried at once...
    changeView(stateRef, (vp) => vp.toggleShown("a"));
    await delay(1); // (the query starts after a few awaits)
    expect(calls()).toBe(2);
    // ...and the ones right after it wait, and are queried together:
    changeView(stateRef, (vp) => vp.toggleShown("b"));
    changeView(stateRef, (vp) => vp.toggleShown("a"));
    await delay(1);
    expect(calls()).toBe(2);
    await delay(SETTLE_MS + 50);
    expect(calls()).toBe(3);
    expect(baseRowCount(stateRef)).toBe(3);
  });
});
