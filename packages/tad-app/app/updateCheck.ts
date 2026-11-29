/*
 * The check for a new version at launch (doc/release-1.0.md, app §1): what
 * it decides, without Electron, so that it can be tested on its own. The
 * check itself is in updater.ts.
 */

/** How often Tad checks at launch: at most once a day. */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** The releases on GitHub. */
export const RELEASES_URL = "https://github.com/antonycourtney/tad/releases";

/** The latest release (not a pre-release), from GitHub's API. */
export const LATEST_RELEASE_API = "https://api.github.com/repos/antonycourtney/tad/releases/latest";

/** A release's page: its notes and downloads. */
export const releasePage = (version: string): string => `${RELEASES_URL}/tag/v${version}`;

/** What Tad keeps about the check, in update-check.json in its user data folder. */
export interface UpdateCheckSettings {
  /** Whether Tad checks at launch (Check for Updates at Launch). */
  checkAtLaunch: boolean;
  /** When it last checked (ms since 1970), or 0. */
  lastCheck: number;
}

export const DEFAULT_SETTINGS: UpdateCheckSettings = { checkAtLaunch: true, lastCheck: 0 };

/** The settings in a file's text; the defaults for what's missing or unreadable. */
export const parseSettings = (text: string | null): UpdateCheckSettings => {
  let obj: any = null;
  try {
    obj = text == null ? null : JSON.parse(text);
  } catch (e) {
    obj = null;
  }
  return {
    checkAtLaunch: typeof obj?.checkAtLaunch === "boolean" ? obj.checkAtLaunch : DEFAULT_SETTINGS.checkAtLaunch,
    lastCheck: typeof obj?.lastCheck === "number" && isFinite(obj.lastCheck) ? obj.lastCheck : 0,
  };
};

/**
 * Whether to check at this launch: unless it's turned off (in the menu, or
 * with TAD_NO_UPDATE_CHECK for managed machines), once a day. (A clock set
 * back counts as a day gone.)
 */
export const dueForCheck = (
  settings: UpdateCheckSettings,
  now: number,
  env: { [name: string]: string | undefined }
): boolean => {
  if (!settings.checkAtLaunch || (env.TAD_NO_UPDATE_CHECK ?? "") !== "") {
    return false;
  }
  return now < settings.lastCheck || now - settings.lastCheck >= CHECK_INTERVAL_MS;
};

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/** A release tag's version ("v1.0.1" → "1.0.1"), or null if it isn't one. */
export const tagVersion = (tag: unknown): string | null => {
  const m = typeof tag === "string" ? VERSION.exec(tag.trim()) : null;
  return m ? m[0].replace(/^v/, "") : null;
};

/**
 * Compare versions: negative if a is older than b. A pre-release comes
 * before its release (1.0.0-rc.1 < 1.0.0), and pre-releases compare by their
 * parts, numbers as numbers (rc.2 < rc.10).
 */
export const compareVersions = (a: string, b: string): number => {
  const pa = VERSION.exec(a.trim());
  const pb = VERSION.exec(b.trim());
  if (!pa || !pb) {
    return a.localeCompare(b);
  }
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) {
      return d;
    }
  }
  const ra = pa[4];
  const rb = pb[4];
  if (ra === undefined || rb === undefined) {
    return ra === rb ? 0 : ra === undefined ? 1 : -1;
  }
  const xa = ra.split(".");
  const xb = rb.split(".");
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined || xb[i] === undefined) {
      return xa[i] === undefined ? -1 : 1;
    }
    const na = /^\d+$/.test(xa[i]);
    const nb = /^\d+$/.test(xb[i]);
    const d = na && nb ? Number(xa[i]) - Number(xb[i]) : na !== nb ? (na ? -1 : 1) : xa[i].localeCompare(xb[i]);
    if (d !== 0) {
      return d;
    }
  }
  return 0;
};

/** The version of GitHub's latest release, if it's newer than the running one; otherwise null. */
export const newerRelease = (latestRelease: unknown, current: string): string | null => {
  const latest = tagVersion((latestRelease as any)?.tag_name);
  return latest !== null && compareVersions(latest, current) > 0 ? latest : null;
};
