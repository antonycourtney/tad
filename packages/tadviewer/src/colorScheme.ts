/*
 * Dark mode (#159): Tad follows the system's appearance. The class
 * tad-dark on the root element switches the colour tokens (DomDataGrid.css,
 * ui.css) to their dark values.
 */
const DARK_CLASS = "tad-dark";

let following = false;

/** Set tad-dark on the root element while the system's appearance is dark, from now on. */
export const followSystemAppearance = (): void => {
  if (following || typeof window === "undefined" || !window.matchMedia) {
    return;
  }
  following = true;
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => document.documentElement.classList.toggle(DARK_CLASS, query.matches);
  apply();
  query.addEventListener("change", apply);
};
