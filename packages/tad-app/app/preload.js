/* preload script for renderer process */
// const { contextBridge } = require("electron");
/*
contextBridge.exposeInMainWorld(
  "openParams",
  JSON.parse(process.argv[process.argv.length - 1])
);
*/
// Note: The openParams were appended to process.argv via
// the webPreferences.additionalArguments passed to BrowserWindow
// constructor.
const argPrefix = '--tadOpenParams=';
for (let i = 0; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg.startsWith(argPrefix)) {
    const openParamsStr = arg.slice(argPrefix.length);
    window.openParams = JSON.parse(openParamsStr);
  }
}

/*
 * TAD_DEBUG_POINTER=1 (see app/pointerDebug.ts): log the pointer's events,
 * the hovered element (polled, as :hover isn't an event) and the pixel ratio,
 * for the hover bug on a second display. Mouse moves are logged when the
 * element under them changes, when they jump, or every 250 ms.
 */
if (process.env.TAD_DEBUG_POINTER) {
  const { ipcRenderer } = require("electron");
  const send = (s) => ipcRenderer.send("tad-pointer-log", s);
  const desc = (el) => {
    if (!el || !el.tagName) {
      return String(el);
    }
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    const row = el.closest ? el.closest("[data-column]") : null;
    return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (row ? `[${row.dataset.column}]` : "");
  };
  const at = (e) => `(${e.clientX},${e.clientY}) screen (${e.screenX},${e.screenY})`;
  const rowOf = (el) => (el && el.closest ? el.closest("[data-column]") : null);

  let last = { t: 0, x: 0, y: 0, target: null };
  window.addEventListener(
    "mousemove",
    (e) => {
      const now = performance.now();
      const jump = Math.abs(e.clientX - last.x) + Math.abs(e.clientY - last.y) > 40;
      if (e.target !== last.target || jump || now - last.t > 250) {
        send(`mousemove ${at(e)} on ${desc(e.target)}${jump ? " JUMP" : ""}`);
        last.t = now;
        last.target = e.target;
      }
      last.x = e.clientX;
      last.y = e.clientY;
    },
    true
  );
  // Crossing into or out of a list row, or the window:
  for (const type of ["mouseover", "mouseout"]) {
    window.addEventListener(
      type,
      (e) => {
        if (e.relatedTarget === null || rowOf(e.target) !== rowOf(e.relatedTarget)) {
          send(`${type} ${at(e)} on ${desc(e.target)} from/to ${desc(e.relatedTarget)}`);
        }
      },
      true
    );
  }
  for (const type of ["pointercancel", "mousedown", "mouseup"]) {
    window.addEventListener(type, (e) => send(`${type} ${at(e)} on ${desc(e.target)}`), true);
  }
  window.addEventListener("focus", () => send("window focus"));
  window.addEventListener("blur", () => send("window blur"));
  document.addEventListener("visibilitychange", () => send(`visibility ${document.visibilityState}`));
  const watchRatio = () => {
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener(
      "change",
      () => {
        send(`devicePixelRatio now ${window.devicePixelRatio}, screen ${screen.width}x${screen.height}`);
        watchRatio();
      },
      { once: true }
    );
  };
  window.addEventListener("DOMContentLoaded", () => {
    send(`loaded: devicePixelRatio ${window.devicePixelRatio}, screen ${screen.width}x${screen.height}, focus ${document.hasFocus()}`);
    watchRatio();
    // The hovered element (the innermost :hover), when it changes:
    let hovered = "";
    setInterval(() => {
      const all = document.querySelectorAll(":hover");
      const now = all.length > 0 ? desc(all[all.length - 1]) : "nothing";
      if (now !== hovered) {
        send(`hover ${hovered || "nothing"} -> ${now}`);
        hovered = now;
      }
    }, 40);
  });
}
