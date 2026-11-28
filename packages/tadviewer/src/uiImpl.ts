/*
 * Which UI to show around the grid: "new" (the default) or "blueprint", the
 * old UI, kept for comparisons and debugging until it's removed before the
 * next release (doc/ui-todo.md, step 8). Chosen with TAD_UI in the
 * environment (Electron, where the renderer can read process.env) or
 * localStorage.tadUI (e.g. the web app), like TAD_GRID for the grid (see
 * GridPane.tsx).
 */
export type UIImpl = "blueprint" | "new";

const DEFAULT_UI: UIImpl = "new";

const known = (s: string | null | undefined): UIImpl | null =>
  s === "blueprint" || s === "new" ? s : null;

export const uiImpl: UIImpl = (() => {
  try {
    if (typeof process !== "undefined") {
      const impl = known(process.env?.TAD_UI);
      if (impl) {
        return impl;
      }
    }
  } catch (e) {}
  try {
    return known(globalThis.localStorage?.getItem("tadUI")) ?? DEFAULT_UI;
  } catch (e) {
    return DEFAULT_UI;
  }
})();

export const newUI = uiImpl === "new";
