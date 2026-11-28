/*
 * The controls for colours by value (doc/direct-plan.md, phase 2), as on the
 * mock-up: a row of swatches (no colours, then each palette), and the low →
 * high choice's two gradient bars. The settings card and the header menus
 * share them.
 */
import * as React from "react";
import { directionTitle, gradientCss, Palette, PALETTES } from "../../colorScales";

export interface SwatchOption {
  /** The palette's id, or null for no colours. */
  v: string | null;
  title: string;
  bg: string;
  /** The type default's choice (marked with a dot). */
  def: boolean;
}

/**
 * The swatches: no colours, then the palettes. `defState` is the type
 * default's choice (a palette, or null for none) to mark with a dot, or
 * undefined for none marked; `defName` names the type ("Integer").
 */
export const swatchOptions = (defState: string | null | undefined, defName: string): SwatchOption[] => [
  {
    v: null,
    bg: "#ffffff",
    def: defState === null,
    title: "No colors" + (defState === null && defName ? `: the ${defName} default` : ""),
  },
  ...PALETTES.map((p) => ({
    v: p.id,
    bg: gradientCss(p),
    def: p.id === defState,
    title:
      p.name + (p.kind === "div" ? " (diverging)" : "") + (p.id === defState && defName ? `: the ${defName} default` : ""),
  })),
];

export const NoneGlyph = () => (
  <svg width="20" height="14" viewBox="0 0 20 14" aria-hidden="true">
    <path d="M4 12 16 2" stroke="#a8a29e" strokeWidth="1.3" strokeLinecap="round" />
  </svg>
);

/**
 * A row of swatches: one is on when every value is it, part-on when some
 * are. `allOwn` marks the one that's on as the columns' own (blue, in the
 * card).
 */
export const Swatches: React.FC<{
  label: string;
  vals: (string | null)[];
  options: SwatchOption[];
  allOwn?: boolean;
  apply: (v: string | null) => void;
}> = ({ label, vals, options, allOwn = false, apply }) => (
  <div className="tui-swrow" role="group" aria-label={label}>
    {options.map((o) => {
      const n = vals.filter((v) => v === o.v).length;
      const on = vals.length > 0 && n === vals.length;
      const part = n > 0 && !on;
      return (
        <button
          key={String(o.v)}
          type="button"
          className={
            "tui-swb" +
            (on ? " tui-on" : "") +
            (part ? " tui-part" : "") +
            (on && allOwn ? " tui-own" : "") +
            (o.def ? " tui-def" : "")
          }
          style={{ background: o.bg }}
          aria-label={o.title}
          title={o.title}
          aria-pressed={on ? true : part ? "mixed" : false}
          onClick={() => apply(o.v)}
        >
          {o.v === null ? <NoneGlyph /> : null}
        </button>
      );
    })}
  </div>
);

/** The low → high choices: the palette either way, as a bar. */
export const directionOptions = (palette: Palette) =>
  [false, true].map((reversed) => ({
    v: reversed,
    title: directionTitle(palette, reversed),
    label: <span className="tui-dirbar" style={{ background: gradientCss(palette, reversed) }} />,
  }));
