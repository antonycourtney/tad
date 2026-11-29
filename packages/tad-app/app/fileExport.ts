import * as reltab from "reltab";
import { BrowserWindow, dialog } from "electron";
import { DbDataSource } from "reltab";
import { ExportFormat, ParquetExportOptions } from "tadviewer";
import path from "path";

export const openExportBeginDialog = async (
  win: BrowserWindow,
  filterRowCount: number,
  query: reltab.QueryExp
) => {
  win.webContents.send("open-export-begin-dialog", {
    openState: true,
    filterRowCount,
  });
};

export const exportFile = async (
  win: BrowserWindow,
  exportFormat: ExportFormat,
  exportPath: string,
  filterRowCount: number,
  query: reltab.QueryExp,
  parquetExportOptions: ParquetExportOptions
) => {
  if (exportFormat === "csv") {
    return exportCSV(win, exportPath, filterRowCount, query);
  } else if (exportFormat === "parquet") {
    return exportParquet(win, exportPath, query, parquetExportOptions);
  } else {
    console.error("Unsupported export format: ", exportFormat);
  }
};

const quoteIdent = (s: string): string => '"' + s.replace(/"/g, '""') + '"';
const sqlString = (s: string): string => "'" + s.replace(/'/g, "''") + "'";

const PARQUET_COMPRESSIONS = ["snappy", "zstd", "gzip", "lz4", "brotli", "uncompressed"];

/**
 * Write a query's rows to a file with DuckDB's COPY (#217): the columns
 * under their display names (made unique), the path quoted.
 */
const copyTo = async (
  win: BrowserWindow,
  saveFilename: string,
  query: reltab.QueryExp,
  formatOptions: string
) => {
  const exportPathBaseName = path.basename(saveFilename);
  win.webContents.send("open-export-progress-dialog", {
    openState: true,
    exportPathBaseName,
    exportPercent: 0,
  });
  try {
    const appRtc = reltab.getExportConnection() as DbDataSource;
    const schema = await appRtc.getSchema(query);
    const baseQuery = await appRtc.getSqlForQuery(query);
    const used = new Set<string>();
    const selectCols = schema.columns.map((cid) => {
      const base = schema.displayName(cid) || cid;
      let name = base;
      for (let i = 2; used.has(name.toLowerCase()); i++) {
        name = `${base} (${i})`;
      }
      used.add(name.toLowerCase());
      return `${quoteIdent(cid)} AS ${quoteIdent(name)}`;
    });
    const copyQuery = `COPY (SELECT ${selectCols.join(", ")} FROM (${baseQuery})) TO ${sqlString(
      saveFilename
    )} (${formatOptions})`;
    await appRtc.db.runSqlQuery(copyQuery);
  } catch (rawErr) {
    const err = rawErr as Error;
    win.webContents.send("close-export-progress-dialog");
    dialog.showErrorBox("Error saving file: ", err.toString());
    return;
  }
  win.webContents.send("export-progress", {
    percentComplete: 1,
  });
};

const exportParquet = (
  win: BrowserWindow,
  saveFilename: string,
  query: reltab.QueryExp,
  parquetExportOptions: ParquetExportOptions
) => {
  const requested = String(parquetExportOptions.compression ?? "snappy").toLowerCase();
  const compression = PARQUET_COMPRESSIONS.includes(requested) ? requested : "snappy";
  return copyTo(win, saveFilename, query, `FORMAT parquet, COMPRESSION ${compression}`);
};

const exportCSV = (
  win: BrowserWindow,
  saveFilename: string,
  filterRowCount: number,
  query: reltab.QueryExp
) => copyTo(win, saveFilename, query, "FORMAT csv, HEADER true");
