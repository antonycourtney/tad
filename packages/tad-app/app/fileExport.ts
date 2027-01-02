import * as reltab from "reltab";
import { BrowserWindow, dialog } from "electron";
import { DbDataSource } from "reltab";
import { ExportColumn, ExportFormat, ParquetExportOptions } from "tadviewer";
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
  source: DbDataSource,
  exportFormat: ExportFormat,
  exportPath: string,
  filterRowCount: number,
  query: reltab.QueryExp,
  parquetExportOptions: ParquetExportOptions,
  columns?: ExportColumn[]
) => {
  if (exportFormat === "csv") {
    return copyTo(win, source, exportPath, query, "FORMAT csv, HEADER true", columns);
  } else if (exportFormat === "parquet") {
    return exportParquet(win, source, exportPath, query, parquetExportOptions, columns);
  } else {
    console.error("Unsupported export format: ", exportFormat);
  }
};

const quoteIdent = (s: string): string => '"' + s.replace(/"/g, '""') + '"';
const sqlString = (s: string): string => "'" + s.replace(/'/g, "''") + "'";

const PARQUET_COMPRESSIONS = ["snappy", "zstd", "gzip", "lz4", "brotli", "uncompressed"];

/**
 * Write a query's rows to a file with DuckDB's COPY (#217), in the database
 * of the view's own data source (an S3 connection has its own): the columns
 * under their display names (made unique), the path quoted. With `columns`
 * (the view as shown, #144), those columns, in that order, by those names;
 * a pivot's column only on rows at least its depth.
 */
const copyTo = async (
  win: BrowserWindow,
  appRtc: DbDataSource,
  saveFilename: string,
  query: reltab.QueryExp,
  formatOptions: string,
  columns?: ExportColumn[]
) => {
  const exportPathBaseName = path.basename(saveFilename);
  win.webContents.send("open-export-progress-dialog", {
    openState: true,
    exportPathBaseName,
    exportPercent: 0,
  });
  try {
    const schema = await appRtc.getSchema(query);
    const baseQuery = await appRtc.getSqlForQuery(query);
    const used = new Set<string>();
    const unique = (base: string) => {
      let name = base;
      for (let i = 2; used.has(name.toLowerCase()); i++) {
        name = `${base} (${i})`;
      }
      used.add(name.toLowerCase());
      return name;
    };
    const specs: ExportColumn[] =
      columns ?? schema.columns.map((cid) => ({ id: cid, name: schema.displayName(cid) || cid }));
    const selectCols = specs
      .filter((c) => schema.columns.includes(c.id))
      .map((c) => {
        const value =
          c.minDepth != null
            ? `CASE WHEN "_tad_depth" >= ${Number(c.minDepth)} THEN ${quoteIdent(c.id)} END`
            : quoteIdent(c.id);
        return `${value} AS ${quoteIdent(unique(c.name || c.id))}`;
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
  source: DbDataSource,
  saveFilename: string,
  query: reltab.QueryExp,
  parquetExportOptions: ParquetExportOptions,
  columns?: ExportColumn[]
) => {
  const requested = String(parquetExportOptions.compression ?? "snappy").toLowerCase();
  const compression = PARQUET_COMPRESSIONS.includes(requested) ? requested : "snappy";
  return copyTo(win, source, saveFilename, query, `FORMAT parquet, COMPRESSION ${compression}`, columns);
};
