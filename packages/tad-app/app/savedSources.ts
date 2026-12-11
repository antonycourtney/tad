/*
 * The data sources kept in Data sources from one session to the next: the
 * S3 connections (an AWS profile's buckets, or a bucket or folder: see
 * reltab-fs's s3connection.ts) and local folders added with its "+". They're
 * kept in
 * data-sources.json, in Tad's settings folder. The first time, there's an
 * S3 connection for the AWS credentials Tad was started with (AWS_PROFILE,
 * or AWS_ACCESS_KEY_ID), if any.
 */
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import log from "electron-log/main";
import fs from "fs";
import os from "os";
import path from "path";
import * as reltab from "reltab";
import { DataSourceId } from "reltab";
import * as reltabFS from "reltab-fs";

const storePath = (): string => path.join(app.getPath("userData"), "data-sources.json");

const sameSource = (a: DataSourceId, b: DataSourceId): boolean =>
  a.providerName === b.providerName && a.resourceId === b.resourceId;

const isSourceId = (x: any): x is DataSourceId =>
  x != null && typeof x.providerName === "string" && typeof x.resourceId === "string";

/** The kept sources, or null before there's a file of them. */
const readSources = (): DataSourceId[] | null => {
  try {
    const store = JSON.parse(fs.readFileSync(storePath(), "utf8"));
    return Array.isArray(store?.sources) ? store.sources.filter(isSourceId) : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    log.warn("couldn't read the kept data sources: ", err);
    return [];
  }
};

const writeSources = (sources: DataSourceId[]): void => {
  const file = storePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // (written whole, then renamed, so that it's never half written)
  fs.writeFileSync(file + ".tmp", JSON.stringify({ version: 1, sources }, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
};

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
  let sources = readSources();
  if (sources === null) {
    sources = initialSources();
    try {
      writeSources(sources);
    } catch (err) {
      log.warn("couldn't keep the data sources: ", err);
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

const errorText = (err: unknown): string => String((err as any)?.message ?? err);

/** What Data sources asks of the main process (see DataSourceHost in tadviewer). */
export const registerSavedSourceHandlers = (): void => {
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
      await reltab.getConnection(sourceId);
      const sources = readSources() ?? [];
      if (!sources.some((s) => sameSource(s, sourceId))) {
        writeSources(sources.concat([sourceId]));
      }
      return { sourceId };
    } catch (err) {
      return { error: errorText(err) };
    }
  });

  ipcMain.handle("addLocalFolder", async (_event, typed: unknown) => {
    try {
      let folder = String(typed ?? "").trim();
      if (folder === "~" || folder.startsWith("~/")) {
        folder = path.join(os.homedir(), folder.slice(1));
      }
      if (!path.isAbsolute(folder)) {
        throw new Error(`"${typed}" isn't a folder's full path (such as ~/data or /Users/me/data).`);
      }
      let stats: fs.Stats;
      try {
        folder = await fs.promises.realpath(folder);
        stats = await fs.promises.stat(folder);
      } catch {
        throw new Error(`There's no folder at ${folder}.`);
      }
      if (!stats.isDirectory()) {
        throw new Error(`${folder} is a file, not a folder: open it with File › Open.`);
      }
      const sourceId: DataSourceId = { providerName: "localfs", resourceId: folder };
      await reltab.getConnection(sourceId);
      const sources = readSources() ?? [];
      if (!sources.some((s) => sameSource(s, sourceId))) {
        writeSources(sources.concat([sourceId]));
      }
      return { sourceId };
    } catch (err) {
      return { error: errorText(err) };
    }
  });

  ipcMain.handle("chooseFolder", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = { properties: ["openDirectory"], buttonLabel: "Add" };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return res.canceled ? undefined : res.filePaths[0];
  });

  ipcMain.handle("removeDataSource", async (_event, sourceId: unknown) => {
    if (!isSourceId(sourceId)) {
      return;
    }
    const sources = readSources();
    if (sources !== null && sources.some((s) => sameSource(s, sourceId))) {
      writeSources(sources.filter((s) => !sameSource(s, sourceId)));
    }
    await reltab.removeConnection(sourceId);
  });
};
