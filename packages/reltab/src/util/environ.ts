/**
 *
 * A snapshot of the "environ" npm module from:
 * https://github.com/kjs3/environ/blob/master/src/index.ts
 *
 * Copied here because there are issues with the source map in the packaged
 * npm module; replace with the original module if/when this is fixed.
 */
declare const Deno: any;
declare const process: any;
declare const navigator: any;

export function isBrowser(): boolean {
  return hasWindow() && hasDocument();
}

// TODO: figure out how to test this
export function isWebWorker(): boolean {
  return false; // 🤷‍♂️
}

export function isNode(): boolean {
  return hasGlobal();
}

export function isElectron(): boolean {
  // https://github.com/electron/electron/issues/2288#issuecomment-611231970
  return isElectronMain() || isElectronRenderer();
}

// TODO: figure out how to test this
export function isElectronMain(): boolean {
  try {
    return Object.keys(process.versions).some((key) => key === "electron");
  } catch (e) {
    return false;
  }
}

export function isElectronRenderer(): boolean {
  try {
    return /electron/i.test(navigator.userAgent);
  } catch (e) {
    return false;
  }
}

export function isDeno(): boolean {
  try {
    return typeof Deno === "object" && !!Deno.pid;
  } catch (e) {
    return false;
  }
}

export function isJsDom(): boolean {
  // https://github.com/jsdom/jsdom/issues/1537#issuecomment-229405327
  try {
    return hasWindow() && navigator.userAgent.includes("jsdom");
  } catch (e) {
    return false;
  }
}

// (Read as properties of globalThis, so that a bundler doesn't replace
// `global`, and without new Function, which a page's Content-Security-Policy
// may not allow.)
function hasGlobal() {
  return (globalThis as any).global === globalThis;
}

function hasWindow() {
  return (globalThis as any).window === globalThis;
}

function hasDocument() {
  return (globalThis as any).document !== undefined;
}
