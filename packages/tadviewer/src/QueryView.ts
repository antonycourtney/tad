import * as Immutable from "immutable";
import * as reltab from "reltab";
import type { LevelStats } from "aggtree";
import type { Spread } from "./colPivots";
/*
 * State needed for a scollable view of a reltab query
 */

/**
 * The ranges of the coloured columns' values (colours by value), by the
 * depth of the tree's rows (1 for the top groups; the leaf rows are one more
 * than the number of pivot columns), then by column. Only the depths on
 * screen are there.
 */
export type LevelStatsMap = { [depth: number]: { [cid: string]: LevelStats } };

export interface QueryViewProps {
  baseQuery: reltab.QueryExp | null;
  query: reltab.QueryExp | null;
  histoMap: reltab.ColumnHistogramMap | null;
  rowCount: number;
  baseRowCount: number;
  filterRowCount: number;
  levelStats: LevelStatsMap | null;
  /** What levelStats is for: it's kept while only the sort or the open rows change. */
  levelStatsKey: string | null;
  /** The column pivot's keys and columns, if the view has one. */
  spread: Spread | null;
}

const defaultQueryViewProps: QueryViewProps = {
  baseQuery: null,
  query: null,
  histoMap: null,
  rowCount: 0,
  // The following fields are just for auxiliary info in footer
  baseRowCount: 0,
  filterRowCount: 0,
  levelStats: null,
  levelStatsKey: null,
  spread: null,
};

export class QueryView
  extends Immutable.Record(defaultQueryViewProps)
  implements QueryViewProps
{
  public readonly baseQuery!: reltab.QueryExp;
  public readonly query!: reltab.QueryExp;
  public readonly histoMap!: reltab.ColumnHistogramMap;
  public readonly rowCount!: number;
  public readonly baseRowCount!: number;
  public readonly filterRowCount!: number;
  public readonly levelStats!: LevelStatsMap | null;
  public readonly levelStatsKey!: string | null;
  public readonly spread!: Spread | null;
}
