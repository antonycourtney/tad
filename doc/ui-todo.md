# View controls redesign: TODO and plan

This replaces the Blueprint UI around the grid with a new design:
- the sidebar's Order, Pivot, Sort, Aggregations and Format tabs
- the filter dialog
- the data sources panel

The design comes from a clickable mock-up reviewed on 2026-11-26 (a private artifact, not linked here). The aims:
- the data comes first: quiet, low-ink controls (Tufte)
- it stays fast to work with tables of many columns
- nothing the current UI can do is lost

**The mock-up is the visual spec:** labels, marks, sizes, colours and spacing come from it. Before a piece is called done, screenshots of the build are compared with the mock-up side by side. Any deliberate difference is listed under "Differences from the mock-up".

**How the work is done:** as for the grid (`doc/grid-todo.md`).
- Small commits go straight to master.
- Each one is checked first: build, then the unit tests, then the UI tests. Styling changes also get screenshots.
- CI builds every push.
- The new UI sits behind a switch until it can do everything the old one can. Then the old one is removed.
- tadweb-app uses the same components, so each step is also checked in a browser.

## Design decisions

### Sidebar

- **Activity bar:** switches between Data sources and View settings. Clicking the active button hides the sidebar.
- **Width:** 336px to start with. Drag the sidebar's right edge to change it (280–640px, and at most 60% of the window), or focus the edge and use the arrow keys, Home and End. A double-click goes back to 336px. Both panels share the width, and it's remembered (in localStorage).
- **Pivot and Sort shelves** at the top replace the Order, Pivot and Sort tabs.
  - Each shows its columns as chips, in order, joined by "›" (pivot) or "then" (sort). Drag a chip to reorder it, or click × to remove it. Drag a column from the list onto a shelf to add it there.
  - A sort chip's "asc"/"desc" button flips its direction.
  - Under the Pivot shelf, once there's a pivot: "Label leaf rows with" (today's Pivot Tree Leaf Level).
- **The column list** has one row per column, with a search box. A **Layout | Aggregation | Format** switch changes what each row shows.
  - A button beside the search box lists the columns A to Z instead of in the table's order. "Filter by column" in the filter bar has the same button; the two lists share the choice, which is remembered.
  - **Layout** is a small table: a Column · Show · Pivot · Sort header, then plain check boxes on each row. A box is empty when off and shows a mark when on: a tick, the column's place in the pivot, or its sort direction.
    - Pivot shows the column's position in the pivot.
    - Sort cycles ascending → descending → off. It shows the column's position when sorting by more than one column.
    - An "All" row shows a three-state Show toggle (all, some, none).
    - Drag a row to change the column order.
  - **Aggregation** gives each column a menu of its type's options, including None. A choice that differs from the type's default shows in blue.
  - **Format** lists the Integer, Real and Text defaults at the top, each with a sample value.
    - Each column shows a value from its own data, in the format it will be shown in.
    - A dot marks a column with its own format.
    - Clicking a default or a column opens the format editor.
- **Format editor** (a popover):
  - A preview of sample values.
  - Method: Auto, Full or Custom. Custom adds a decimal-places stepper and a scientific-notation switch. The 1,000s separator switch shows where it applies. Text formats have "Show URLs as links".
  - A default's editor says how many columns use it.
  - A column with its own format gets "Reset to the Real default" (or Integer, or Text).
- **Options:** column histograms and totals as top row.
- **Check boxes:** a ticked box is a pale blue tint with a dark blue mark, not solid blue. Switches are blue when on.

### Header menu

Hover a column header for its ▾ button, or right-click the header. The menu has:
- a title: the column's type mark, name and SQL type
- sort ascending, sort descending (✓ on the current one), and Clear sort when the view sorts by the column
- "Pivot by region", or Remove from pivot
- Filter… (opens the column's existing chip, or adds one); "Edit filter…" when the column has one
- Format…, with the column's format on the right ("Default", or for example "2 decimals")
- Hide column
- "In pivot rows, show": the aggregations as a row of buttons (Sum, Avg, Min, Max, Count, Uniq, None). Picking one leaves the menu open.

The header marks a filtered column with a blue funnel after its name, and a pivoted view's rows show their count of rows in the pivot column.

### Filter bar

The filter bar replaces the dialog and lives in the footer.
- Each condition is a chip. An **All/Any** switch appears once there are two.
- **+ Filter** always adds a new chip, so a column can have several conditions (contains "a" *or* contains "b").
- The footer also has Clear all and the row count.
- **Text columns** offer **Pick values | Match text**.
  - **Pick values:** a ticked value's rows are kept. A new filter starts with every value ticked.
  - Unticking a few makes the filter "all but these" (`NOT IN`). Unticking All and then ticking a few makes it "only these" (`IN`). The chip shows which one it is.
  - The two differ when the data changes: a new value is kept by "all but" and dropped by "only these".
  - The list shows the N most common values, each with a row count that takes the other filters into account. It says how many values there are in total.
  - The search covers every value, not just the listed ones. Ticked or unticked exceptions are always listed.
  - While searching, "All matching "x"" ticks or unticks every match.
  - **Match text:** contains, starts with, ends with, and the "doesn't" form of each. Case is ignored. It previews the matching values and the number of rows that pass.
- **Number columns** offer is between, is not between, is NULL and is not NULL.
  - Pick a range by clicking one histogram bar and then another, or by typing a min and max.
  - Setting min and max to the same value gives = (or ≠ for "is not between").
- **NULLs:** positive conditions drop NULL rows by default. Negative ones ("doesn't …", "is not between", "all but") keep them.
  - An "Also keep rows with no value (NULL)" checkbox appears when the column has NULLs.
  - The chip only mentions NULLs when the default has been changed.
  - **Behaviour change:** today `NOT IN` and `NOT ILIKE` silently drop NULL rows.
- **Alphabetical <, ≤, >, ≥ on text columns** are no longer offered. A saved view that uses one shows it as a grey, read-only chip. The chip still filters, and it can be removed.
- **Changes apply as you make them.** The query runs about 300 ms after the last change. Esc in an open popover reverts the chip to how it was when the popover opened.
- **Brushing a header histogram** sets the column's number chip, adding one if needed.

### Data sources panel

- A search box ("Find a table or file") shows the matches together with the folders and schemas they're in.
- Each row in the tree has:
  - a chevron, for folders, schemas and databases
  - an icon for the kind of node
  - the name
  - for top-level sources, a dim note such as the engine name or the path
  - an info icon that shows the description, when the node has one
- The open table is highlighted. Clicking a table or file opens it, as now.

## Saved views and reltab

- **Chips are saved as the view's `FilterExp`.** The All/Any switch is its `op`, and each chip is one of its `opArgs`: either a single condition or a nested `FilterExp`.
  - "Only these" is saved as `IN`.
  - "All but" is saved as `NOT IN`, combined with `IS NULL` using OR when NULLs are kept.
  - Match text uses `BEGINS`, `ENDS` and `CONTAINS` and their `NOT` forms (which use `ILIKE`), with the same NULL handling.
  - A number range uses `GE` and `LE` (joined by AND). "Is not between" uses `LT` OR `GT`. Equal bounds become `EQ` or `NEQ`. `IS NULL` is added with OR when NULLs are kept.
  - Is NULL and is not NULL use `ISNULL` and `NOTNULL`.
  - "Only these" with nothing ticked needs a condition that is always false. `IN ()` isn't valid SQL.
- **Loading** turns these shapes back into chips; anything else becomes a read-only chip. In an AND filter from an older file, a `GE` and an `LE` on the same column become one range chip. A number `LT` or `GT` becomes an open-ended "is not between" range, and `= a OR = b` on a text column becomes a list of values.
- **Fix `FilterExp.deserialize`.** It reads every `opArg` as a single condition, so a nested filter wouldn't load back correctly. It needs a unit test for the full save-and-load round trip.
- **File version.** Files with nested filters can't be read by older versions of Tad, and older versions don't check the version number of a file before loading it.
  - Bump `VIEW_PARAMS_FORMAT_VERSION`, and `TAD_FILE_FORMAT_VERSION` in tad-app.
  - Add a clear "saved by a newer version of Tad" message now, so future versions can rely on it.
- **The value list's queries:**
  - The distinct values with their counts, under the other filters: `GROUP BY`, ordered by count, with a `LIMIT`.
  - The total number of distinct values. Use an approximate count on large tables where the engine has one (for example DuckDB's `approx_count_distinct`).
  - The search, using the same `ILIKE` as contains.
  - Check what these cost on large DuckDB, Snowflake and BigQuery tables. Today's editor fetches 50 distinct values, without counts.
- **Histogram brushing.** `setHistogramBrushFilter` currently removes every condition on the column and ignores brushes when the filter uses OR. Change it to update the column's number chip.

## Steps

### 1. Tests for today's behaviour

- [x] UI tests for the current sidebar and filter dialog. None exist today.
  - Sidebar: show and hide columns, pivot, sort, reorder, aggregations, formats (defaults and single columns), leaf level, the histograms switch, the totals row.
  - Filter dialog: each operator, AND and OR, Cancel, Apply.
  - The tests check what the grid shows, and reach the controls through a driver with one implementation for the old UI and one for the new, as `grid-driver.ts` does for the grids. Most of the tests then carry over to the new UI unchanged.
- [x] reltab unit tests for the filter SQL: `NOT IN`, `NOT ILIKE`, nested filters, and saving then loading a filter.

### 2. Foundations

- [x] reltab: fix `FilterExp.deserialize` for nested filters, and handle the file version (see above).
- [x] A small component set: Radix primitives (popover, dropdown and context menus, select, switch, checkbox, tooltip, dialog), styled in plain CSS on the grid's colour tokens, with Lucide icons and dnd-kit for dragging. Record the bundle size before and after.
  - Each Radix primitive is its own package (`@radix-ui/react-popover` so far); add the others as they're used. Lucide icons are imported one at a time, through `components/ui/icons.ts`: tadviewer compiles to CommonJS, so importing from `lucide-react` bundled every icon (+1 MB).
  - The styles are in `components/ui/ui.css` (`tui-` classes, under `.tad-ui`).
  - `tadapp.bundle.js`: 5,452,377 bytes (1,729,194 gzipped) before; 5,608,899 (1,768,945 gzipped) with the filter bar and the popover, so +157 KB (+40 KB gzipped).
- [x] A switch between the old and new UI, like `GRID_IMPL` for the grids: `TAD_UI=new` (or `localStorage.tadUI`), in `uiImpl.ts`. The UI tests take `TAD_UI` too; CI (Linux) runs the new UI's tests as well.

### 3. Filter bar

- [x] Converting between chips and `FilterExp`: pure functions with unit tests, including filters from older files (`filterChips.ts`).
- [x] Chips for text (pick values and match text) and numbers, NULL handling, read-only chips, All/Any, + Filter, Clear all (`components/ui/FilterBar.tsx`, `ChipEditor.tsx`).
- [x] The value list's queries, with the cap (`filterQueries.ts`; 200 values).
- [x] Applying changes as they're made, the delay before querying, and Esc to revert.
- [x] Histogram brushing sets the column's chip.
- [x] UI tests for each of these, and screenshots: the filter tests in `view-controls.e2e.ts` run against both UIs (`e2e/new-ui-controls.ts`), plus `filter-bar.e2e.ts`; screenshots with `SCREENSHOTS=1 TAD_UI=new`.

### 4. Header menu

- [x] The ▾ button and right-click menu, with its sort, pivot, filter, format, hide and aggregation items (`components/ui/HeaderMenu.tsx`; DOM grid only). "Format…" opens the format editor (`components/ui/FormatEditor.tsx`), which the sidebar will reuse.

### 5. Sidebar

- [x] Pivot and Sort shelves, with dragging (`components/ui/Shelves.tsx`).
- [x] The column list: search, and the Layout, Aggregation and Format modes (`components/ui/ViewSidebar.tsx`).
- [x] The format editor, for defaults as well as columns.
- [x] The Options section, including the leaf label.
- [x] Dragging works from the keyboard too: the UI tests move columns that way (Space, arrow keys, Space). `view-sidebar.e2e.ts` tests dragging with the mouse.

### 6. Data sources panel

- [x] The tree, the search, the descriptions, and the highlighted open table (`components/ui/DataSourcePanel.tsx`), with keyboard navigation (arrow keys, Home, End, Enter). Tested in `data-sources.e2e.ts`, on a folder.
- [x] The activity bar, with labelled buttons (`components/ui/ActivityBar.tsx`).

### 7. The remaining Blueprint UI

- [x] The Export dialogs, the dialog asking whether to replace the current view, and the loading modal (`components/ui/Dialogs.tsx`, on Radix Dialog). Tested in `export.e2e.ts` (both UIs) and `data-sources.e2e.ts`. The delayed-calculation footer belongs only to the old filter dialog, so it goes with the old UI.
- [x] The `Icon`s that `DomDataGrid` used are Lucide icons now, in both UIs. (It used no `Tooltip`.)

### Match the mock-up

On 2026-11-26 the sidebar turned out to differ from the mock-up in many details (an icon toggle on every row instead of the labelled check box columns, tinted chips without separators, a wider panel). Each piece is now compared with the mock-up's source and screenshots, and brought back in line.

- [x] The view settings sidebar: shelves, column list (all three modes), Options, the switches. Columns can be dragged onto a shelf, as in the mock-up. The grid's text columns are marked "A" again, as in the mock-up.
- [x] The activity bar and the data sources panel: the mock-up's own icons (its SVGs, not Lucide), its 44px bar, tree rows and indents, and the "Click a table or file to open it." hint.
- [x] The header menu and the format editor: the menu's title row and items as listed under "Header menu", the mock-up's icons (`ui/glyphs.tsx`), and its 236px width. The format editor has the mock-up's header (type mark, title, "Uses the Real default" or "Used by N real columns"), preview box, Method buttons with a note, decimal-places stepper, and footer.
- [x] The grid header: the mock-up's pivot, sort and filtered marks, which now follow the column name; its 22px ▾ button; "region › country" as the pivot column's title; and each pivot row's count of rows.
- [x] The filter bar and its chip editors: these were close already. The filter icon, the type marks (# for real columns) and the popover widths (288px, 220px for "+ Filter") now match, and "+ Filter" marks columns that already have a chip "filtered".
- [x] The dialogs and the loading overlay: not in the mock-up. They already use its popover surface, labels, segmented buttons and footer rule, so they're unchanged.

### 8. Remove the old UI and the old grids: before the next release

Decided 2026-11-28: the new UI is the default from now on. The old UI (`TAD_UI=blueprint`) and the old grids (`TAD_GRID=slickgrid`, `TAD_GRID=glide`) stay for comparisons and debugging while the Direct design is built (`doc/direct-plan.md`). **They and their dependencies must be gone before the next release.**

- [x] The new UI is the default (2026-11-28): `uiImpl.ts`, the UI tests' default (`e2e/view-controls.ts`), and CI. The UI tests run against the new UI on Windows and Linux, and against the old one once more on Linux.
- [x] Remove Blueprint (core, popover2, icons), react-dnd, the Less styles, normalize.css, the old components and the switch (2026-11-29). The global rules the new UI still relied on (normalize.css, Blueprint's box-sizing and body rules, and the old layout classes it still uses) are in `components/ui/base.css`, loaded after the components' CSS as before; the screenshot test's images are unchanged but for antialiasing. Sass and Less are gone from the build, and so is tadviewer's unused `html/` folder (Bootstrap and jQuery).
- [x] (2026-11-29) Remove the old grids and `TAD_GRID`: SlickGrid (`DataGrid.tsx`, `slickgrid-es6`, `@types/slickgrid`, `slickgrid.scss`) and the Glide spike (`GlideDataGrid.tsx`, `@glideapps/glide-data-grid`), with their UI-test drivers (`e2e/glide-grid.ts`) and the old UI's (`e2e/blueprint-controls.ts`), and CI's run of the old UI.
  - Also uses Blueprint: the SlickGrid `DataGrid.tsx` (its `ResizeSensor`), `FocusStyleManager` in `AppPane.tsx`, and the dark mode selectors (`.bp4-dark`) in `DomDataGrid.css` and `ui.css`.
- [ ] Release notes: the NULL behaviour change, and that alphabetical comparisons on text are now read-only. A draft is below ("Release notes draft"), for the site's Release Notes once there's a version and date.

## Open questions

- **Resolved (2026-11-28, 7349fa3), with a workaround for a macOS bug:** in the new UI's column list, hover styling sometimes shows only while the pointer moves, then goes when it stops, at first after opening the sidebar (reported 2026-11-26; it stops happening after a while). Not reproduced under Playwright. The overlay bug found while looking (ee6131c) is fixed, but it isn't the cause. Questions asked, still to answer: does a tooltip (the name's `title`) appear when the hover goes? Is Tad the active app at the time (opened from the command line, it may not be)? Is it a large table, or during a spinner? If it's the tooltip, show the name's tooltip only when the name is cut off.
  - **Answers (2026-11-28):** it happens only on the external Dell (a second display, at 2× like the laptop's), after the window is dragged there from the built-in (main) display, and only for a while; enough focus changes fix it, not predictably. The hover flickers, with no tooltip. Tad is the active app, and its window has the focus. It isn't about large tables or the spinner (movie_metadata.csv does it).
  - **Leading idea:** macOS gives each display its own Space, and Firefox had the same symptom from mouse entered/exited events for windows across Spaces (Mozilla bugs 1854862 and 1856615, fixed in Firefox 152 by ignoring them for windows not in the current Space; Cmd+H then Cmd+Tab worked around it). The hover is plain CSS `:hover`, so the browser's own idea of what's under the pointer is flickering.
  - **To find out:** `TAD_DEBUG_POINTER=1 npm start` logs the pointer's events, the hovered element (every 40 ms), focus and the displays to `~/Library/Logs/Tad/pointer.log` (app/pointerDebug.ts, app/preload.js).
  - **Found (the log, 2026-11-28):** after the drag, macOS still had the window's frame where it crossed between the displays (x −449, partly on the laptop), while the window was on the Dell, 2,058 points left and 283 up. AppKit logged "Window move completed without beginning" (macOS 27.2.1, Electron 45.3). Each pointer move then came as a move inside the window and a mouse-out to nowhere, placed by the stale frame (its screen position was the pointer's real one). Hover flickered between the two, and resizing jumped because it started from the stale frame. Hide and show (Cmd+H, Cmd+Tab) didn't help; enough switching between apps did.
  - **Workaround (macOS):** the renderer spots 3 such pairs in a second, with offsets that agree, and sends the offset and where the pointer was in the window (app/preload.js). The main process checks that the real pointer (`screen.getCursorScreenPoint`) is where the window, moved by the offset, puts it (within 100 points), and that the window is then on a display; then it sets the window's frame to where the window is, which moves nothing on screen (app/staleFrameFix.ts, app/windowFrame.ts; e2e/stale-frame.e2e.ts).
  - **Confirmed by the user:** it works. Their log showed it both ways: a drag to the Dell (macOS reported no move at all; fixed 2,426 points left and 177 up) and a drag back to the laptop (fixed the other way), each followed by a resize that worked. Reporting it upstream to Electron, with the log, is postponed (the user, 2026-11-28).
- How many values should the value list show? Probably a few hundred.
- Is Esc to revert enough, or is an explicit Cancel still needed? Decide after trying it on a large table.

## Questions to revisit

Choices made while working on this alone, to check:

- The file versions are now 4, before anything writes a nested filter. Files saved from now on say version 4, which older versions of Tad don't check.
- A file from a newer version of Tad still opens, after a warning that some settings may not load. Should it refuse instead?
- Quitting Tad while a DuckDB query ran crashed it (or hung it, for a long query). Tad now interrupts running queries when quitting. The web app's server (tadweb-server) may need the same on shutdown; not done.
- The old filter dialog's All/Any select doesn't show the saved choice. Not fixed, as the dialog is being replaced.
- The old Columns table lists columns alphabetically; the new column list follows the display order. Is a sort-by-name option wanted?
- ~~Should the switch default to the new UI as soon as it does everything the old one does, or after a release with both?~~ Decided 2026-11-28: the default now, and the old UI removed before the next release (step 8).
- The value list compares values as text: a date or boolean column's values are cast to VARCHAR, and the filter's `IN` list matches them as text. This works in DuckDB; other engines are untested.
- Text matching uses `ILIKE` without escaping `%` and `_` (as the old dialog did), so searching for "50%" also matches "500". Escape them in reltab?
- The value list's total ("Search 5 values") is an exact count of distinct values, not an approximate one. Check what it costs on large tables, and on Snowflake and BigQuery.
- A chip that keeps every row (for example a new chip, before you change it) isn't part of the saved filter. It disappears when the view is reopened, and also when a histogram brush changes the filter.
- Brushing an integer column's histogram keeps the whole numbers in the brushed range (so a brush from 7.6 to 11.4 keeps 8 to 11).
- Esc reverts; clicking outside the popover (or its ×) keeps the change. There's no Cancel button. Esc in a chip that was just added (by + Filter, or the header menu's Filter…) removes it.
- The header menu's Sort ascending/descending replaces the sort, as clicking the header does, unless the view already sorts by that column; then it only changes that column's direction. Should it offer "Add to sort" too (Shift-click on the header does that)?
- Right-clicking a header opens its menu below the ▾ button, not at the pointer.
- The aggregation "null" is shown as "None", in the header menu and the sidebar.
- Only the DOM grid has the header menu; the Glide grid (TAD_GRID=glide) doesn't.
- The column list shows the displayed columns in order, then the hidden ones in the table's order. Only displayed columns can be dragged to reorder them; showing a hidden column adds it at the end, as before. Any column can be dragged onto a shelf.
- While a search filters the column list, or it's A to Z, rows can be dragged onto a shelf but not reordered, since the list isn't the grid's order then.
- A to Z ignores case and reads numbers as numbers (c2 before c10).
- The "All columns" toggle: when some columns are hidden, a click shows them all; when all are shown, a click hides them all.
- Sorting from the column list adds the column to the end of the sort (as the old Sort tab did), unlike the header menu, which replaces it.
- "Label leaf rows with" appears only once the view is pivoted.
- The sidebar's type marks match the grid's: 123, # and A, as in the mock-up, and Lucide icons for dates, times and booleans (which the mock-up doesn't have).
- The data sources search covers what has been loaded: the sources, and the folders, databases and schemas opened so far. Searching every folder could be slow (BigQuery, Snowflake, large directories). Is that enough?
- The data sources panel's info icon shows a description as a tooltip on hover, and in a popover on click.
- A top-level file or folder's note is the folder it's in (shortened from the start); a database's is its engine (DuckDB, BigQuery…).
- Folders list data files only, so `.tad` files don't appear in the data sources panel (as before). Should they?
- The dialog for opening a table over a changed view keeps Cancel as its default, as before. Its "Open in a new window" does nothing in the web app (a TODO in `tadweb-app`); hide it there?

## Differences from the mock-up

Deliberate, and kept. (The mock-up was brought up to date on 2026-11-27 with the sidebar's width and resizing, the 28px search boxes, "Label leaf rows with" under Pivot, the A to Z lists and the footer's row counts.)

- Rows and chips can also be moved from the keyboard (Space, the arrow keys, Space).
- The Format list's example for a number column is its largest loaded value, in its format. For a text column it's what the format does ("URLs as links" or "Plain text"), as in the mock-up. A default's editor previews the column its example comes from.
- The pivot column's row counts come from the record count column (Rec), so they're shown only while Rec's aggregation is Sum (its default).
- The Glide grid (`TAD_GRID=glide`) has neither the header menu nor the new header marks and row counts.

## Release notes draft

For `doc/site/index.html`, when the new UI ships:

- A new look for the controls around the table, built to keep the data first and to stay quick with many columns:
  - **Filter bar** below the table: a chip for each condition. Text columns pick values from a list showing how many rows have each, or match text; number columns pick a range on a histogram. Changes apply as you make them; Esc undoes them.
  - **Column menu** on each header (the ▾ button, or right-click): sort, pivot, filter, format, aggregation and hide.
  - **Sidebar:** Pivot and Sort shelves (drag a column onto one, or drag a chip to reorder), and one list of columns to show, pivot, sort, aggregate and format, with a search box.
  - **Data sources** panel with a search box, and the open table highlighted.
- **Behaviour change:** filters such as "is not one of" and "doesn't contain" now keep rows where the column has no value (NULL), with a checkbox to drop them. Before, they dropped those rows without saying so.
- Comparing text alphabetically (<, ≤, >, ≥) is no longer offered. Saved views that use it still filter the same way, and show the condition as a read-only chip that can be removed.
- Saved views (.tad files) from this version use file format 4. Most filters are saved as nested conditions now (a range is "at least … and at most …"), which older versions of Tad don't load correctly. Tad now warns when it opens a file from a newer version.
- Fixed: quitting Tad while a query ran could crash it or make it hang.

## Ideas: not started without a go-ahead

- A Cmd-K command palette (jump to a column, run any action).
- Dark mode. Done (#159): the class `tad-dark` on the root element, set from the system's appearance, switches the colour tokens.
- Proposed in the mock-up (2026-11-27), waiting on review: calculated columns (a formula bar over the grid, templates from a column's header menu, checking and suggestions), column pivots (Rows, Columns and Values shelves; stacked headers) and colors by value (a palette per number column, from its header menu or format editor). Decided in the first review:
  - A template opens the formula bar with its expression filled in, rather than adding the column straight away, so it's clear what it does.
  - Pivoting columns by more than one column gives stacked headers (one header row per column, each group spanning its children), not one row of combined labels. A header options popover sets the labels' styles (2026-Q1, Q1 2026, Q1 '26, 1Q26), the values' display names, the order, and the totals.
  - Calculated columns, column pivots, colors and header options are all saved in .tad files.
  - Expressions are DuckDB SQL. The other reltab drivers aren't supported, so they needn't handle them.
  - Templates follow the most common derived columns in other tools (Power Query, Tableau, Power BI, Looker): date parts, arithmetic with another column, ranges ("bins"), text parts. The menu item is "New column ›".
  - The colors' direction (whether high or low values are darker) is a choice per column.
- A study of working with many columns at once (2026-11-27), in the mock-up: one selection shared by the column list and the grid's headers (click, ⌘-click, Shift-click; select all, invert, by type); every control on a selected column applies to the whole selection; a menu and format editor for a set, showing "Mixed" where they differ; an undo toast for changes to many columns; colors and aggregations as type defaults, like formats, with a column's own setting overriding them.
- A sidebar redesign built on that study (2026-11-27), in the mock-up: the column list, the shelves' chips and the grid's headers only select; a settings panel under the list shows the selection's attributes, each as the same kind of row (Show, Pivot, Sort; Aggregate, Format, Colors, Palette, Low → high), with Mixed, a blue mark for a column's own setting and ↺ back to its type default. The Layout / Aggregation / Format modes and the per-row check boxes go. Rows show a tag for each setting of their own; type defaults are selected like columns; with nothing selected, the panel shows the view's options.
  - Reviewed 2026-11-28: the uniform rows, the tags and bulk changes are good, but for Show the panel is the wrong place. Choosing which columns to show *is* a selection, so the list should do it directly, rather than selecting in the list and then acting in a distant panel. A panel whose contents change with the selection (view, columns, a type default) is also confusing at first. Designs are now judged against the user journeys in `doc/cujs.md`.
- The "Direct" design (2026-11-28), in the mock-up, from that review. It keeps the new UI's Show / Pivot / Sort boxes and shelves.
  - A column's settings open as a card under its row (click its name), with the redesign's uniform rows, also for several selected columns.
  - Tags replace the Layout / Aggregation / Format switch.
  - The Pivot box cycles Rows → Columns → off, and pivoting hides the column.
  - Walked through all eight journeys in `doc/cujs.md`: the same as the new UI for layout, and fewer actions, moves and mode changes wherever display settings change. Open questions are listed there.
- **The plan for building the Direct design is in `doc/direct-plan.md`** (2026-11-28). It covers the query layer, the saved view (version 5) and phases 0–7, and lists the decisions it needs.
- Colouring a column by another column's values (2026-11-28), in the mock-up on the Direct design: a By row under Colors, "by Margin" in the header, both values in the tooltip. Walked through the journeys in `doc/cujs.md`.
  - Most useful under column pivots: Superstore's sales coloured by margin needs 4 columns instead of 12.
  - Open questions: show the source's aggregation in the By row; sorting by the colours; a tag on the source's row.

## Log

- 2026-11-26: mock-up reviewed; plan written.
- 2026-11-26: step 1 done: reltab filter tests, and UI tests for the sidebar and filter dialog (`e2e/view-controls.e2e.ts`, through `ViewControls`, with a Blueprint driver). Fixed loading nested filters and empty `IN` lists. The new tests showed Tad crashing when quitting during a query; fixed (reltab-duckdb `finishPendingWork`). File versions bumped to 4, with a warning for files from newer versions.
- 2026-11-26: steps 2 and 3 done: the filter bar, behind `TAD_UI=new`. It replaces the footer, so the row counts moved into it ("N of T rows"; "N rows, from F of T" when pivoted).
- 2026-11-26: step 4 done: the column header menu, and the format editor. CI now runs every UI test with the new UI as well.
- 2026-11-26: the column visibility tests failed on Windows CI since 72aa2a6: the window there is narrower, so the grid hadn't rendered every column. The DOM grid's test driver now scrolls sideways to find them all.
- 2026-11-26: step 5 done: the sidebar (shelves, column list, options). The new UI's test driver no longer falls back to the Blueprint one for anything. The app bundle is 5,763,786 bytes (1,805,963 gzipped), up 85 KB with dnd-kit and the sidebar.
- 2026-11-26: step 6 done: the data sources panel, and a new activity bar.
- 2026-11-26: step 7 done: the dialogs and loading overlay, and Lucide icons in the DOM grid. With `TAD_UI=new`, the app shows no Blueprint components. Checked steps 5–7 in tadweb-app too, in a browser; that showed the web app's page didn't fill the window (in both UIs), now fixed.
- 2026-11-26: the sidebar didn't match the mock-up (see "Match the mock-up"). Rebuilt it from the mock-up's source: the labelled Show/Pivot/Sort columns of plain check boxes, white chips with grips and "›"/"then" between them, "asc"/"desc" sort buttons, the mock-up's 296px width, and Options pinned below a scrolling column list. Columns can now be dragged onto a shelf.
- 2026-11-26: the rest of the new UI checked against the mock-up the same way, piece by piece (see "Match the mock-up"): the activity bar, data sources panel, header menu, format editor, grid header and filter bar now follow it. New from the mock-up: row counts in pivot rows, and a mark on filtered columns' headers.
- 2026-11-26: the new UI's loading overlay covered the whole window, not just the grid, so during a slow query the sidebars couldn't be hovered or clicked. It now covers only the grid and filter bar.
- 2026-11-26: with full-width scroll bars (macOS "Automatic" with a mouse), a long column list's boxes sat 15px left of the header's. The list and the rows above it now all leave room for a scroll bar.
- 2026-11-27: from a review of the sidebar: it's wider (336px) and can be resized; the search boxes are taller, with more room around the column list's; the column lists can be A to Z; "Label leaf rows with" moved under the Pivot shelf.
- 2026-11-27: the proposals reviewed (see Ideas for the decisions); stacked headers, header options and a many-columns study added to the mock-up.
- 2026-11-27: a sidebar redesign study added to the mock-up (see Ideas).
- 2026-11-28: the redesign reviewed; critical user journeys written (`doc/cujs.md`), with the current UI, the study and the redesign walked through three of them.
- 2026-11-28: journey 8 (Iowa liquor sales) added; the Direct design mocked up and walked through every journey next to the new UI.
- 2026-11-28: the Direct design, from review: "Columns" has a row of its own, above the search; type defaults have a row of chips of their own, and their card opens there.
- 2026-11-28: the Direct design's card picks colours with the header menu's swatches (an empty one for none), not an Off / On switch and a Palette row.
- 2026-11-28: colouring by another column, mocked up on the Direct design and walked through the journeys.
- 2026-11-28: `doc/direct-plan.md`, the implementation plan for the Direct design. The journeys now use a distinct count, not Uniq, for journey 8's stores; Uniq doesn't count.
- 2026-11-28: the new UI is the default. The old UI and grids stay behind `TAD_UI=blueprint` and `TAD_GRID` until step 8 removes them, before the next release. The Direct plan's recommendations are adopted.
- 2026-11-29: step 8's removals are done: the old UI, the old grids, Blueprint, react-dnd, SlickGrid, Glide, Less, Sass and normalize.css. The release notes item remains.
