/*
 * The data sources kept in Data sources from one session to the next: the
 * S3 connections added with its "+" (an AWS profile's buckets, or a bucket or
 * folder: see reltab-fs's s3connection.ts). They're kept in
 * data-sources.json, in Tad's settings folder. The first time, there's an
 * S3 connection for the AWS credentials Tad was started with (AWS_PROFILE,
 * or AWS_ACCESS_KEY_ID), if any.
 */
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import log from "electron-log/main";
import fs from "fs";
import path from "path";
import * as reltab from "reltab";
import { DataSourceId, DataSourcePath } from "reltab";
import * as reltabFS from "reltab-fs";

const storePath = (): string => path.join(app.getPath("userData"), "data-sources.json");

const sameSource = (a: DataSourceId, b: DataSourceId): boolean =>
  a.providerName === b.providerName && a.resourceId === b.resourceId;

const isSourceId = (x: any): x is DataSourceId =>
  x != null && typeof x.providerName === "string" && typeof x.resourceId === "string";

interface Store {
  /** The sources kept in Data sources. */
  sources: DataSourceId[];
  /** The buckets that saved views may read, each with the AWS profile (see mayOpenSavedView). */
  trusted: string[];
}

/** What's kept, or null before there's a file of it. */
const readStore = (): Store | null => {
  try {
    const store = JSON.parse(fs.readFileSync(storePath(), "utf8"));
    return {
      // (S3 connections are the only ones added with "+" so far.)
      sources: Array.isArray(store?.sources)
        ? store.sources.filter((x: unknown) => isSourceId(x) && x.providerName === "s3")
        : [],
      trusted: Array.isArray(store?.trusted) ? store.trusted.filter((x: unknown) => typeof x === "string") : [],
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    log.warn("couldn't read the kept data sources: ", err);
    return { sources: [], trusted: [] };
  }
};

/** Changes what's kept. */
const updateStore = (change: Partial<Store>): void => {
  const store = { sources: [], trusted: [], ...readStore(), ...change };
  const file = storePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // (written whole, then renamed, so that it's never half written)
  fs.writeFileSync(file + ".tmp", JSON.stringify({ version: 1, ...store }, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
};

const readSources = (): DataSourceId[] => readStore()?.sources ?? [];

/** The first time: Amazon S3 for the credentials Tad was started with, if any. */
const initialSources = (): DataSourceId[] => {
  if (process.env.AWS_PROFILE) {
    return [reltabFS.s3ConnectionId({ profile: process.env.AWS_PROFILE })];
  }
  if (process.env.AWS_ACCESS_KEY_ID) {
    return [reltabFS.s3ConnectionId({})];
  }
  return [];
};

/** Adds the kept data sources to Data sources (at startup). */
export const openSavedSources = async (): Promise<void> => {
  let sources = readStore()?.sources;
  if (sources === undefined) {
    sources = initialSources();
    // (None yet: look again next time, when Tad may be started with some.)
    if (sources.length > 0) {
      try {
        updateStore({ sources });
      } catch (err) {
        log.warn("couldn't keep the data sources: ", err);
      }
    }
  }
  for (const sourceId of sources) {
    try {
      await reltab.getConnection(sourceId);
    } catch (err) {
      log.warn("couldn't add a kept data source: ", sourceId, err);
    }
  }
};

const placeKey = ({ profile, bucket }: reltabFS.S3Place): string => JSON.stringify([profile ?? null, bucket]);

/** Saved views may read what this path does, without asking: it's from a view saved here, or one that was allowed. */
export const trustSavedView = (dsPath: DataSourcePath): void => {
  const trusted = readStore()?.trusted ?? [];
  const added = reltabFS.s3PlacesOf(dsPath).map(placeKey).filter((k) => !trusted.includes(k));
  if (added.length > 0) {
    try {
      updateStore({ trusted: trusted.concat(added) });
    } catch (err) {
      log.warn("couldn't keep the buckets that saved views may read: ", err);
    }
  }
};

/**
 * Whether to open a saved view that reads S3. A .tad file says which bucket,
 * and which AWS profile, and it may come from someone else: so the first time
 * a saved view reads a bucket with a profile, ask.
 */
const mayOpenSavedView = async (win: BrowserWindow | null, name: string, dsPath: DataSourcePath): Promise<boolean> => {
  const store = readStore();
  const known = new Set(store?.trusted ?? []);
  for (const { resourceId } of store?.sources ?? []) {
    // (A connection to one bucket, not to all that a profile can list.)
    try {
      reltabFS
        .s3PlacesOf({ sourceId: { providerName: "s3", resourceId }, path: ["."] })
        .filter((p) => p.bucket !== "")
        .forEach((p) => known.add(placeKey(p)));
    } catch (err) {
      log.warn("not an S3 connection: ", resourceId, err);
    }
  }
  const asks = reltabFS.s3PlacesOf(dsPath).filter((p) => !known.has(placeKey(p)));
  if (asks.length === 0) {
    return true;
  }
  const buckets = asks.map((p) => (p.bucket === "" ? "your list of buckets" : `the bucket ${p.bucket}`)).join(" and ");
  const profile = asks[0].profile ?? process.env.AWS_PROFILE;
  const question = {
    message: `Open ${name}?`,
    detail:
      `This saved view reads ${buckets} in Amazon S3, with ` +
      (profile ? `your AWS profile ${profile}` : "your AWS credentials, if you have any") +
      ". Open it only if you trust where the file came from.",
  };
  let yes: boolean;
  if (process.env.TAD_TEST_HOOKS === "1") {
    // UI tests can't answer a native dialog: they set the answer, and read the question.
    const g = global as any;
    g.__tadQuestions = [...(g.__tadQuestions ?? []), question];
    yes = process.env.TAD_TEST_ANSWER === "yes";
  } else {
    const options = { type: "question" as const, buttons: ["Open", "Cancel"], defaultId: 1, cancelId: 1, ...question };
    const { response } = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
    yes = response === 0;
  }
  if (yes) {
    trustSavedView(dsPath);
  }
  return yes;
};

/** The source removed last, and where it was among those kept and those listed (-1: it wasn't). */
let removed: { sourceId: DataSourceId; keptAt: number; listedAt: number } | null = null;

const errorText = (err: unknown): string => String((err as any)?.message ?? err);

/** What Data sources asks of the main process (see DataSourceHost in tadviewer). */
export const registerSavedSourceHandlers = (): void => {
  ipcMain.handle("mayOpenSavedView", (event, name: string, dsPath: DataSourcePath) =>
    mayOpenSavedView(BrowserWindow.fromWebContents(event.sender), name, dsPath)
  );

  ipcMain.handle("awsProfiles", async () => {
    try {
      const profiles = await reltabFS.awsProfiles();
      return {
        profiles: profiles.map((p) => ({
          name: p.name,
          detail: reltabFS.describeAwsProfile(p),
          hasCredentials: p.kind !== "other",
        })),
      };
    } catch (err) {
      return { profiles: [], error: errorText(err) };
    }
  });

  ipcMain.handle("addS3Connection", async (_event, spec: { profile?: string; path?: string }) => {
    try {
      const sourceId = reltabFS.s3ConnectionId({ profile: spec?.profile || undefined, path: spec?.path });
      await reltab.listConnection(sourceId);
      const sources = readSources();
      if (!sources.some((s) => sameSource(s, sourceId))) {
        updateStore({ sources: sources.concat([sourceId]) });
      }
      return { sourceId };
    } catch (err) {
      return { error: errorText(err) };
    }
  });

  ipcMain.handle("removeDataSource", async (_event, sourceId: unknown) => {
    if (!isSourceId(sourceId)) {
      return;
    }
    const sources = readSources();
    const keptAt = sources.findIndex((s) => sameSource(s, sourceId));
    if (keptAt >= 0) {
      updateStore({ sources: sources.filter((s) => !sameSource(s, sourceId)) });
    }
    removed = { sourceId, keptAt, listedAt: reltab.unlistConnection(sourceId) };
  });

  // Undo: the source removed last goes back where it was.
  ipcMain.handle("restoreDataSource", async () => {
    if (removed === null) {
      return;
    }
    const { sourceId, keptAt, listedAt } = removed;
    removed = null;
    const sources = readSources();
    if (keptAt >= 0 && !sources.some((s) => sameSource(s, sourceId))) {
      sources.splice(keptAt, 0, sourceId);
      updateStore({ sources });
    }
    await reltab.listConnection(sourceId, listedAt >= 0 ? listedAt : undefined);
  });
};
