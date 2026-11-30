/*
 * Exporting the view as shown (#144): the grid's rows, in its order, with
 * its columns under the names the grid gives them. (The other export, the
 * filtered rows, writes every column of the rows that pass the filter.)
 */
import * as aggtree from "aggtree";
import { viewStackedHeader } from "./colPivots";
import { ViewState } from "./ViewState";

export type ExportWhat = "rows" | "view";

/** A column of the exported file. */
export interface ExportColumn {
  /** The column of the view's query. */
  id: string;
  /** Its name in the file. */
  name: string;
  /** A pivot column: shown only on rows at least this deep (blank on its parents' and the totals). */
  minDepth?: number;
}

/**
 * The columns to export for the view as shown: the row pivot's columns, its
 * count of rows, then the grid's columns (a column pivot's first), each
 * column once.
 */
export const viewExportColumns = (viewState: ViewState): ExportColumn[] => {
  const { viewParams, baseSchema } = viewState;
  const spread = viewState.queryView?.spread ?? null;
  const out: ExportColumn[] = [];
  const seen = new Set<string>();
  const add = (c: ExportColumn) => {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  };
  const vpivots = viewParams.vpivots;
  vpivots.forEach((cid, i) => add({ id: cid, name: baseSchema.displayName(cid), minDepth: i + 1 }));
  const leaf = viewParams.pivotLeafColumn;
  if (vpivots.length > 0 && leaf) {
    add({ id: leaf, name: baseSchema.displayName(leaf), minDepth: vpivots.length + 1 });
  }
  const pivoted = vpivots.length > 0 || spread !== null;
  if (
    pivoted &&
    viewState.recordCount &&
    viewParams.getAggFn(baseSchema, aggtree.recordCountColumn) === "sum"
  ) {
    // (The count the grid shows beside each pivot row's label.)
    add({ id: aggtree.recordCountColumn, name: baseSchema.displayName(aggtree.recordCountColumn) });
  }
  if (spread !== null) {
    const names = viewStackedHeader(spread, viewParams, baseSchema).names;
    spread.columns.forEach((sc) => add({ id: sc.id, name: names[sc.id] ?? sc.id }));
    const inSpread = new Set([...spread.colPivot, ...spread.values]);
    viewParams.displayColumns.forEach((cid) => {
      if (!inSpread.has(cid)) {
        add({ id: cid, name: baseSchema.displayName(cid) });
      }
    });
  } else {
    viewParams.displayColumns.forEach((cid) => add({ id: cid, name: baseSchema.displayName(cid) }));
  }
  return out;
};
