/*
 * The pivot column's Row labels popover (doc/direct-plan.md, "Colouring any
 * column by another"), as the mock-up's: from the pivot column's header, each
 * level's colours. They're the pivoted columns' own colour settings (the leaf
 * rows', the leaf label column's), the same as in their cards, so a label
 * shows the colour its row's cell in the source column would have.
 */
import * as React from "react";
import { StateRef } from "oneref";
import { AppState } from "../../AppState";
import * as columnActions from "../../columnActions";
import { colorable, colorSources, columnColors, defaultColorSettings } from "../../colorScales";
import { ViewState } from "../../ViewState";
import { ColorByPicker } from "./ColorByPicker";
import { Swatches, swatchOptions } from "./ColorControls";
import { X } from "./icons";

/** The columns whose values the pivot column's labels show: the pivots, then the leaf label column. */
export const labelColumns = (vpivots: string[], leaf: string | null | undefined): string[] =>
  leaf != null && !vpivots.includes(leaf) ? [...vpivots, leaf] : vpivots;

export const RowLabelsPanel: React.FC<{
  viewState: ViewState;
  stateRef: StateRef<AppState>;
  onClose: () => void;
}> = ({ viewState, stateRef, onClose }) => {
  const vp = viewState.viewParams;
  const schema = viewState.baseSchema;
  const cols = labelColumns(vp.vpivots, vp.pivotLeafColumn).filter((c) => schema.columnIndex(c) != null);
  const pivoted = vp.vpivots.length > 0 || vp.colPivot.length > 0;
  return (
    <div className="tui-cph tui-rlp" role="dialog" aria-label="Row labels">
      <div className="tui-poph">
        <span className="tui-poph-title">Row labels</span>
        <span className="tui-poph-note tui-cph-sub">{cols.map((c) => schema.displayName(c)).join(" › ")}</span>
        <button type="button" className="tui-iconbtn" aria-label="Close" onClick={onClose}>
          <X size={12} strokeWidth={1.8} />
        </button>
      </div>
      <div className="tui-plbl">Colors</div>
      {cols.map((c) => {
        const kind = schema.columnType(c).kind;
        const num = colorable(kind);
        const spec = columnColors(vp, schema, c);
        const def = num ? defaultColorSettings(vp, kind) : null;
        const name = schema.displayName(c) + (vp.vpivots.includes(c) ? "" : ", on leaf rows");
        return (
          <div key={c} className="tui-rlp-level" data-column={c}>
            <span className="tui-rlp-name">{name}</span>
            <Swatches
              label={`Colors for the ${schema.displayName(c)} labels`}
              vals={[spec?.palette.id ?? null]}
              options={swatchOptions(def ? (def.on ? def.palette : null) : undefined, "")}
              allOwn={vp.columnColors[c]?.palette !== undefined}
              apply={(v) => columnActions.setColorPalette([c], v, stateRef)}
            />
            {spec !== null ? (
              <div className="tui-dirrow">
                <span className="tui-mgroup-note">By</span>
                <ColorByPicker
                  vp={vp}
                  schema={schema}
                  choices={colorSources(schema, c)}
                  value={spec.by ?? ""}
                  own={spec.by !== null}
                  ownOK={num}
                  agg={spec.by !== null && pivoted ? vp.getAggFn(schema, spec.by) : null}
                  onAggChange={(fn) => columnActions.setAggs([spec.by!], fn, stateRef)}
                  onChange={(b) => columnActions.setColorBy([c], b, stateRef)}
                />
              </div>
            ) : null}
          </div>
        );
      })}
      <div className="tui-hint tui-cph-note">
        The same colors as in each column’s card. Each level has its own range
        {vp.colPivot.length > 0 ? "; a label shows its row as a whole, as the Total column does" : ""}.
      </div>
    </div>
  );
};
