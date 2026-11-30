# Tad 1.0 release notes (draft)

The text for the GitHub release, and for the website's Release Notes (`doc/site/index.html`) once 1.0 has a date. Issue numbers link to GitHub there. #278 (the last row under the scroll bar) and #170 (Ubuntu 22.04) can be added once they're checked on real machines.

---

Tad 1.0 is the biggest release since Tad began in 2017. It has a new interface around a new grid. Pivots now go across the top as well as down the side. Calculated columns and colors by value are new, Tad opens more kinds of data, and it runs on DuckDB 2.

## What's new

- **A new interface.** The View settings sidebar lists every column, with boxes to show it, pivot by it and sort by it. Above the list, **Pivot and Sort** shows the row pivots, the column pivots and the sort order: drag columns there, and drag them again to change their order. Expand a column in the list (›) for its settings, such as its format, aggregation and colors. To change a setting for several columns at once, select them first. In the table, each column's header has a menu (▾, or right-click).
- **A new grid**, built for Tad. It scrolls smoothly through millions of rows and sizes columns to their contents. It shows a cut-off cell's whole text in a tooltip. Selected rows are tinted across the table. **Edit › Copy with Headers** copies the selection with its column names.
- **Pivot columns as well as rows.** Pivot columns by Year, say, and each year gets a column of its own across the top, as in a spreadsheet's pivot table, with a total. The columns under **Values**, such as Sales, are summed up for each year. A value can be shown as the change, or the % change, from the year before.
- **Calculated columns.** The formula bar takes a DuckDB expression, with suggestions, a check as you type and fixes for common mistakes. New column › in a header's menu has templates: date parts (year, quarter, month, weekday…), arithmetic with another column, ranges, text parts, and **Times this row appears**, for finding repeated rows. In a pivot, a ratio such as `Profit / Sales` can be aggregated **Of the totals**, `sum(Profit) / sum(Sales)`.
- **Colors by value.** Seven palettes, set for a column or for every column of a type. A column can be colored by another column's values, and sorted by its colors.
- **Light and dark mode.** Tad switches between them to match your system (#159).
- **The filter bar** below the table has a chip for each condition. A text column's values are listed with their counts. A number column's range is picked on a histogram. **Any column** searches every text column at once.
- **More ways to open data** (#277, #67, #248, #261, #200, #274, #85):
  - Every table of a DuckDB or SQLite file.
  - Dataset folders (Spark and Hive), globs, and several files at once as one table.
  - Data piped in: `some-command | tad`.
  - Files that aren't UTF-8 (read as Latin-1, #265).
- **Large files.** A 50-million-row CSV (5.9 GB) opens in 2.8 seconds on an M-series Mac with 64 GB. Files bigger than DuckDB's memory spill to disk (#156, #187).
- **Export the view as shown** (a pivot's rows, in order) or the filtered rows, as CSV or Parquet (#144).
- **Median and percentiles** (P75, P95, P99) as aggregations (#297). A **percent** number format.
- **View › Reload** (⌘R / Ctrl+R) reads a file again and keeps the view (#212).
- **A check for updates**, once a day, with a notice at the bottom of the window when there's a new version. Turn it off with **Check for Updates at Launch** in the Help menu (the Tad menu on macOS), or `TAD_NO_UPDATE_CHECK=1`.
- **A new Quick Start** (Help › Quick Start Guide).
- **Packages:** ARM builds for Windows and Linux: an installer, a `.deb`, an `.rpm` and a `.tar.bz2` (#303). A portable Windows build (#76), and a redrawn Mac icon (#282).

## Before you upgrade

- **Tad 1.0 needs macOS 13 Ventura (from 2022) or later.** To see which version you have, choose **Apple menu › About This Mac**. On macOS 10.15 to 12, keep using Tad 0.14. Its **Check for Updates** offers 1.0 there, which won't open: answer No. If 1.0 is already installed, download Tad 0.14.0 from [its release page](https://github.com/antonycourtney/tad/releases/tag/v0.14.0) and drag it to Applications, replacing 1.0.
- **The Linux package is now `tadviewer`** (`tadviewer_1.0.0_amd64.deb`, `tadviewer-1.0.0.x86_64.rpm`, and for ARM `tadviewer_1.0.0_arm64.deb`, `tadviewer-1.0.0.aarch64.rpm`). Installing it replaces 0.14's `tad` package. The command is still `tad` (#250).
- **Views saved by 1.0 can't be opened by 0.14** or earlier, which use an older file format. 1.0 opens views saved by every earlier version, and warns about a file from a newer one.
- **The Rec column is now Row count**, and is hidden when a table opens. Show it from the column list. Saved views that use Rec get Row count, and a table's own column named Rec, Rows or Row count is just one of its columns (#9).
- **Filters and NULL:** "is not one of" and "doesn't contain" now keep rows where the column has no value, with a box to drop them. Before, they dropped those rows without saying so.
- **Comparing text alphabetically** (<, ≤, >, ≥) is no longer offered. Saved views that use it filter as before, and show the condition as a chip that can be removed but not edited.
- **Numbers follow your region's separators** (4.351,32 in Brazil, for example) (#175).
- **Shift-click on a column header selects columns.** Sorting by more than one column is on the Sort shelf.
- **For code that uses aggtree:** its internal columns are now named `_tad_…` (`_tad_depth`, `_tad_pivot`), so a table's own `_depth` or `_pivot` keeps its values (#292). `isInternalColumn` tells them apart.

## Fixed

- **Opening files:** column names that are SQL keywords or need quoting (#260); no download of DuckDB's httpfs at startup, so Tad opens behind a corporate proxy (#210); rows with extra fields (#119, #117); a folder named `key=value` no longer retypes a single file's columns (#286); newer DuckDB database files, brotli and lz4 Parquet, decimals, structs and lists (#219, #302, #249, #242, #273, #111, #139, #174, #189, #246).
- **Errors:** a file that doesn't open offers Retry or Close Window, and says why (#305, #265). Fixed an EPIPE error (#279), and a crash or hang when quitting during a query.
- **Values:** timestamps keep their micro- and nanoseconds (#221). Pivot labels use the column's format (#268). Filtering on decimals works (#130).
- **The grid and controls:** a search in the column list (#23), columns that keep their place when shown again (#44), widths from the formatted values and the headers (#45, #194), group counts in the pivot column (#98), ⌘A and ⌘C (#127), long column names (#128), and histograms (#271). A change now interrupts a query that's out of date, instead of waiting behind it (#116, #132).
- **Starting Tad:** options meant for Electron, such as `--no-sandbox`, no longer stop Tad with its usage message. A second `tad data.csv` while Tad runs opens the file in the folder it was typed in. A file named on the command line that can't be opened says so; before, nothing happened. On Linux, file managers offer Tad for CSV, TSV, Parquet, SQLite, DuckDB and `.tad` files, and the files they hand it open.
- **The app:** one copy of Tad on macOS (#129), the Quick Start opening twice (#227), Hide and Services in the Tad menu (#122), About and Check for Updates on Windows and Linux (#72, #258), Help › Report a Problem opening GitHub issues (#63), and the portable Windows build offering a new version's download, as it can't install one. Dates and timestamps export to CSV as dates, not numbers (#217).
