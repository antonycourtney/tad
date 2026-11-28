import * as Immutable from "immutable";
import { ViewParams } from "./ViewParams";
import { QueryView } from "./QueryView";
import { PagedDataView } from "./PagedDataView";
import { Timer } from "./Timer";
import * as reltab from "reltab";
import { DataSourcePath } from "reltab";
import { emptyHistory, UndoHistory } from "./undo";
import { ColumnSelection, noSelection } from "./columnSelection";

/**
 * Immutable representation of all state associated
 * with a single view.
 *
 * Consists of user-editable ViewParams plus any associated
 * query / network / render state
 */
export interface ViewStateProps {
  dbc: reltab.DataSourceConnection | null;
  dsPath: DataSourcePath | null;
  baseQuery: reltab.QueryExp | null;
  baseSchema: reltab.Schema | null; // always in sync with baseQuery

  viewParams: ViewParams;
  initialViewParams: ViewParams; // for dirty detection
  loadingTimer: Timer;
  viewportTop: number;
  viewportBottom: number;
  queryView: QueryView | undefined | null;
  dataView: PagedDataView | undefined | null;

  delayedCalcMode: boolean; // If true, don't recalc from view params until user hits "apply"

  /** Changes to viewParams that ⌘Z can undo (see undo.ts). */
  undoHistory: UndoHistory;

  /** The selected columns and the open settings card (see columnSelection.ts). */
  colSel: ColumnSelection;
}

const defaultViewStateProps: ViewStateProps = {
  dbc: null,
  dsPath: null,
  baseQuery: null,
  baseSchema: null,
  viewParams: new ViewParams(),
  initialViewParams: new ViewParams(),
  loadingTimer: new Timer(),
  viewportTop: 0,
  viewportBottom: 0,
  queryView: null,
  dataView: null,
  delayedCalcMode: true,
  undoHistory: emptyHistory,
  colSel: noSelection,
};

export class ViewState
  extends Immutable.Record(defaultViewStateProps)
  implements ViewStateProps
{
  public readonly dbc!: reltab.DataSourceConnection;
  public readonly dsPath!: DataSourcePath;
  public readonly baseQuery!: reltab.QueryExp;
  public readonly baseSchema!: reltab.Schema; // always in sync with baseQuery
  public readonly viewParams!: ViewParams;
  public readonly initialViewParams!: ViewParams;
  public readonly loadingTimer!: Timer;
  public readonly viewportTop!: number;
  public readonly viewportBottom!: number;
  public readonly queryView!: QueryView | undefined | null;
  public readonly dataView!: PagedDataView | undefined | null;
  public readonly delayedCalcMode!: boolean;
  public readonly undoHistory!: UndoHistory;
  public readonly colSel!: ColumnSelection;
}
