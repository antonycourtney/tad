# GitHub issues: a review for the next release (2026-11-29)

There were 160 open issues and 4 open pull requests. Each was checked against master: the new UI, DuckDB 2.0.1 and Electron 45. Where an issue had a sample file or sample data, it was opened the way Tad opens it, with DuckDB 2.0.1.

**Done 2026-11-29:** the 92 issues in §7 were closed, each with a comment saying why (duplicates with "Duplicate of #N"). 68 issues remain open. The pull requests (§6) and the decisions (§8) haven't been acted on.

| Group | Issues | What to do |
|---|---|---|
| Packaging and distribution | 11 | Most of it belongs in the next release (§1) |
| Bugs still on master | 13 | Fix before the release (§2) |
| Opening and importing files | 15 | Two clusters need a design pass (§3) |
| Features for the new UI | 19 | Requests still open (§4) |
| Website and docs | 3 | Refresh for the new UI (§5) |
| Closed: obsolete or answered | 36 | Obsolete, answered, or done (§7) |
| Closed: duplicates | 27 | Each points at the issue that stays open (§7) |
| Closed: fixed on master | 29 | Each comment says the fix is in the next release (§7) |
| For you to decide | 7 | Probably "not planned" (§8) |

The four pull requests are in §6.

## 1. Packaging and distribution

The 0.14.0 downloads so far:

| Asset | Downloads |
|---|---|
| Windows installer | 35,870 |
| macOS, Apple silicon (.dmg) | 20,178 |
| .deb | 7,942 |
| macOS, Intel (.dmg) | 6,933 |
| .rpm | 471 |
| .tar.bz2 | 278 |

Homebrew maintains its own cask (`brew install --cask tad`), so macOS is covered there too.

**Updates on Windows and Linux.** The Mac's update feed (`latest-mac.yml`) has been fetched 15,833 times, but Windows's (`latest.yml`) only 145 times. That suggests the Windows app doesn't check for updates on its own. Nor can Windows and Linux users see which version they're running, because About and Check for Updates are only in the Mac's Tad menu ([#72](https://github.com/antonycourtney/tad/issues/72), [#258](https://github.com/antonycourtney/tad/issues/258)).

**Recommended, in order:**
1. **Rename the Linux package to `tadviewer`** ([#250](https://github.com/antonycourtney/tad/issues/250), +8; duplicates [#193](https://github.com/antonycourtney/tad/issues/193) and [#228](https://github.com/antonycourtney/tad/issues/228)). The name matches the website, tadviewer.com. (Decided 2026-11-29; #250 suggested `tad-viewer`.)
   - Since Debian 12 and Ubuntu 22.04, those distributions ship an unrelated `tad` package (a JavaScript test runner, version 3.1) with a higher version number. `apt upgrade` replaces Tad with it.
   - `tadviewer` is free: no package has that name in Debian, Fedora, Flathub, or any repository Repology tracks (checked 2026-11-29).
   - electron-builder sets the name with `deb.packageName` and `rpm.packageName`.
   - **The upgrade from 0.14's `tad` package.** Both packages install `/opt/Tad`, so the new package should declare `Conflicts: tad (<< 1.0)` and `Replaces: tad (<< 1.0)`, through electron-builder's `fpm` option (`--conflicts`, `--replaces`).
     - That version range matches Tad's old package (0.x), not Debian's test runner (3.x), so apt removes the old Tad and leaves the test runner alone.
     - The rpm needs the same through `Obsoletes`. Check what fpm writes for each.
   - **The command stays `tad`.** Debian's test runner also installs `/usr/bin/tad`, so a machine with both gets whichever was installed last. That's rare enough to leave.
   - If electron-builder allows it, also move the install from `/opt/Tad` to a lowercase directory ([#176](https://github.com/antonycourtney/tad/issues/176)).
   - The npm package `tadviewer` (the viewer, if it's published for [#220](https://github.com/antonycourtney/tad/issues/220)) is a separate namespace, so the two names don't clash.
   - Others already package Tad under the name `tad`: Chocolatey and Scoop on Windows, `tad-bin` in Arch's AUR, and Homebrew's cask. Those don't need to change.
2. **Flatpak on Flathub** ([#226](https://github.com/antonycourtney/tad/issues/226), +2; duplicate [#262](https://github.com/antonycourtney/tad/issues/262)). It's the most requested Linux channel: one package for every distribution, with updates.
   - Flathub builds from a manifest in its own repository. Electron apps there usually repackage the release's Linux build on the Electron base app.
   - The Flatpak's ID can be `com.tadviewer.Tad`, to match the package name. Flathub verifies it through a file on tadviewer.com (`/.well-known/org.flathub.VerifiedApps.txt`). It's separate from electron-builder's `appId` (`com.antonycourtney.tad`), which should stay as it is. Changing it would make macOS and Windows treat the next release as a different app: on macOS for file associations and permissions; on Windows, the installer derives its uninstall entry from it.
   - It needs PNG icons ([#118](https://github.com/antonycourtney/tad/issues/118)), a desktop file and AppStream metadata.
   - electron-builder also has a `flatpak` target, for building one locally.
3. **openSUSE's rpm dependency** ([#259](https://github.com/antonycourtney/tad/issues/259)). The rpm requires `libuuid`, which openSUSE calls `libuuid1`. electron-builder's `rpm.depends` can replace the default list.
4. **A portable Windows build** ([#76](https://github.com/antonycourtney/tad/issues/76), +7; duplicate [#301](https://github.com/antonycourtney/tad/issues/301), +3), for users without admin rights. electron-builder has a `portable` target; a zip would also do.
5. **ARM builds** ([#303](https://github.com/antonycourtney/tad/issues/303)): an arm64 .deb and Windows on ARM. The Mac already has arm64 builds (`npm run dist` on macOS builds both Macs).
6. **About and Check for Updates on Windows and Linux** ([#72](https://github.com/antonycourtney/tad/issues/72), [#258](https://github.com/antonycourtney/tad/issues/258)), in the Help menu. Pull request [#138](https://github.com/antonycourtney/tad/issues/138) did this in 2019, but for a file that no longer exists.
7. **Icons.**
   - The Mac icon's rounded square fills its whole 1024-pixel canvas. Since macOS 11, icons sit inside a margin on Apple's grid, so Tad's looks bigger than its neighbours in the Dock ([#282](https://github.com/antonycourtney/tad/issues/282)). Redraw it on the grid.
   - Add PNG sizes for Linux ([#118](https://github.com/antonycourtney/tad/issues/118)). Flatpak needs them too.
8. **Publish the viewer on npm** ([#220](https://github.com/antonycourtney/tad/issues/220)). None of Tad's packages (`tadviewer`, `reltab`, `reltab-duckdb`, `aggtree`) is on npm.
   - That would let other tools embed the viewer: the request came from the Galaxy project.
   - It's also the first step towards a VS Code extension ([#218](https://github.com/antonycourtney/tad/issues/218)).
   - It's a lower priority than 1–7.

conda ([#206](https://github.com/antonycourtney/tad/issues/206)) and Homebrew on Linux ([#304](https://github.com/antonycourtney/tad/issues/304)) aren't recommended (§8).

## 2. Bugs still on master

| Issue | What happens | Fix | Size |
|---|---|---|---|
| [#277](https://github.com/antonycourtney/tad/issues/277) (+4) | **Tad can't open .sqlite files** (since 0.14). The desktop app sends them to a `sqlite` data source that it no longer registers: `reltab-sqlite` isn't one of its dependencies. | Open them through DuckDB's sqlite extension (`ATTACH … (TYPE sqlite)`). That also brings back their table list ([#67](https://github.com/antonycourtney/tad/issues/67)). | Small–medium |
| [#260](https://github.com/antonycourtney/tad/issues/260) | **File names go into SQL unquoted** (duplicates [#135](https://github.com/antonycourtney/tad/issues/135), [#154](https://github.com/antonycourtney/tad/issues/154), [#293](https://github.com/antonycourtney/tad/issues/293)). On DuckDB 2.0.1, `all.csv`, `where.csv` and `order.csv` fail with "syntax error at or near …". A path with an apostrophe breaks the quoted path. | Quote the table name as an identifier, and escape paths as string literals. Parquet export's `COPY` needs the same. | Small |
| [#292](https://github.com/antonycourtney/tad/issues/292) | **A column named `_id` shows row numbers.** The viewer stores each row's index as `_id` on the row, which overwrites the data. Other internal names (`_depth`, `_pivot`, `Rec`) have the same risk. | Keep internal fields in a namespace that no column name can use. | Small–medium |
| [#9](https://github.com/antonycourtney/tad/issues/9) (+3) | **The Rec column** (a 1 on every row) is added to every table and shown by default, and users take it for their data (duplicate [#288](https://github.com/antonycourtney/tad/issues/288), +2). | The pivot column now shows each group's count, so Rec doesn't need to be shown. Hide it by default, and name it so it can't clash with a column called Rec. This changes what users see, so it's your call. | Small |
| [#227](https://github.com/antonycourtney/tad/issues/227) | **Quick Start crashes the second time it's opened.** `quickStart.ts` registers its IPC handlers each time it opens the window, and Electron throws on the second registration. | Register them once. (The Quick Start's content also needs rewriting, §5.) | Small |
| [#210](https://github.com/antonycourtney/tad/issues/210) | **Every start runs `INSTALL httpfs` over the network** (duplicate [#196](https://github.com/antonycourtney/tad/issues/196)). Behind a proxy, or offline, opening a file waits for it to time out: a minute, in one report. | Load it only for `s3://` and `http(s)://` paths, or ship it with the app. | Small |
| [#129](https://github.com/antonycourtney/tad/issues/129) | **The `tad` command opens a new copy of the app each time** on the Mac, so the Dock fills with Tads. `tad.sh` passes `open -n`. | The app has a single-instance lock now, so drop `-n`. | Small |
| [#122](https://github.com/antonycourtney/tad/issues/122) | **⌘H doesn't hide Tad.** The Mac's Tad menu has only About, Check for Updates and Quit. | Add the standard Hide, Hide Others, Show All and Services items. | Small |
| [#63](https://github.com/antonycourtney/tad/issues/63) | **Help › Send Feedback / Bug Reports opens a `mailto:` link**, which opens unexpected mail apps on Windows. | Open the GitHub issues page. | Small |
| [#305](https://github.com/antonycourtney/tad/issues/305) | **An error in one window can close every window.** An uncaught exception in the main process shows an error and then quits the app. | Find which open errors take that path, and close only their window. | Small |
| [#217](https://github.com/antonycourtney/tad/issues/217) | **CSV export probably writes timestamps as numbers.** Rows are formatted in JavaScript on their way out. | Export with DuckDB's `COPY`, as Parquet export already does. That's faster too. | Small |
| [#146](https://github.com/antonycourtney/tad/issues/146) | On Linux, cancelling the first Open dialog leaves Tad running with no window. Needs checking. | | Small |
| [#279](https://github.com/antonycourtney/tad/issues/279) | On Linux Mint, opening a CSV by double-click shows "write EPIPE", probably from logging to a closed stdout. Needs checking. | | Small |

## 3. Opening and importing files

**What the DuckDB upgrade fixed.** Each issue's sample was opened as Tad opens it, with `read_csv_auto` on DuckDB 2.0.1. The header and the types now come out right for:
- [#68](https://github.com/antonycourtney/tad/issues/68), [#111](https://github.com/antonycourtney/tad/issues/111), [#139](https://github.com/antonycourtney/tad/issues/139), [#174](https://github.com/antonycourtney/tad/issues/174) and [#246](https://github.com/antonycourtney/tad/issues/246) (their samples);
- [#189](https://github.com/antonycourtney/tad/issues/189) (its real file);
- [#241](https://github.com/antonycourtney/tad/issues/241) (its attached file).

**Still wrong:**
- A row with extra fields makes the whole file one column ([#117](https://github.com/antonycourtney/tad/issues/117), [#119](https://github.com/antonycourtney/tad/issues/119)).
- "NA" makes a number column text ([#202](https://github.com/antonycourtney/tad/issues/202)).

**Recommended:**
- **Import options for CSV** ([#241](https://github.com/antonycourtney/tad/issues/241), +2, kept open as the umbrella).
  - **Duplicates to close into it:** [#107](https://github.com/antonycourtney/tad/issues/107), [#113](https://github.com/antonycourtney/tad/issues/113), [#117](https://github.com/antonycourtney/tad/issues/117), [#119](https://github.com/antonycourtney/tad/issues/119), [#168](https://github.com/antonycourtney/tad/issues/168), [#201](https://github.com/antonycourtney/tad/issues/201), [#202](https://github.com/antonycourtney/tad/issues/202), [#236](https://github.com/antonycourtney/tad/issues/236) and [#252](https://github.com/antonycourtney/tad/issues/252), plus the quote-character half of [#285](https://github.com/antonycourtney/tad/issues/285).
  - **The options:** whether there's a header row, the delimiter, quote and escape characters, lines to skip, the encoding, NULL strings (such as NA), rows with extra fields, and skipping bad lines. Each one is a `read_csv` parameter.
  - **Where:** when an import fails, next to DuckDB's error message ([#265](https://github.com/antonycourtney/tad/issues/265)), and from the data sources panel.
  - It needs a design pass and a mock-up board. Medium.
- **Column types** ([#70](https://github.com/antonycourtney/tad/issues/70), +3; duplicates [#18](https://github.com/antonycourtney/tad/issues/18) and [#136](https://github.com/antonycourtney/tad/issues/136)): choose a column's type, such as text to keep the leading zeros in IDs and phone numbers. Medium. It's part of the same design.
- **Error messages** ([#265](https://github.com/antonycourtney/tad/issues/265)): say why a file didn't open (a bad encoding, a bad line) in the window, not just in the log.
- **File types** ([#299](https://github.com/antonycourtney/tad/issues/299); duplicates [#114](https://github.com/antonycourtney/tad/issues/114), [#211](https://github.com/antonycourtney/tad/issues/211), [#276](https://github.com/antonycourtney/tad/issues/276)): recognise Parquet by its contents (Parquet files start with `PAR1`), accept `.pq` and `.parq`, and add "All files" to the Open dialog. Small.
- **Several Parquet files as one table** ([#261](https://github.com/antonycourtney/tad/issues/261); duplicates [#200](https://github.com/antonycourtney/tad/issues/200), [#274](https://github.com/antonycourtney/tad/issues/274)): a directory, a glob, or a Spark-style `x.parquet` folder, using `read_parquet`'s list and glob forms. Medium.
  - [#197](https://github.com/antonycourtney/tad/issues/197) (a directory's files aren't listed) needs checking in the new data sources panel.
- **New formats:** JSON and NDJSON ([#86](https://github.com/antonycourtney/tad/issues/86), +3) with `read_json`, and Excel ([#251](https://github.com/antonycourtney/tad/issues/251)) with DuckDB's excel extension. Small each.
- **Data from stdin** ([#85](https://github.com/antonycourtney/tad/issues/85), +8): `some-command | tad` saves stdin to a temporary file and opens that. Small.
- **Reload** ([#212](https://github.com/antonycourtney/tad/issues/212)): a Reload command that reads the file again. Also check that Tad doesn't keep the file locked on Windows. Small–medium.
- **DuckDB schemas** ([#248](https://github.com/antonycourtney/tad/issues/248)): a `.duckdb` file lists only the tables in its main schema (`PRAGMA show_tables`). List every schema's tables. Small.
- **Large files** ([#156](https://github.com/antonycourtney/tad/issues/156), [#187](https://github.com/antonycourtney/tad/issues/187)): measure the new release on 1–10 GB CSV and Parquet files, fix what breaks, and document the limits.
- **Lower priority:**
  - microsecond timestamps ([#221](https://github.com/antonycourtney/tad/issues/221));
  - the types of partition columns in hive-partitioned Parquet ([#286](https://github.com/antonycourtney/tad/issues/286)).

## 4. Features for the new UI

| Issue | Request | Now | Recommendation |
|---|---|---|---|
| [#159](https://github.com/antonycourtney/tad/issues/159) (+14) | Dark mode | The new UI has dark colours, but only under Blueprint's `bp4-dark` class, which nothing sets. | Follow the system's appearance, after phase 7 removes Blueprint. It needs a design pass. Medium. |
| [#144](https://github.com/antonycourtney/tad/issues/144) | Export what's on screen (duplicate [#190](https://github.com/antonycourtney/tad/issues/190), +3) | Export writes every column of the filtered rows. | Offer "the view as shown" (the shown columns, the pivot, column pivots) next to "the filtered rows". Medium. |
| [#92](https://github.com/antonycourtney/tad/issues/92) (+1) | Read long text (duplicate [#140](https://github.com/antonycourtney/tad/issues/140)) | Long values are cut off in the cell. | Show a cut-off cell's full value, in a tooltip or in a popover on double-click. Small. |
| [#232](https://github.com/antonycourtney/tad/issues/232) | Copy with headers | ⌘A then ⌘C copies tab-separated values, without the headers. | Add "Copy with headers". Small. |
| [#131](https://github.com/antonycourtney/tad/issues/131) | Filter on aggregates | Not possible: filters apply to the rows. | A `HAVING` filter. Medium; it goes with phase 6's formulas over aggregates. |
| [#185](https://github.com/antonycourtney/tad/issues/185) | `sum(a) / sum(b)` | Calculated columns are in. | This is phase 6's proposal 1. Close it when that's built. |
| [#297](https://github.com/antonycourtney/tad/issues/297) | Percentiles | The aggregations are Avg, Count, Min, Max, Sum, the single value (uniq) and Count distinct. | Add Median and percentiles. The "By rank" colour scale needs percentiles too. Small. |
| [#198](https://github.com/antonycourtney/tad/issues/198) (+1), [#285](https://github.com/antonycourtney/tad/issues/285), [#213](https://github.com/antonycourtney/tad/issues/213) | Search every column, regex filters, typed filters | Text filters match one column: begins with, ends with or contains, ignoring case. | Start with an "Any column contains" search in the filter bar. Small–medium. |
| [#175](https://github.com/antonycourtney/tad/issues/175) (+1) | Number formats from the locale | Numbers always use US separators. | Use the system's locale. Small–medium. |
| [#134](https://github.com/antonycourtney/tad/issues/134) | Line numbers | None. | Add the file's row number at import, as a hidden column. Small. [#65](https://github.com/antonycourtney/tad/issues/65) (a column's position) is lower priority. |
| [#300](https://github.com/antonycourtney/tad/issues/300) | Highlight rows | A click selects cells. | Highlight the focused row across the grid. Small. |
| [#268](https://github.com/antonycourtney/tad/issues/268) | Pivoting a real column | | Check that pivot labels use the column's format in the new UI. |

**Lower priority:**
- saved filters ([#287](https://github.com/antonycourtney/tad/issues/287));
- link text for URLs ([#264](https://github.com/antonycourtney/tad/issues/264));
- choosing fonts ([#298](https://github.com/antonycourtney/tad/issues/298));
- turning the web server's Snowflake and BigQuery sources on and off with environment variables ([#223](https://github.com/antonycourtney/tad/issues/223)).

## 5. Website and docs

- **The Quick Start describes the old UI** (the pivot icon, the sidebar). Rewrite it for the new UI and put it on the website ([#173](https://github.com/antonycourtney/tad/issues/173)).
- **The website** (`doc/site`):
  - new screenshots;
  - the navbar on phones ([#165](https://github.com/antonycourtney/tad/issues/165));
  - the MailChimp sign-up form ([#88](https://github.com/antonycourtney/tad/issues/88)): check that it still works, or remove it.
- **Document the large-file limits** ([#156](https://github.com/antonycourtney/tad/issues/156)), once they're measured (§3).

## 6. Pull requests

| Pull request | Recommendation |
|---|---|
| [#283](https://github.com/antonycourtney/tad/issues/283), JSON for objects and lists | Master already shows objects and lists as JSON in the new grid. Check a Parquet file with structs ([#273](https://github.com/antonycourtney/tad/issues/273)), then close this as superseded. |
| [#222](https://github.com/antonycourtney/tad/issues/222), timestamps as strings | Written for the old DuckDB driver. Close it, and keep [#221](https://github.com/antonycourtney/tad/issues/221) open. |
| [#138](https://github.com/antonycourtney/tad/issues/138), About on Windows | Changes `app/appMenu.js`, which no longer exists. Close it, and fix [#72](https://github.com/antonycourtney/tad/issues/72) instead. |
| [#231](https://github.com/antonycourtney/tad/issues/231), Dependabot: node-fetch in tadweb-server | Node has `fetch` built in now. Drop node-fetch from `testClient.ts` and close this. |

## 7. Issues closed (2026-11-29)

All 92 were closed on 2026-11-29. Each one's comment asks the reporter to reopen it if they still see the problem after upgrading.

### Obsolete or answered (36)

| Issue | Why |
|---|---|
| [#10](https://github.com/antonycourtney/tad/issues/10) | Flow prop types: the code is TypeScript now. |
| [#13](https://github.com/antonycourtney/tad/issues/13) | Reviving reltab-local: obsolete. |
| [#16](https://github.com/antonycourtney/tad/issues/16) | Date and time types: DuckDB reads them, and Tad formats them. |
| [#25](https://github.com/antonycourtney/tad/issues/25) | A query monitor window: `--show-queries` covers it. |
| [#27](https://github.com/antonycourtney/tad/issues/27) | A source view with a splitter: an idea for the old UI. |
| [#35](https://github.com/antonycourtney/tad/issues/35) | The sidebar's animation: that sidebar is gone. |
| [#42](https://github.com/antonycourtney/tad/issues/42) | A repro for `makeSingleInstance`: Tad uses `requestSingleInstanceLock` now. |
| [#68](https://github.com/antonycourtney/tad/issues/68) | A header with spaces in it: opens correctly (tested). |
| [#69](https://github.com/antonycourtney/tad/issues/69) | RPM builds: the releases include one (0.14.0 does). Flatpak is [#226](https://github.com/antonycourtney/tad/issues/226). |
| [#73](https://github.com/antonycourtney/tad/issues/73), [#124](https://github.com/antonycourtney/tad/issues/124) | Ubuntu 14.04 and Debian 8 with 2017 builds. |
| [#74](https://github.com/antonycourtney/tad/issues/74), [#91](https://github.com/antonycourtney/tad/issues/91), [#115](https://github.com/antonycourtney/tad/issues/115) | Import errors from the SQLite days: Tad imports with DuckDB now. |
| [#77](https://github.com/antonycourtney/tad/issues/77) | A .tad file that wouldn't load (2017, never reproduced). The .tad format has changed since. |
| [#80](https://github.com/antonycourtney/tad/issues/80) | Export the filtered rows: done (File › Export…, as CSV or Parquet). Exporting the pivot is [#144](https://github.com/antonycourtney/tad/issues/144). |
| [#90](https://github.com/antonycourtney/tad/issues/90) | Windows 10 and its temporary directory (2017). |
| [#95](https://github.com/antonycourtney/tad/issues/95) | Types guessed from the first rows: Tad retries a failed import with a full scan. |
| [#97](https://github.com/antonycourtney/tad/issues/97) | How Tad differs from Excel: answered. |
| [#125](https://github.com/antonycourtney/tad/issues/125) | Bigger text: View › Zoom In. Choosing the font is [#298](https://github.com/antonycourtney/tad/issues/298). |
| [#133](https://github.com/antonycourtney/tad/issues/133) | "Unknown operator: ENDS": "ends with" works now. |
| [#137](https://github.com/antonycourtney/tad/issues/137) | Zooming: View › Zoom In and Zoom Out. |
| [#141](https://github.com/antonycourtney/tad/issues/141) | The rpm on CentOS 7 (2020). CentOS 7 is past its end of life. |
| [#145](https://github.com/antonycourtney/tad/issues/145) | A crash when dragging in the old sort box. |
| [#148](https://github.com/antonycourtney/tad/issues/148) | Why ffmpeg: answered (Electron includes it). |
| [#149](https://github.com/antonycourtney/tad/issues/149) | An empty issue. |
| [#151](https://github.com/antonycourtney/tad/issues/151) | A CSV parse error from the 2020 parser, which DuckDB has replaced. |
| [#152](https://github.com/antonycourtney/tad/issues/152) | Building sqlite3 (2020): the desktop app no longer builds it. See `doc/building.md`. |
| [#158](https://github.com/antonycourtney/tad/issues/158) | Line endings: Tad reads all of them, and it's unclear what else was wanted. |
| [#160](https://github.com/antonycourtney/tad/issues/160) | Decimal places: Format › Custom sets them (and did in 0.14). |
| [#184](https://github.com/antonycourtney/tad/issues/184) | Ubuntu 18.04, past its end of life. |
| [#191](https://github.com/antonycourtney/tad/issues/191) | Export as Parquet: in 0.14. |
| [#214](https://github.com/antonycourtney/tad/issues/214) | Case-insensitive filters: text filters ignore case. |
| [#215](https://github.com/antonycourtney/tad/issues/215) | Settings from the command line: no reply to the question asked in 2023. |
| [#255](https://github.com/antonycourtney/tad/issues/255) | VSync lines in the log: harmless Chromium logging. |
| [#294](https://github.com/antonycourtney/tad/issues/294) | Python 3.12 and 3.13: no description. |

### Duplicates (27)

| Keep open | Close as its duplicates |
|---|---|
| [#250](https://github.com/antonycourtney/tad/issues/250) (the Linux package's name) | [#193](https://github.com/antonycourtney/tad/issues/193), [#228](https://github.com/antonycourtney/tad/issues/228) |
| [#226](https://github.com/antonycourtney/tad/issues/226) (Flatpak) | [#262](https://github.com/antonycourtney/tad/issues/262) |
| [#76](https://github.com/antonycourtney/tad/issues/76) (portable Windows build) | [#301](https://github.com/antonycourtney/tad/issues/301) |
| [#9](https://github.com/antonycourtney/tad/issues/9) (the Rec column) | [#288](https://github.com/antonycourtney/tad/issues/288) |
| [#260](https://github.com/antonycourtney/tad/issues/260) (file names in SQL) | [#135](https://github.com/antonycourtney/tad/issues/135), [#154](https://github.com/antonycourtney/tad/issues/154), [#293](https://github.com/antonycourtney/tad/issues/293) |
| [#70](https://github.com/antonycourtney/tad/issues/70) (column types) | [#18](https://github.com/antonycourtney/tad/issues/18), [#136](https://github.com/antonycourtney/tad/issues/136) |
| [#299](https://github.com/antonycourtney/tad/issues/299) (file types) | [#114](https://github.com/antonycourtney/tad/issues/114), [#211](https://github.com/antonycourtney/tad/issues/211), [#276](https://github.com/antonycourtney/tad/issues/276) |
| [#261](https://github.com/antonycourtney/tad/issues/261) (several Parquet files) | [#200](https://github.com/antonycourtney/tad/issues/200), [#274](https://github.com/antonycourtney/tad/issues/274) |
| [#210](https://github.com/antonycourtney/tad/issues/210) (httpfs at startup) | [#196](https://github.com/antonycourtney/tad/issues/196) |
| [#144](https://github.com/antonycourtney/tad/issues/144) (export the view) | [#190](https://github.com/antonycourtney/tad/issues/190) |
| [#92](https://github.com/antonycourtney/tad/issues/92) (long text) | [#140](https://github.com/antonycourtney/tad/issues/140) |
| [#241](https://github.com/antonycourtney/tad/issues/241) (import options) | [#107](https://github.com/antonycourtney/tad/issues/107), [#113](https://github.com/antonycourtney/tad/issues/113), [#117](https://github.com/antonycourtney/tad/issues/117), [#119](https://github.com/antonycourtney/tad/issues/119), [#168](https://github.com/antonycourtney/tad/issues/168), [#201](https://github.com/antonycourtney/tad/issues/201), [#202](https://github.com/antonycourtney/tad/issues/202), [#236](https://github.com/antonycourtney/tad/issues/236), [#252](https://github.com/antonycourtney/tad/issues/252) |

### Fixed on master, for the next release (29)

#130, #242, #249 and #273 were checked with DuckDB 2.0.1 before closing. #170 and #278 weren't checked.

- **Fixed by the new UI:**
  - [#23](https://github.com/antonycourtney/tad/issues/23) (a search in the column list)
  - [#34](https://github.com/antonycourtney/tad/issues/34) (the shelf chips' × buttons)
  - [#44](https://github.com/antonycourtney/tad/issues/44) (a column keeps its place when it's shown again)
  - [#45](https://github.com/antonycourtney/tad/issues/45) (column widths from the formatted values)
  - [#98](https://github.com/antonycourtney/tad/issues/98) (group counts in the pivot column)
  - [#127](https://github.com/antonycourtney/tad/issues/127) (⌘A and ⌘C)
  - [#128](https://github.com/antonycourtney/tad/issues/128) (long column names)
  - [#194](https://github.com/antonycourtney/tad/issues/194) (columns wide enough for their headers)
  - [#116](https://github.com/antonycourtney/tad/issues/116) and [#132](https://github.com/antonycourtney/tad/issues/132) (a change interrupts a stale query, so changes don't queue up behind each other)
  - [#171](https://github.com/antonycourtney/tad/issues/171) and [#183](https://github.com/antonycourtney/tad/issues/183) (copying and flicker in the old grid)
  - [#278](https://github.com/antonycourtney/tad/issues/278) (the last row under the scroll bar; check it)
  - [#271](https://github.com/antonycourtney/tad/issues/271) (histograms)
  - [#291](https://github.com/antonycourtney/tad/issues/291) (column pivots)
  - [#296](https://github.com/antonycourtney/tad/issues/296) (calculated columns)
- **Fixed by DuckDB 2.0.1:**
  - [#111](https://github.com/antonycourtney/tad/issues/111), [#139](https://github.com/antonycourtney/tad/issues/139), [#174](https://github.com/antonycourtney/tad/issues/174), [#189](https://github.com/antonycourtney/tad/issues/189) and [#246](https://github.com/antonycourtney/tad/issues/246) (tested)
  - [#219](https://github.com/antonycourtney/tad/issues/219) and [#302](https://github.com/antonycourtney/tad/issues/302) (newer DuckDB database files)
  - [#249](https://github.com/antonycourtney/tad/issues/249) (brotli and lz4 Parquet; check it)
  - [#242](https://github.com/antonycourtney/tad/issues/242) (decimal values; check it)
  - [#273](https://github.com/antonycourtney/tad/issues/273) (structs and lists; check it)
- **Other:**
  - [#130](https://github.com/antonycourtney/tad/issues/130) (filtering on decimals; check it)
  - [#170](https://github.com/antonycourtney/tad/issues/170) (Tad not appearing on Ubuntu 22.04; check it on Linux)
  - [#67](https://github.com/antonycourtney/tad/issues/67) (an SQLite file's tables, once [#277](https://github.com/antonycourtney/tad/issues/277) is fixed)

## 8. For you to decide

- **[#51](https://github.com/antonycourtney/tad/issues/51), editing CSVs** (+12). After exporting ([#80](https://github.com/antonycourtney/tad/issues/80), +23) and dark mode ([#159](https://github.com/antonycourtney/tad/issues/159), +14), it's the most voted-for request. But Tad is a viewer, and editing would change what it is. I'd close it as not planned, with that explanation.
- **[#218](https://github.com/antonycourtney/tad/issues/218), a VS Code extension.** Not for now. Publishing the viewer on npm ([#220](https://github.com/antonycourtney/tad/issues/220)) would be the first step.
- **[#206](https://github.com/antonycourtney/tad/issues/206) conda, and [#304](https://github.com/antonycourtney/tad/issues/304) Homebrew on Linux.** Flathub ([#226](https://github.com/antonycourtney/tad/issues/226)) covers Linux, and Homebrew's cask covers the Mac. I'd close them as not planned.
- **[#109](https://github.com/antonycourtney/tad/issues/109), 32-bit Windows.** I'd close it as not planned.
- **[#11](https://github.com/antonycourtney/tad/issues/11) (updating the pivot incrementally) and [#12](https://github.com/antonycourtney/tad/issues/12) (reltab allows a nested sort).** These are your own notes about the internals, from 2016 and 2017. Close them, or keep them as technical debt.

## 9. Progress (2026-11-29)

Work on the recommendations above, in order. Outdated pull requests closed: see §6. §8's decisions are postponed.

**Done:**
- **Opening files** (22f0405):
  - #260: SQL-keyword and quoted names;
  - #210: no httpfs install at startup;
  - #277 and #67: SQLite through DuckDB, with its tables;
  - #248: every schema of a DuckDB file;
  - #299: format sniffing, more extensions, All files;
  - #86: JSON;
  - #251: Excel;
  - #261, #200 and #274: dataset folders, globs and multi-select;
  - #119 and #117: rows with extra fields;
  - the backend for #241 and #70: `read_csv` options and types.
- **The app** (22f0405):
  - #305: Retry or Close Window on an open error;
  - #279: EPIPE;
  - #227: Quick Start twice;
  - #129: one copy on macOS;
  - #85: stdin;
  - #122: Hide and Services;
  - #72 and #258: About and Check for Updates off the Mac;
  - #63: Help opens GitHub issues;
  - #217: CSV export through `COPY`.
- tadweb-server drops node-fetch (8566760).
- Phase 7 (d537df5): the old UI, the old grids, Blueprint, SlickGrid, Glide, react-dnd, Less and Sass are gone.
- #292: internal columns are named `_tad_…`, so a table's own `_id`, `_depth` or `_pivot` keeps its values. The grid also stops treating every column that starts with `_` as internal: such a column now gets a header menu and can be dragged.
- #265:
  - A CSV that isn't UTF-8 is read again as Latin-1.
  - A table that doesn't open from the data sources panel says why in the window: "Couldn't open <name>", with the first paragraph of DuckDB's error.
  - A file that doesn't open at startup shows the same text in the Retry / Close Window dialog.
- #212: View › Reload (⌘R / Ctrl+R) reads the table again and keeps the view, its unsaved changes and its undo history. A file that changed is imported again.
- #156, #187: large files were measured. Tad's in-memory DuckDB now spills to the system's temp folder. Before, it tried `.tmp` in the working directory: `/` for an app opened from the Finder, so a CSV bigger than DuckDB's memory limit didn't open.
  - **Measured** on an M-series Mac with 64 GB, through reltab-duckdb as Tad opens files, using a 10-column table:

    | File | Opening | Count, first rows, sort, pivot, stats | Memory |
    |---|---|---|---|
    | CSV, 10M rows (1.2 GB) | 0.7 s | under 0.1 s each | 2.2 GB |
    | Parquet, 10M rows (0.45 GB) | instant (a view) | under 0.1 s each | 1.9 GB |
    | CSV, 50M rows (5.9 GB) | 2.8 s | under 0.3 s each | 7.7 GB |
    | Parquet, 50M rows (2.2 GB) | instant | under 0.4 s each | 3–4 GB |

  - **With a 2 GB memory limit**, the 5.9 GB CSV opens in 3.5 s, spilling to disk. Without a usable temp folder, it failed.
- #221: timestamps keep their micro- and nanoseconds (2024-05-01T12:00:00.123456Z). Values without them are unchanged.
- #286: a single file is read with `hive_partitioning=false`, so a folder named `date=2024-01-01` above it doesn't retype its `date` column. Folders and globs still get the partition columns.
- #268: pivot labels use the pivoted column's format. A real number's key is formatted as its cells are, so 0.30000000000000004 reads as they do. A date's key follows the column's date format.
- #297: Median, P75, P95 and P99 aggregations, for number columns. DuckDB uses `quantile_cont`; the other dialects use their own percentile functions.
- #232: Edit › Copy with Headers (⇧⌘C / Shift+Ctrl+C) copies the grid's selection with its columns' titles as the first line.
- #92: a cell whose text is cut off shows all of it in a tooltip when the pointer is over it. ⌘C copies a cell's whole value, as before.
- #300: the selection's rows are tinted across the grid, so a row can be followed while scrolling sideways. Clicking a cell and Shift-clicking selects several rows.
- #175: numbers use the system region's separators, such as 4.351,32 for pt-BR. The desktop app takes the region from `app.getSystemLocale()`, which follows the region's formats rather than the UI language. The web app uses the browser's locale.
- #198: "+ Filter" lists "Any column" first. Its chip keeps rows that contain some text in any text column, ignoring case. It is saved as a CONTAINS on each text column, joined by OR, and reads back as the same chip. The picker no longer lists the Rec column Tad adds.
- #144: File › Export… offers "Filtered rows" (as before: every column) or "The view as shown". The view as shown is the grid's rows in its order: a pivot's rows as they are open, with the totals row if shown. Its columns are the pivot's columns, the count of rows ("Rows"), then the grid's columns, a column pivot's under names such as "quantity in Country 00". A pivot column is blank on the rows above its level. Values are exported raw, not as formatted.
- #159: dark mode follows the system's appearance. `followSystemAppearance` (colorScheme.ts) sets `tad-dark` on the root element, which switches the colour tokens that were under Blueprint's `bp4-dark`. The page, the browser's own controls and the window's background before it paints follow too. Primary buttons get dark text on the dark mode's light blue.
- #223: the web server turns BigQuery and Snowflake on with `TAD_BIGQUERY=1` and `TAD_SNOWFLAKE=1`, as well as the `--bigquery` and `--snowflake` flags. Both are off by default.
- **Packaging** (electron-builder config):
  - #250: the Linux packages are named `tadviewer`, and so are their files (`tadviewer_<version>_amd64.deb`, `tadviewer-<version>.x86_64.rpm`). The .deb declares `Conflicts` and `Replaces: tad (<< 1.0)`, and the .rpm `Obsoletes: tad < 1.0`, so an upgrade replaces 0.14's `tad` package and leaves Debian's test runner (3.x) alone. The command stays `tad`. A .deb built locally showed the control fields. The website's .deb link needs the new name at the next release.
  - Their description has a summary line: "Viewer for CSV, Parquet and other tabular data".
  - #259: electron-builder 26 already writes `(libuuid or libuuid1)` in the rpm's dependencies, so openSUSE's name is covered.
  - #76: a portable Windows build (`Tad-<version>-portable.exe`) alongside the installer.
  - #282: the Mac icon is redrawn on Apple's grid: the artwork in an 824-pixel rounded square, centred on the 1024-pixel canvas, with a soft shadow Its source is `res/AppIcon.icns`, which the build copies to `buildRes/icon.icns` (at first only the copy was changed, so each build put the old icon back).
  - #118: PNG icons from 16 to 512 pixels (`buildRes/icons`), for Linux packages and packagers, in the same new shape.
  - Windows keeps its full-bleed icon (`buildRes/winIcon.png`, the old artwork).
  - #226: Flatpak files for a Flathub submission, in `packaging/flatpak`: a manifest that repackages the release's Linux tarball on the Electron base app, the launcher, a desktop entry and AppStream data, with the steps for each release and for submitting. **For you:** the submission, and the verification file on tadviewer.com. They weren't built here (that needs Linux).
- Docs and website:
  - #173: a new Quick Start, for the new UI: opening files, the column menu, View settings, filters, a pivot table walk-through, undo, saving and export, data sources, large files and the command line. One page serves the app (Help › Quick Start Guide) and the website (`doc/site/quickstart.html`, a copy made by `tools/copyQuickStart.js`). It has its own light and dark styles, without Bootstrap; Bootstrap, jQuery, clipboard.js and the glyph fonts are gone from the app's userdocs. A test opens it from the Help menu and its button opens the example.
  - The screenshots (the Quick Start's and the website's) come from `e2e/quickstart-shots.e2e.ts` (`QUICKSTART_SHOTS=1`), so they can be taken again when the UI changes.
  - #165: on phones the GitHub corner covered the menu button; it's hidden there, and the menu has a GitHub link instead. The menu also links to the Quick Start.
  - #88: the sign-up form now posts to MailChimp's own page in a new tab, without MailChimp's validation script (which Firefox's tracking protection blocks, and whose setup ran before jQuery loaded). **For you:** check with one sign-up that the list is still live.
  - #156: the Quick Start's "Large files" section gives the measured times and memory, and recommends Parquet for the largest tables.
  - The website's hero picture shows the new UI. "Help › Send Feedback" became "Help › Report a Problem or Suggest a Feature…".
  - **For you:** publishing the site. (Corrected 2026-11-29: tadviewer.com is served by Netlify, which publishes `doc/site` from master on every push. So the new Quick Start went live when it was pushed. GitHub Pages isn't used; its setting, `/docs`, is left over.) The site's Google Analytics tag is Universal Analytics, which Google shut down in 2023, so it no longer records anything.
- #220, ready for npm: `reltab`, `aggtree`, `reltab-duckdb`, `reltab-fs` and `tadviewer` each have a README, `files` (just `dist`), and repository and homepage fields. aggtree no longer lists `reltab-sqlite` as a peer. `doc/npm-publishing.md` has the order and the steps. **For you:** publishing, which needs your npm account.
- #9: the record count column, Rec, is hidden when a table opens. It's still in the column list, where it can be shown, and the pivot column's counts come from it. A table with its own column named Rec gets no record count column, so the two don't clash.
- #9, again (2026-11-29): the record count column is shown as "Row count". Its id is `__tad_row_count` (aggtree's `recordCountColumn`, not `_tad_`, as it's listed like the table's columns), so a table's own Rec, Rows or Row count is just a column, and still gets its row counts. A view saved with `Rec`, on a table without a Rec of its own, uses the row count there (`withRecordCountId`). Pivot exports name the column Row count, not Rows.

**Decided:**
- **#261:** instead of an "All N files" entry in every folder of the data sources panel, which cluttered it, dataset folders (a Spark `x.parquet/`, or Hive `key=value/` partitions) open as one table. The Open dialog's multi-select opens several files of one format as one table.
- **File associations:** none were added for `.json` or `.xlsx`, so Tad doesn't take over files that other apps open by default.
- **#9:** the column list's All box means the table's own columns: its "show all" leaves the row count hidden, and the "· N hidden" note doesn't count it. "Hide all" hides it too. Saved views keep the columns they show, the row count included. (Later the same day, Rec became Row count, with an id of its own: see above.)
- **#265:** a file that isn't UTF-8 is read as Latin-1 without asking: any bytes are valid Latin-1, and the usual culprit, Windows-1252, matches it for letters. The import options (#241) can offer other encodings.
- **#268:** an integer key is formatted only when its column has a format of its own, so a `year` pivot stays 2024, not 2,024. Two real keys that format alike (0.3 and 0.30000001) show the same label in separate rows, as in a spreadsheet's pivot table.
- **#297:** the percentiles are the issue's (P50 as Median, P75, P95, P99), interpolated. As with averages, an integer column's show as whole numbers under Automatic. They go after Avg in the menus: Sum, Avg, Median, Min, Max, P75, P95, P99, Count… The header menu wraps them onto three rows. The "By rank" colour scale doesn't use them yet.
- **#92:** a native tooltip rather than a popover on double-click. It needs no new control, and copying covers taking the text elsewhere. A popover with wrapping and a Copy button could come later if the tooltip isn't enough for very long text.
- **#300:** the tint follows the cell selection rather than adding a separate row selection. NULL and coloured cells keep their own backgrounds.
- **#175:** every number Tad formats follows the locale: cells, counts, the filter bar, histograms and the format editor. That includes counts the mock-up shows with US separators. The UI tests pin `TAD_NUMBER_LOCALE=en-US`.
- **#198:** a chip of the filter bar rather than a separate search box, which the mock-up doesn't have. It searches the text columns only, without DuckDB's full-text index. Numbers have ranges, and a CAST on every column would make every search scan them all. The columns are fixed when the chip is made, so a saved view searches the same columns.
- **#144:** the dialog's default stays "Filtered rows", so Export does what it did. A pivot's levels are separate columns rather than one indented label column, so the file can be sorted and filtered elsewhere.
- **#159:** the mock-up has no dark board, so the existing dark tokens are the design. Every surface was checked in dark screenshots: grid, sidebar, card, filter popover, header menu, dialog, data sources. There's no in-app switch. Tad follows the system, and embedded, the host page sets `tad-dark` itself.
- **#176, a lowercase install folder:** not done. electron-builder installs to `/opt/<productName>`, and `productName` applies to every platform, so `/opt/tadviewer` would also rename the Mac and Windows apps.
- **#303, ARM builds:** not done. A Linux arm64 package needs DuckDB's arm64 binding, which `npm ci` on an x64 agent doesn't install, so it needs an arm64 build agent (or a cross-install step) in CI. The same goes for Windows on ARM.
- **#292:** aggtree's names changed, so code outside Tad that read `_depth` or `_pivot` from aggtree's rows needs `_tad_depth` and `_tad_pivot`. `aggtree.isInternalColumn` tells the two kinds apart.

**#185, formulas over aggregates:** done as phase 6's proposal 1. A calculated column can be aggregated "Of the totals", so sum(a) / sum(b) works in pivots (doc/direct-plan.md). The commit's message closed it on GitHub (its "Closes #185" keyword), as the recommendation said to once it was built.

**Deferred:**
- #131, filtering on totals (a HAVING filter). Formulas over aggregates are in, but the filter needs a design: which pivot level it applies to, and how its chip differs from a row filter's.
- #134, line numbers. DuckDB gives a table's rows a `rowid` but a CSV no line numbers, and a Parquet view has neither. A line number would be a column added at import, hidden like Rec, with the same name-clash question. It needs a small design decision; left for later.
- #287 (saved filters), #264 (link text for URLs) and #298 (choosing fonts), the lower-priority features of §4: each needs a design the mock-up doesn't have (where saved filters live and how they're applied; where a URL column's link text comes from; a font setting, which Tad has no preferences window for). Left for a design pass. View › Zoom In covers bigger text meanwhile.

**Not verified:**
- #212, Windows file locking. A CSV is copied into DuckDB when it opens, so Tad shouldn't hold it open. A Parquet file is a view that DuckDB opens for each query. Neither was checked on Windows. Reloading by itself when the file changes (the issue's second half) wasn't built.
- #146: cancelling the first Open dialog on Linux. The current flow leaves an empty window, and closing it quits.
- #170 and #278: closed as fixed, but not checked.
