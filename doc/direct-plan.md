# Implementing the Direct design

This plan covers everything the mock-up's Direct boards show:
- the Direct sidebar: the column list, settings cards, tags and the Defaults row;
- the features the boards rely on: calculated columns, column pivots, colours by value, and colouring by another column;
- the many-columns study's selection, bulk edits and undo.

**Sources of truth:**
- the mock-up's boards: Direct, Direct-One, -Many, -Default, -Pivot and -ColorBy, plus the Proposal's Scene boards;
- the walkthroughs in `doc/cujs.md`.

Each phase ends with the relevant journeys walked in the real app, and with screenshots compared side by side with the boards.

The work builds on the new UI as it stands. Steps 1–7 of `doc/ui-todo.md` are done. The new UI draws its grid with `DomDataGrid`; `GlideDataGrid` is a spike and isn't part of this plan.

## Where things stand

| Feature | In Tad today | Needed |
|---|---|---|
| Show, pivot (rows), sort, column order | Yes. `ViewParams.displayColumns`, `vpivots` and `sortKey` | A list in table order whose rows don't move. Pivoting hides the column |
| Per-column aggregation | Yes. `aggMap`, one `AggFn` per column | Type defaults for aggregation, a distinct count, and avg typed as real |
| Formats | Yes. Numbers: auto, full, custom (decimals, 1,000s, exponential); text: links. Type defaults for string, integer, real and boolean | Date formats by grain, names for date parts, range labels; later, percent |
| Several columns at once, undo | No. Nothing in the code keeps a history | A shared selection, bulk edits, an Undo toast and ⌘Z |
| Settings next to the column | A format popover and the Layout / Aggregation / Format modes | The settings card, row tags and the Defaults row |
| Colours by value | No | Palettes, per-level ranges, legends, and colouring by another column |
| Calculated columns | No. `extend` takes only a small typed expression tree, and raw SQL is possible only as a whole query (`sqlQuery`) | A SQL expression node, a describe and check call, the formula bar and templates |
| Column pivots | No. Nothing like a crosstab, `PIVOT` or conditional aggregation | Spread columns, a query for the keys, stacked headers, Columns and Values shelves |
| .tad files | Version 4: the data source path and `viewParams.toJS()`. Electron only; the web app has no save or load | Version 5, with the new fields |

## Query layer (reltab, aggtree)

### 1. Calculated columns: a SQL expression node

- **Add `SqlExp { expType: "SqlExp", sql: string, type: string }` to `ColumnExtendExp`** (`reltab/src/defs.ts:139`).
  - `colExtendExpToSqlStr` emits `(sql)` verbatim.
  - `getSchema` takes the type from the node (`getSchema.ts:190-267`).
  - Add it to the JSON reviver (`QueryExp.ts:199-210`) so it crosses Electron IPC and the web server. Add it to `toJS`.
- **The type comes from DuckDB, not from inference.** reltab infers result schemas statically (`DataSource.ts:143`), so the node has to carry its type.
- **Add a call that describes an expression.**
  - `DbDriver.getSqlQuerySchema` exists (`DataSource.ts:67`, `reltab-duckdb.ts:255`), but it isn't on `DataSourceConnection` or in the remote protocol.
  - Add `describeExpr(baseQuery, sql)`. It runs `DESCRIBE SELECT (sql) AS x FROM (<base>)` and returns the type or DuckDB's error text.
  - It goes into `DataSourceConnection`, `remote/Connection.ts`, `remote/server.ts`, the Electron client and the web client.
- **Dependencies between calculated columns.**
  - DuckDB appends extends to one SELECT list (`allowNonConstExtend`, `DuckDBDialect.ts:133`; `toSql.ts:403-419`).
  - A column that uses another calculated column therefore relies on DuckDB's lateral column aliases. Test this. If it fails, wrap a subquery whenever a `SqlExp` refers to an extended column.
- **DuckDB only.** Hide "New column" for other dialects.
- **Safety.** A .tad file from someone else carries SQL, which runs when the file is opened.
  - Before running any saved expression, parse it with DuckDB's `json_serialize_sql`.
  - Accept only scalar expressions: no subqueries, no table functions, and no functions that read files, the environment or the network (the `read_*` functions, `glob`, `getenv`, and so on).
  - A rejected column opens disabled, with a message saying why.
  - Decide between an allow-list and a deny-list (see Decisions).

### 2. Column pivots: spread columns, then the usual pivot

A column pivot is a row-level transform that runs before aggtree.
- For each value column `v` and each key `k` of the column pivot, add the extend `v@k = CASE WHEN cp = k THEN v END`.
- aggtree already aggregates every column of the base schema (`aggtree.ts:381-384`). Each `v@k` therefore becomes a conditional aggregate, using `v`'s AggFn, at every row level and in the totals row.

This gives, with no change to aggtree:
- **Sums, averages, counts, min, max, Uniq and the distinct count,** all correct per key, since NULLs are ignored.
- **Leaf rows** whose value shows only under its own key.
- **Sorting by a pivoted column.** It's an ordinary sort key on `v@k`, handled by `getSortQuery` (`aggtree.ts:215-247`).
- **Totals columns:** `v` itself. **Subtotals** for a multi-level column pivot: `CASE WHEN cp1 = k1 THEN v END`.

What's new:
- **reltab: a conditional value node,** `CaseExp { when: FilterExp, then: ValExp }`, which becomes `CASE WHEN … THEN … END`.
  - It's portable, so column pivots work on every driver.
  - Comparisons need typed literals for dates, timestamps and booleans. A NULL key becomes `IS NULL`.
  - Add it to the reviver.
- **A query for the keys.**
  - It returns the distinct key tuples under the current filters, ordered A–Z or newest first.
  - Ask for one more than the cap (24 in the mock-up), to know when there are more. Re-run it when filters or calculated columns change.
  - So a change makes two round trips: the keys, then the tree.
- **Synthetic column ids** (such as `_cp2_5`), with a client-side map from each id to its value, key path and kind (key, subtotal or total).
  - Saved sort keys refer to `{column, key}`, not to the ids.
- **Only Values are spread** (plus colour sources, in phase 5). The query's width is values × keys.

### 3. Aggregation

- **Add `countDistinct`:** `count(DISTINCT x)`, offered for every type (`AggFn.ts`, `pp.ts:23-59`).
  - Tad's Uniq shows a group's value only when all its rows agree, so it isn't a distinct count.
- **Fix result types.** The output keeps the input's type (`getSchema.ts:74`), so an average of integers is typed integer and shows no decimals.
  - Avg should give real; count and the distinct count, integer.
  - Check what this changes in e2e snapshots.
- **Type defaults for aggregation** are a viewer concern: `aggMap` is filled per column from the view's defaults before `vpivot` is called (`PivotRequester.ts:173-175`).

### 4. Ranges for colours

- **Each pivot level has its own range,** as in the mock-up. Leaf rows have one too.
  - For level d, group by the first d pivot columns with the coloured columns' aggregations. Then group that result by nothing, for min, max, the mean and a count.
  - Under a column pivot, the range covers all of a value's copies. Combine the per-copy results in the client.
- **Add `getLevelStats(depth, columns)` to aggtree.**
  - Run it only for the levels on screen, after the tree query.
  - Cache it on everything in the view except the open paths and the sort.
- **Totals rows and totals columns stay uncoloured.**

### 5. Types and dates

- **DuckDB's DATE and TIME map to the timestamp kind** (`DuckDBDialect.ts:141-170`).
  - Map DATE to the date kind, so dates can have formats by grain.
  - Add date to `FormatDefaults`.
  - Check how today's date columns render after the change.

## The saved view: ViewParams version 5

All the new fields are optional and get defaults. `deserialize` migrates version 4. Bump `VIEW_PARAMS_FORMAT_VERSION` to 5 (`ViewParams.ts:98`), and `TAD_FILE_FORMAT_VERSION` to 5 (`tad-app/src/openParams.ts`). Versions since the new UI's step 2 warn when a file is newer than they are (`electronRenderMain.tsx:67-75`). Older ones don't check.

| Field | Meaning | From version 4 |
|---|---|---|
| `columnOrder: string[]` | Every column, calculated ones included, in the list's order | `displayColumns`, then the rest in table order |
| `displayColumns` (kept) | The shown columns, in order. Still written, so older versions can read the file | Unchanged |
| `pivotHidden: string[]` | Columns that pivoting hid, to show again when they leave the pivot | Empty |
| `calcColumns: {id, sql, type, grain?}[]` | Calculated columns | Empty |
| `colPivot: string[]`, `values: string[]` | The Columns and Values shelves | Empty |
| `colPivotOptions` | Values above or below; subtotals; totals column; newest first; names for values; aggregation in names | Defaults as in the mock-up |
| `defaultAggs` | Aggregation per kind (integer, real, string, …) | `reltab.defaultAggFn` per kind |
| `columnColors: Map<id, {on?, palette?, reversed?, center?, by?}>` | A column's own colour settings. Each one overrides the type default separately | Empty |
| `defaultColors` | Colours per kind (on, palette, direction, centre) | Off |
| `defaultFormats` (extended) | Adds date | Date in ISO form |
| Number format options | Adds `names` (month, weekday, quarter) and `rangeStep`; later `percent` | Off |
| `sortKey` | Entries can name a pivoted column's key: `[{column, key}, asc]` | Unchanged |

Not saved (UI state in `ViewState`):
- the selection and its anchor;
- where the card is open, and whether it shows a type default;
- the toast;
- the undo history;
- the formula bar's draft.

## Phases

The phases are listed in order of dependence. Each one can ship behind the new UI and be committed to master as usual. Sizes are relative.

### Phase 0: groundwork (M)

- **ViewParams version 5** with migration. Add round-trip unit tests: version 4 to 5, version 5 to 5, and version 5 still read by version 4 code through `displayColumns`.
- **Undo.**
  - Keep `past` and `future` ViewParams in `ViewState`, bounded to about 100 steps. `vpUpdate` (`actions.ts:206-211`) records them.
  - Merge quick repeats, such as the decimals stepper.
  - ⌘Z and ⇧⌘Z go in the app menu (`appMenu.ts`). The history is cleared when a view opens.
  - A Toast component with an action button.
- **Stale results and settling.**
  - `PivotRequester` applies every query result when it arrives, even one for a view that has since changed (`PivotRequester.ts:418-462`; its own comment says cancelling would be nice). A slow query for an earlier view can therefore overwrite a newer one. Phase 1's quick clicks and bulk edits make this likelier.
  - Drop results whose ViewParams are no longer the pending ones.
  - Wait about 150 ms after a change before querying, so that clicking the Pivot box through its cycle doesn't query each step.
  - Later: interrupt running DuckDB queries.
- **reltab:** `countDistinct`; result types for avg and count; DATE as the date kind.

### Phase 1: the Direct sidebar on today's features (L)

The goal is Direct as on its boards, apart from colours, calculated columns and column pivots.
- **The column list** replaces the Layout mode.
  - Rows are in `columnOrder` (or A–Z), and don't move when shown or hidden.
  - Each row has a type icon (which is also its selection box), its name (click to select it and open its card), a chevron, and the Show, Pivot and Sort boxes.
  - In this phase Pivot cycles Rows → off; Columns arrives in phase 4.
  - The All row has the show-all tri-state, the selection label and the select menu: by type, by own settings, all but.
  - Search, and drag to reorder (dnd-kit is already in use).
- **Selection.**
  - Click, ⌘-click and Shift-click, shared with the grid's headers (⌘-click or Shift-click a header in `DomDataGrid`).
  - A box on a selected row applies to the whole selection.
  - A change to more than one column shows an Undo toast.
  - Esc closes the card and clears the selection.
- **Pivoting hides the column**, using `pivotHidden`. Taking it out of the pivot shows it again.
  - The toast offers "Show it too", and stops after the first few times (a pref).
- **The settings card:** a new component, opened under its row.
  - Header: the title, a sub-line, the ⋯ menu and ×.
  - Rows: Aggregate, Format (Auto / Full / Custom, the decimals stepper, 1,000s) and Text, with Mixed, blue for own settings, and ↺.
  - Footer: a link to the type default, and back.
  - Reuse `FormatEditor`'s logic (`FormatEditor.tsx:126-220`) in the new layout.
  - The header menu's "Format…" and a click on a shelf chip open the same card.
- **Tags** on rows for own aggregation and format.
- **The Defaults row:** Integer, Real and Text chips with counts. Each opens the type-default card, and the columns of that type are highlighted.
- **Remove the Layout / Aggregation / Format modes.** Options (histograms, totals as top row) and "Label leaf rows with" stay.
- **Tests:**
  - Update the e2e driver `new-ui-controls.ts`.
  - Unit tests for the bulk edits, written as pure ViewParams transforms in a new module.
  - e2e for journeys 1, 1b, 3 and 7.
- **Done when** journeys 1, 1b, 3 and 7 take the counts in `doc/cujs.md` (12, 23 and 14 actions, no mode changes), and the Direct, Direct-One, Direct-Many and Direct-Default boards match.

### Phase 2: colours by value (M–L)

- **`colorScales.ts`:** port the mock-up's seven palettes, the ramp interpolation, the text contrast and the swatch gradients.
- **`columnColors` and `defaultColors`.** `getLevelStats` (query layer §4).
- **`DomDataGrid`:**
  - cell backgrounds and text colour;
  - the legend bar in the header, with its range in a tooltip;
  - tooltips on coloured cells;
  - coloured histogram bars.
- **The card:**
  - Colors is a row of swatches: the empty one first, a dot for what the type default gives, a dark ring for inherited settings and a blue one for own.
  - Low → high, and Center for diverging palettes.
- **The header menu:** the swatches, Low → high and the legend's words. The same in the menu for several selected columns.
- **Elsewhere:** tags and the Defaults chips' swatches; the type default's card.
- **Tests:** unit tests for the scales; an aggtree test of the level ranges on SQLite; e2e for journey 3's colours.

### Phase 3: calculated columns (L)

- **reltab:** `SqlExp`, `describeExpr` and the safety check (query layer §1).
- **The base query** is the table plus the calculated columns, before the filters, so filters and value lists can use them.
  - One helper builds it for every user: `PivotRequester.ts:177`, `filterQueries.ts`, export and histograms.
- **The formula bar** above the grid, as in the mock-up.
  - The editor: syntax colours, and autocomplete for columns and for functions (from `duckdb_functions()`, cached).
  - A check after a 300 ms pause, showing the type or the error.
  - A "did you mean" fix, from DuckDB's candidate bindings, with edit distance over the column names as a fallback.
  - The draft shown as a preview column in the grid; a name field; Add and Cancel.
- **Templates** under "New column ›" in the header menu and the list's + button: date parts, ranges, high or low, text parts, contains, joined, true/false as 1 or 0, and a custom expression. Port `templatesFor` from the mock-up.
- **Display formats that templates set:**
  - dates by grain (2026-Q1, Q1 2026, …): new date format options;
  - month, weekday and quarter names, and range labels (500–1,000): `names` and `rangeStep` on number formats.
- **Edit, rename and delete,** from the header menu and the card's ⋯.
  - Renaming updates references in other expressions; the replacement has to be token-aware.
  - Deleting a column that others use lists them first.
  - Sort keys, filters and pivots on a deleted column are removed.
- **Opening a view whose table has changed:** a calculated column that no longer checks is marked broken, its dependents too, and the view still opens.
- **Tests:**
  - reltab: `toSql` of `SqlExp`, and the reviver.
  - DuckDB: the describe call, the safety check and lateral aliases.
  - Unit: renaming and the templates.
  - e2e: add a column from a template; an error and its fix; save and reopen.
- **Done when** the Scene-Formula, Scene-Autocomplete and Scene-Error boards match, and journeys 4, 5 and 6 can make their new columns.

### Phase 4: column pivots (XL)

- **reltab:** `CaseExp`.
- **The spread transform, the keys query and the column map** (query layer §2).
- **ViewParams:** `colPivot`, `values` and `colPivotOptions`; sort keys on pivoted columns.
- **Shelves:** Columns and Values (`Shelves.tsx`, `ShelfName`), dragging between Rows, Columns and Values, and chips that open the card.
- **The Pivot box** cycles Rows → Columns → off, with marks for the level.
- **`DomDataGrid`:**
  - stacked headers (the column pivot's levels, plus a row for the values, above or below);
  - sorting from a header cell;
  - styles for totals and subtotals;
  - the header options popover (right-click): values above or below, subtotals, newest first, names, aggregation in names;
  - leaf rows;
  - one colour range per value block (§4).
- **The cap:** a notice when there are more keys than are shown, with a way to show more.
- **Export:** what's shown (spread) or the flat rows (see Decisions).
- **Tests:**
  - aggtree on SQLite: spread sums, counts, averages, Uniq and the distinct count; NULL keys; date keys; subtotals; sorting by a key column.
  - e2e for journeys 2, 4 and 6 on small fixtures.
- **Done when** the Scene-Stacked and Direct-Pivot boards match, and journeys 2, 4 and 6 walk as counted.

### Phase 5: colour by another column (S–M)

- **The model and the query:**
  - `columnColors[c].by`.
  - Under a column pivot, the source column is spread too (`source@k`).
  - Ranges come from the source.
  - The cell takes the source's value from its own row.
- **What it shows:**
  - The tooltip gives both values; the header says "by X", widening a plain column to fit; the list row gets a tag.
  - The By row in the card and in the header menu. It needs a searchable list, for wide tables like journey 6's.
- **Findings from the walkthroughs:**
  - The By row shows the source's aggregation ("co2_per_capita · Avg") and lets it be changed there.
  - If the source column disappears, the colours fall back to the column's own values.
- **Done when** the Direct-ColorBy board matches and journey 4's view coloured by Margin takes 24 actions.

### Phase 6: gaps from the journeys (each needs a design pass first)

- **A percentage format** (journeys 2, 4 and 5).
- **Formulas over aggregates**, such as Margin as sum(Profit) / sum(Sales), and price per liter (journeys 4 and 8).
  - In reltab, an `AggColSpec` that is an aggregate SQL expression.
- **Ordering a pivot's values other than A–Z.** Weekday names sort correctly once phase 3's names format is in.
- **Sorting by a column's colours,** when it's coloured by another column.
- **Comparing pivoted columns,** such as growth from one year to the next (journey 8).
- **Spotting repeated rows** (journey 8).

### Phase 7: the old UI and grids removed, before the next release

The new UI has been the default since 2026-11-28. The old UI and the old grids stay behind `TAD_UI=blueprint` and `TAD_GRID` for comparisons and debugging during phases 0–6. Step 8 of `doc/ui-todo.md` removes them and their dependencies, and it has to be done before the next release, whichever phase that falls in.

## Testing

- **Fixtures:**
  - `movie_metadata.csv` (already in the repo);
  - Palmer penguins (CC0);
  - the mock-up's synthetic orders, written to a CSV by a script ported from its generator, which is deterministic;
  - a Titanic-like table generated the same way, if the original's licence is unclear.
- **e2e:** each journey becomes a test of its steps on its fixture, through the `new-ui-controls.ts` driver. CI already runs the new UI on Linux.
- **Big data:** a table of about 10 million rows generated in DuckDB with `range()`.
  - Time the column pivot's keys and tree queries, the level ranges, and the formula bar's check and preview.
  - Agree targets before phase 4.
- **The mock-up:** compare screenshots of each phase with its boards, side by side, before calling it done.

## Risks

- **Column pivots on large tables:** values × keys CASE columns, at every level.
  - The cap, spreading only Values, ranges only for levels on screen, settling, and later interrupting all help.
- **Shared .tad files run SQL.** See the safety check, and Decisions.
- **Types change when the data changes.** Describe calculated columns again on open, and keep a column's own format only if it still fits the type.
- **Lateral column aliases.** Test them early; there's a subquery fallback.
- **`DomDataGrid` with a style on every cell and many spread columns.** Check its virtualization across columns before phase 4.
- **Two UIs until phase 7.**
  - The Blueprint UI can't show the new features. It must keep the new fields when it saves; it writes `viewParams.toJS()`, so they survive.
  - Calculated columns and column pivots still reach the grid through `PivotRequester`.

## Decisions

Adopted 2026-11-28: the recommendations below. Decision 8: the new UI is the default now, and the old one goes before the next release.

1. **The formula editor:** CodeMirror 6 with its SQL mode, or a small editor using the mock-up's tokenizer. Recommendation: CodeMirror. It handles undo, selection, IME and accessibility.
2. **Safety for SQL in shared files:** an allow-list of functions (recommended; safer, but needs upkeep) or a deny-list. And whether opening a file should first show its expressions.
   - Recommendation: don't ask. The allow-list is the protection, and a rejected column opens disabled with a message. A question on every shared file would soon be clicked through without being read, and Tad can't tell who saved a file anyway.
3. **The cap on column-pivot keys:** 24 as in the mock-up, or higher. And what "more" does.
   - Recommendation: 24 to start with, and a "Show all 57" in the notice, up to a hard limit of about 200. Every journey fits under 24; the most is Iowa's years, about 15.
4. **Types of calculated columns:** describe them again on every open (recommended), or trust the saved type.
5. **Undo:** a full ⌘Z history (recommended), or Undo only in toasts.
6. **Exporting a view with a column pivot:** as shown, or the flat rows.
   - Recommendation: the flat rows, as now. Export Filtered writes the filtered table and ignores row pivots too (`baseQuery.filter(viewParams.filterExp)`, `tad-app/src/electronRenderMain.tsx:209`). Add calculated columns to it. Exporting what's shown, with row and column pivots, would be a feature of its own.
7. **The order of phases 3 and 4.** Calculated columns come first here, because most journeys make the column (year, quarter, decade) that they then pivot by.
8. **When the new UI becomes the default** (phase 7).

## Progress

Implementation started 2026-11-28, working autonomously. Choices made along the way that you may want to revisit are marked **Decided**.

### Phase 0: done (2026-11-28)

- reltab: the distinct count (`countDistinct`), averages typed real and counts integer in a groupBy's schema, DuckDB's DATE as the date kind (c06ccf0).
- ViewParams version 5 and `.tad` format 5, with round-trip tests (62f6564).
- Undo and redo, the toast, stale results dropped and changes settled (f0e9bf4). UI tests: `e2e/undo.e2e.ts`.
- Not yet: interrupting DuckDB queries whose results are no longer wanted (they're dropped, but still run).
- **Decided:**
  - The distinct count is labelled "Distinct" in the menus, after Count. The menus' choices now have tooltips.
  - The toast goes after 8 seconds (not while the pointer is over it), or with the next change. The mock-up's stays until dismissed.
  - Settling: a change after a pause of 150 ms is queried at once; changes within 150 ms of the last wait until they stop. A pure 150 ms delay would slow every single click.
  - Undo merges repeats of the same edit less than a second apart (format steppers, typing in a filter). It doesn't record expanding or collapsing rows, and keeps the rows that are open while the pivot is the same.
  - ⌘Z in a text field is the field's own. The Edit menu gains Undo and Redo.
  - Saved sort keys on a pivoted column's key (`{column, key}`) wait for phase 4, and the date format default for phase 3. They're in version 5 too: nothing is released in between.

### Phase 1: done (2026-11-28)

- The Direct sidebar: the Rows and Sort shelves, the Defaults row and its type-default cards, the column list (selection boxes, chevrons, tags, the Show, Pivot and Sort boxes), the All row and its select menu, and the settings card under its row. The Layout / Aggregation / Format modes are gone.
- Selection shared with the grid's headers (⌘-click, Shift-click; selected headers are marked); a selected column's header menu is for the selection. Keys in the list: ⌘A, Esc, H, R, S.
- The bulk edits are pure ViewParams transforms in `columnEdits.ts` (unit tests in `test/columnEdits.test.ts`), applied by `columnActions.ts` as one undo step each, with a toast for more than one column. The selection is in `columnSelection.ts` (`test/columnSelection.test.ts`).
- UI tests: `e2e/journeys.e2e.ts` takes journeys 1, 1b, 3 (without its colours) and 7 as `doc/cujs.md` counts them, plus the keys and header selection; `e2e/view-sidebar.e2e.ts` and the driver follow the new layout.
- Compared with the boards using a table made by the mock-up's own data generator, in the boards' shared view (rows by region, sorted by revenue, note hidden, three own aggregations and formats): Direct, Direct-One, Direct-Many and Direct-Default match, apart from the differences below.
- Not yet: `FormatEditor`'s popover and the header menu's panel are no longer used (Format… opens the card). Remove them, or reuse the panel, by phase 7.
- **Decided:**
  - Pivoting hides a column (and unpivoting shows it again if pivoting hid it) in the new UI only. The old UI is unchanged until it's removed.
  - The pivot-hide toast ("… is in the pivot now, so it's hidden as a column", with "Show it too") shows the first 3 times (a pref). For more than one column it says so in the Undo toast instead.
  - In the new UI, Shift-click on a grid header selects a run of columns; before, it added a sort key. Sorting by several columns is in the Sort boxes and the Sort shelf.
  - The selection and the open card are UI state: not saved in `.tad` files and not undone.
  - Scientific notation (which the mock-up doesn't have, and Tad's format editor did) is a fourth Format choice, Sci, after Custom. It takes decimal places but no 1,000s separators.
  - The integer default is now Auto, as on the boards (it was Custom with 0 decimals). Whole numbers look the same; an integer column's average shows its decimals. Saved views keep the integer format they have.
  - Decimal places go up to 10, as on the mock-up (Tad's editor allowed 20).
  - The digits row has no ↺ of its own (Format's covers it), so its controls use that room too. The stepper's buttons are 22px (24 on the mock-up), and the word "decimals" goes when the card is narrower than the mock-up's. With scroll bars that take room (15px), it goes at the default width.
  - A card's title keeps its width and its sub-line is cut short, so "4 columns" is never "4 co…".
  - Tad's record count column, Rec, is in the column list and counted in the Integer chip, as it was in the old list. The mock-up has no such column.
  - "Label leaf rows with" is under both shelves, as on the boards (it was between Pivot and Sort).
  - The shelf "Pivot" is "Rows", as on the boards; the empty shelves say "Drag columns here".
  - The boxes keep fixed accessible names ("Show revenue", "Pivot by region") with `aria-pressed`, and the selection boxes are "Select revenue".
  - The header menu's Format… opens the column's card in the sidebar (opening the sidebar if it's closed).
  - Esc on a Defaults chip closes its card, as Esc in the card does.
  - The "New column" + button waits for phase 3, and the Columns shelf for phase 4.

### Phase 2: done (2026-11-28)

- `colorScales.ts`: the mock-up's seven palettes, the ramp, the text colour on a cell, the gradients and the words (`test/colorScales.test.ts`).
- aggtree's `getLevelStats(depth, columns)`: each level's range of a column's (aggregated) values, with an SQLite test. PivotRequester asks for the levels on screen (and the leaves, when histograms are on), and reuses them while the filter, the pivots and the coloured columns' aggregations are the same.
- The grid: cell colours from the range of the row's level (the totals row, NULLs and a level of one value stay plain), a `column: value` tooltip on coloured cells, the legend bar under the header with the top level's range, and coloured histogram bars.
- The card's Colors (swatches; a dot for the type default's, a dark ring for an inherited choice, blue for the column's own), Low → high, and Center for diverging palettes. The type default's card has Colors and Low → high. The header menus have Color by value: for one column with Low → high and the colours' words, for a selection with "Mixed" and "Each column keeps its own range."
- The column list's colour tag (on, or off as its own setting), the select menu's "Colored", and a swatch on a Defaults chip whose type is coloured.
- Colour edits are in `columnEdits.ts` (`setColorPalette`, `setColorField`, `clearColors`, `setDefaultColors`) with unit tests; `journeys.e2e.ts` does journey 3's colour step and a type default that colours, with one column set not to.
- Fixed in reltab: on DuckDB, an extend after a groupBy that used an aggregated column went into the same SELECT, where the name means the input's column. It now selects from the grouped query (`reltab-duckdb` test).
- Screenshots of the app in the same view as phase 1, with North open and revenue coloured, checked against the mock-up's code for the boards: Direct, Direct-One, Direct-Many, Direct-Default (with the Integer default on) and the header menus match. The column menu's eighth swatch wraps to a second line, as it does on the mock-up (the menu is 236px wide there too).
- **Decided:**
  - A grid selection over coloured cells keeps their colours under a blue tint. The mock-up doesn't show this.
  - In dark mode the palettes are the same, with dark text on the light colours. The mock-up has no dark board.
  - Histogram bars take the leaf rows' range, so turning histograms on adds the leaf level's query when the leaves aren't open.
  - The By row (colour by another column) waits for phase 5, as planned.

### Phase 3: done (2026-11-28)

- reltab: `sqlExp(sql, type)` in an extend, through `toSql`, `getSchema` and the query reviver. `describeExpr` gives an expression's type or DuckDB's error. The safety check (`sqlExprCheck.ts`, with DuckDB's parser and the allow-list in `dialects/duckdbFunctions.ts`) refuses subqueries, other statements and unlisted functions. Every query's expressions are checked before it runs, export included. A refused function's message says what it is: there's no such function, it combines many rows into one, or it looks across rows.
- The base query is the table plus the working calculated columns, in order (DuckDB's lateral aliases let one use another). Filters, value lists, histograms, stats and export all start from it.
- The formula bar, as on the mock-up's scenes:
  - A one-line CodeMirror 6 editor.
  - Suggestions as the mock-up ranks them, with a panel showing a function's description or a column's sample values.
  - After a 300 ms pause, a check: first locally for unfinished input, then with DuckDB's describe, then a summary of the values over the rows.
  - Errors in plain words, with fixes ("Use quantity", "Add )", "Use ||" …).
  - The draft as a preview column (dashed header, tinted cells), scrolled into view.
  - A name for a finished partial template (revenue_per_quantity).
  - Add or Save, and Cancel. When editing, Delete column.
- Templates under "New column ›" in the header menu, and in the card's ⋯ as "New column from X…". They follow the mock-up's `templatesFor`, with examples from the column's middle row. The column list's + opens a custom expression.
- Display formats:
  - Dates by grain: `DateFormatOptions`, with a Format row in the card and Format… in the header menu for dates.
  - Month, weekday and quarter numbers as names, or as numbers.
  - Ranges (500–1,000), or the numbers.
  - Date parts show plainly (2026).
  - In pivot rows, these columns show their one value (Uniq).
- Edit, rename and delete: from the header menu, the card's ⋯ and the list's ƒx. Renaming rewrites references (by token). Deleting removes the column's sort keys, filters and pivots. Each is one ⌘Z step.
- Opening a view: a saved column that no longer checks is left out of the queries. Its users are left out too. It stays in the column list with a red ƒx that says why, and a toast says so. The view still opens.
- Tests:
  - `reltab-duckdb/test/calcColumns.auto.test.ts`: extends, lateral aliases, the reviver, the describe call and the safety check.
  - `tadviewer/test/calcColumns.test.ts`: names, tokens, references, renaming, the base query, order, auto-names, labels, date formats and templates.
  - `tadviewer/test/formulaErrors.test.ts`: the local check and DuckDB's errors in plain words, with fixes.
  - `e2e/calc-columns.e2e.ts`: a template's preview and Add; an error and its fix; suggestions; saved columns opened, fixed, renamed, deleted and undone; a filter on a calculated column, and its export.
- Screenshots of the app compared against the mock-up's code for the New column menu, Scene-Formula, Scene-Autocomplete and Scene-Error: they match, apart from the differences below.
- **Decided:**
  - DuckDB's `date_trunc` gives a TIMESTAMP (the mock-up's gives a DATE). The type tag says TIMESTAMP; the values still show by their grain (2026-03).
  - High or low cuts at the average, not the median, so one query gives the range and the cut.
  - The editor colours the SQL, which the mock-up's doesn't.
  - The placeholder's example uses the table's first two number columns, not "revenue / quantity".
  - The status line says "Checking…" while DuckDB checks.
  - Suggestions include the other allowed DuckDB functions once two letters are typed, after the mock-up's 33.
  - Deleting a column that others use deletes it at once. A toast then names the columns that stop working, with Undo, rather than asking first.
  - The card's "Show as" row stays after choosing numbers. On the mock-up it goes away, leaving only undo to get the names back. Ranges are also recognised from their SQL (`floor(x / 500) * 500`), not only from the template's format.
  - "New column from X…" in the card's ⋯ opens the templates as a submenu there. The mock-up's opens the header menu instead.
  - "Hour of the day" for timestamp columns, for journey 5's hour of pickup. The mock-up's dates have no times.
  - Date formats are for dates and for `date_trunc` columns. Timestamps with times keep Tad's format.
  - There's no default format for dates: the mock-up has no Date default card, so each date column has its own format (ISO until it's changed). This replaces the planned `defaultFormats.date`.
  - Export writes the flat rows with the working calculated columns.
- Not yet: a formula over aggregates (journey 4's margin, sum(profit) / sum(sales)) is one of phase 6's gaps. (Done since: phase 6, proposal 1.) Interrupting DuckDB queries is still left over from phase 0.

### Phase 4: done (2026-11-28)

- aggtree's `colPivot.ts`: the keys query (filtered as the view is, capped), the spread columns in the mock-up's order (keys, a subtotal after each group of outer keys, the total), the `CASE WHEN` columns added before the usual pivot, and their aggregations. SQLite tests cover sums, counts, averages, Uniq and the distinct count per key, NULL keys, date keys, subtotals and sorting by a key's column.
- ViewParams' `colPivot`, `values` and `colPivotOptions` are used: values above or below, oldest or newest first, label formats per pivot column, names for the values, showing the aggregation in the names, the total column and the subtotals.
- The sidebar:
  - Columns and Values shelves. Columns appears always, and Values when there's a column pivot. You can drag between Rows, Columns and Values; chips select their column, and Values chips choose the aggregation.
  - The Pivot box cycles Rows → Columns → off; a value's box sends it to Rows.
  - Pivoting hides the column, and taking it out shows it again, for columns as for rows.
  - The first values are the sorted number column, or else the first shown number column.
  - The header menu has "Pivot rows by X", "Pivot columns by X" and "Add to values", with their removes; the set menu adds or removes its numbers from the values.
- The grid:
  - The stacked header: a row for each pivot column, plus the values' row above or below. Neighbours with the same path share a cell, and totals reach down.
  - Clicking a leaf sorts by that key's column; shift-click adds it to the sort.
  - The value blocks have their type icon, "· Sum", the legend and the menu.
  - Totals and subtotals are plain and set off.
  - The pivot column's header is a button for the options popover; right-clicking a group cell opens it too.
  - A value's key columns share one colour range; totals aren't coloured.
- With no row pivots, there's one Total row and the pivot column says "All rows".
- The cap: 24 keys get columns. A note gives the count, with "Show all N" (up to 200) and, for dates, "Use its month" or "Use its quarter", or "Use ranges" for numbers. These make a calculated column, or reuse one with the same SQL, and pivot by it.
- Renaming or deleting a column updates the column pivot, the values, their names and the key columns' sorts.
- Tests: `tadviewer/test/colPivots.test.ts` (the stacked header, sorts, ranges, the shelf and role edits, renaming and deleting) and `e2e/col-pivots.e2e.ts` (journeys 2, 4 and 6, the Total row and the cap).
- Fixed on the way:
  - Export said it was done before the CSV file was written. It now waits for the file, which the Windows run of `calc-columns.e2e.ts` caught.
  - Two e2e checks that read the grid before it was updated now poll.
- Screenshots of the app compared against the mock-up's code for Direct-Pivot and Scene-Stacked, with values above and below, two values, no row pivots and the cap note: they match, apart from the differences below.
- **Decided:**
  - A key column's sort id is a string (`revenue@["2026-01-01"]`, `revenue@Σ["East"]` for a subtotal), not a `{column, key}` record, so sort keys stay `[string, boolean]` pairs. When the column pivot ends, such a sort stays on the shelf, unused, as on the mock-up.
  - Keys are sorted again on the client, so NULL comes last whatever the database does.
  - "Show all N" is a saved option (`colPivotOptions.allKeys`), limited to 200 keys.
  - Dropping on a shelf adds to its end, unless it's dropped on a chip, which it goes before.
  - A value block's top doesn't show the sort mark; the leaf it sorts by does, as on the mock-up.
  - The Total row has no expand toggle.
  - The key headers use the grid's tabular digits, which the mock-up's headers don't.
  - Export stays the flat rows, as planned.

### Phase 5: done (2026-11-28)

- The model: `columnColors[c].by` names a number column of the table other than c. If that column is gone, c's own values set the colours. Renaming and deleting columns keep it right (from phase 3), and `setColorBy` sets or clears it.
- The query:
  - Under a column pivot, the source is spread too, with key columns that aren't shown (`makeSpread`'s `sources` and `sourceOf`).
  - A coloured column's range is its source's. For a value, that's the source's key columns, on one range.
  - A cell takes the source's value from its own row, for the same key.
- What it shows, as on the mock-up's Direct-ColorBy:
  - The tooltip gives both values: "revenue in 2026-Q1: 261 · profit: 23".
  - The header has a "by profit" tag, whose tooltip says what the colours show and whether the source is hidden. A plain column widens for the tag.
  - The legend says "Colored by profit, …".
  - The column list row gets a "by profit" tag.
  - A histogram isn't coloured by another column, as on the mock-up.
- The By row:
  - It's in the card, after Colors, with Mixed for a selection and ↺ for "Color by its own values".
  - Its notes say when the source is hidden, and when the source has values below zero but the palette isn't diverging.
  - It's also in the header menu's Color by value, with "profit: red below zero, blue above".
- Tests:
  - `colorScales.test.ts`: the source's range, name, tooltip text and legend.
  - `colPivots.test.ts`: which columns can colour another, the edit, and the spread's sources.
  - `e2e/color-by.e2e.ts`: journey 4 with Sales by year coloured by the hidden Profit. It changes Profit's aggregation from the By list, goes back to its own values from the header menu, undoes, and ends the column pivot.
- Screenshots of the app in the Direct-ColorBy scene (product rows, order_quarter columns, revenue in Red to blue by profit, its card open), its By list and its header menu, and of a plain column coloured by another, compared against the mock-up's code: they match, apart from the differences below.
- Fixed on the way: phase 4's e2e tests wrote their files into the shared test-data folder, whose list of files `data-sources.e2e.ts` checks. Each test now writes into its own output folder.
- **Decided:**
  - The card's By is a list with a search (shown from nine number columns up), not the mock-up's select, as the walkthroughs asked for wide tables. The header menu keeps the mock-up's select.
  - In a pivoted view, the source's aggregation shows in the By button ("profit · Sum"), and changes at the foot of the list ("In pivot rows, profit shows Sum"). It's the source column's own aggregation, so it changes wherever that column shows.
  - The note about values below zero uses the top level's range of the source. The mock-up looks at the rows.
  - A value coloured by one of the column pivot's own columns isn't coloured.
- Not yet: journey 4's Margin needs a formula over aggregates (phase 6), so the journey's count of 24 actions waits for it. (Since phase 6's proposal 1, Margin is a calculated column set to Of the totals; the count hasn't been redone.)

### Phase 0's leftover, interrupting stale queries: done (2026-11-28)

- reltab: a query can carry a tag (`EvalQueryOptions.tag`) for the work it's for, and `DataSourceConnection.interrupt(tag)` stops that tag's running queries. It also works over the remote connection (Electron's main process).
- DuckDB: each query runs on its own pooled connection, so interrupting a tag interrupts just its connections. An interrupted connection is closed rather than reused, since DuckDB could keep the interrupt for its next query (`reltab-duckdb/test/interrupt.auto.test.ts`).
- PivotRequester tags each change's queries (the keys, tree, counts, ranges and rows). When the settings change again, it interrupts the old tag's queries, whose results it would drop anyway. The histograms' column stats aren't tagged.
- CI on Windows (builds 412 and 413) ran in a smaller window, where the grid doesn't render the columns out of view. The e2e helpers now scroll to them: `DomGrid.cellText`, `revealColumn` and `leafTitles`. `TAD_E2E_NARROW=1` runs the tests in 900 × 700 windows to check this locally.
- Export said it was done when the last rows were handed to the CSV stream, before the file was written (its last progress message was already 100%). It now says so once the file is written.

### Phase 6, a percentage format: done (2026-11-28)

- **Decided:** a percentage is a number format, `percent` on NumFormatOptions: the value × 100, with the format's decimal places and 1,000s separators, and "%". It applies to the value as stored, so 0.125 shows as 12.5%; there's no "already a percentage" choice (a column of 12.5s would need a calculated column, value / 100).
- **Decided:** the card's Format row has a fifth choice, "%", after Sci, as doc/cujs.md's count assumed (name, then Percent). It starts at 1 decimal place, or keeps the places of a format that has them, and the decimals and 1,000s row works as for Custom. The mock-up has no percentage, so this follows the row's existing pattern; please review.
- **Decided:** the Format panel (header menu, and the defaults) shows it as a Percent switch under Custom, like Scientific notation; the two are exclusive.
- Saved views keep it; views saved before it load without it.
- e2e: journey 2's survival rate shows as a percentage (col-pivots.e2e.ts).

### Phase 6, ordering a pivot's values: done for numbers and dates (2026-11-28)

- Weekdays, months and quarters from phase 3's templates are numbers with names, so they're in calendar order, down the side and across the top.
- **Fixed:** row pivots sorted numbers as text (hours as 0, 10, 2, 23, 9), since the tree sorts on its text `_path` columns. aggtree now sorts a number pivot's level by its value, cast back (`_pathOrd` columns). This was in the old UI too.
- e2e: journey 5 (col-pivots.e2e.ts): hours down the side and weekdays across the top, from the templates.
- **Not done:** an order of your own for text values (Low, Medium, High). It needs a design: perhaps dragging a pivot's values into order, or sorting the pivot by another column. Please say if it's wanted.

### Phase 6, the rest: designs for review (2026-11-28)

These items change what the UI offers, and the mock-up doesn't cover them, so they're proposals; nothing is built yet. Each has a recommendation.

**1. Formulas over aggregates** (journeys 4, 5 and 8).
- **Proposed:** a calculated column gets one more aggregation, "Of the totals". The formula is worked out from its inputs' totals, rather than totalling the formula, as Excel's calculated fields do. So Margin = Profit / Sales shows sum(Profit) / sum(Sales) in each group.
  - It goes in the existing Aggregate menus (the card, the Values chip and the header menu), with the formula it stands for beside it: "sum(Profit) / sum(Sales)".
  - Each input is summed. Each input by its own aggregation would be more flexible, but harder to explain.
  - Journey 5's tip percentage then offers both: Avg (the average trip's percentage) or Of the totals (all tips ÷ all fares).
- **Alternative:** aggregate functions in the formula itself, `sum(Profit) / sum(Sales)`, as in Tableau. It's more general, but such a column has no value on a single row: leaf rows would be blank, it couldn't be filtered, and the formula bar would need a second kind of column.
- **Work:**
  - reltab's AggColSpec gets an expression form (the plan's note).
  - aggtree's groupings, sort queries and level ranges use it, and so do column pivots (each input inside its CASE).
  - calcColumns' tokenizer already finds the references to rewrite.
  - Medium to large.

**2. Sorting by a column's colours.**
- **Proposed:** when a column is coloured by another, its header menu's sort items gain "Sort by Profit (the colors)", high to low and low to high. This puts the source on the Sort shelf, aggregated as the colours are, since phase 5's By aggregation is the source's own.
- **Work:** small.

**3. Comparing pivoted columns** (journey 8: a vendor's growth from one year to the next).
- **Proposed:** a "Show as" choice on a Values chip under a column pivot, like Excel's "Show values as". It has three options: the values (as now), the change from the previous column, and the % change from the previous column.
  - The leaf headers keep their keys, and the block's title says "Sales · Sum · % change".
  - The first key's column is blank, and Total stays a total.
  - The shown numbers are computed in SQL over the spread, so they sort and colour like any other.
- **Work:** medium. It's an outer query over the spread's columns.

**4. Spotting repeated rows** (journey 8 repeats two months).
- **Proposed:** a New column template, "Times this row appears": a count over every column, as a window. Filtering it > 1 shows the repeats, and pivoting by it counts them. This uses what's there, and it costs one query only when it's asked for.
- **Alternative:** a Filter menu item, "Only rows that appear more than once", plus "· N repeated" in the footer.
- **Work:** small to medium. A table with many columns makes a long formula, so the template might write it as `count(*) OVER (PARTITION BY COLUMNS(*))` if DuckDB allows that.

**5. An order of your own for a text pivot** (Low, Medium, High), from the item above. Perhaps drag a pivot's values into order in its chip, or sort the pivot by another column. It's needed less than 1–4.

### Bug fix: histograms of calculated columns (2026-11-28)

- **Reported:** on movie_metadata.csv, a column profit = gross - budget, then Show histograms: a SQL error ("Referenced column "profit" not found").
- **Cause:** reltab put an extend in the same select list as the column it used, relying on DuckDB's lateral aliases. The histogram query then projected that list down to its bin columns, dropping `gross - budget AS profit` while `bin` still referred to it. A calculated column that uses another (rev4 = rev2 * 2) broke the same way when projected without rev2.
- **Fix:** an extend that uses a column worked out in the select list beneath it (or might, as SQL's references aren't known) now selects from it as a subquery (`canExtendInPlace` in reltab's toSql.ts).
- Tests: `reltab-duckdb/test/calcHisto.auto.test.ts`, and "histograms of calculated columns" in calc-columns.e2e.ts.

### Bug fix: deleting a calculated column crashed the window (2026-11-28)

- **Reported:** Delete column on profit gave a white window, with errors about profit on the console. Deleting only ever changes the view (the calculated columns, and the settings that name the column); the table isn't touched.
- **Cause:** profit had a filter. The filter bar keeps its own copy of the chips and reloads it from the view's filter in an effect, after the next render. That render drew profit's chip and looked up its type in a schema that no longer had it, so React unmounted everything. A chip added but not applied yet did the same, since the delete never changed the view's filter.
- **Also:** undoing the delete crashed the window too. The histograms and the rows come back from separate requests, and the histograms (with the column) arrived first; the histogram row looked the column up in the rows' schema.
- **Fixes:** the filter bar shows, and builds its queries from, only the chips whose columns the view has, and drops the others when the schema changes. The grid's histogram row and the column pivot's value headers skip a column the rows' schema doesn't have yet. The selection is pruned when the calculated columns change, so a deleted column isn't left "1 selected".
- Test: "deleting a calculated column that's filtered, coloured, selected and in the histograms" in calc-columns.e2e.ts. It checks for no page or console errors, through the delete and its undo.

### Bug fix: a NULL pivot group sorted last (2026-11-28)

- **Reported:** on movie_metadata.csv, sorted by gross (Avg), descending, a two-level pivot (country, director_name) seemed off.
- **Checked:** every group's average in the tree (all 66 countries and all 2,776 country × director groups) matches SQL, and so does the order, in both pivot orders, except for one thing.
- **Cause:** the tree gets each level's sort values by joining on its `_path` columns (`USING`), and NULL doesn't equal NULL, so a group whose key is NULL (no country, or no director) had no sort value and went last, whatever its value.
- **Fix:** reltab has a null-safe left join (`"LeftOuterNullSafe"`: `ON a IS NOT DISTINCT FROM b`, or `IS` in SQLite, selected from as a subquery), and aggtree uses it for the sort values.
- Test: "a group whose pivot key is NULL is sorted with the others" in aggtree.test.ts.

### Change: Automatic shows an integer column's averages as whole numbers (2026-11-28)

- **Reported:** on movie_metadata.csv, with gross (an integer column) averaged in a pivot, Automatic showed each average with as many decimals as fit in 12 significant digits (62,256,524.3333 next to 62,453,315), so the longer numbers looked far bigger.
- **Agreed with the user:** round in the display, not in SQL, so sorting, colours, exports and copies keep the exact average.
- **Now:** under Automatic (the type default or the column's own), an integer column's values show as whole numbers, averages included, rounded half away from zero (never "-0"). An average takes its column's type's format, though the query types it as real (`ViewParams.formatKind`; GridPane passes the table's schema). Real columns, Custom decimals, % and Full precision are as before, and so are the column card's "Shows …" and the format editor's previews, which follow the same rule.
- **Decided:** a deviation from the mock-up, whose Automatic shows 12 significant digits for every value.
- **The cost:** an average of a small-integer column shows rounded until its format changes. A 0/1 column's average (journey 2's survival rate) shows as 0 or 1 until it's a percentage.
- Tests: "Automatic, for an integer column" in numFormat.test.ts, "an average's format" in viewParams.test.ts, and journeys 1 (the totals row's Avg) and 2 (the survival rates) in the e2e tests.

### UI nits from the user's review (2026-11-28)

- **Clearing a search:** every column search (the sidebar's, Filter's, the card's By list, and the leaf label's) has an × once it has text, as a filter chip's ×. A click clears it and leaves the focus in the field. Esc clears it too. In a popover the first Esc clears the text and the second closes the popover (`SearchField` and `keepOpenWhileClearing` in ColumnSearch.tsx).
- **"Label leaf rows with"** is the column list that Filter has: a search (for more than 8 columns), type marks, A to Z, a tick on the choice, and Nothing first. It's `ColumnSelect`, which the card's By list now uses too.
  - **Decided:** a deviation from the mock-up, whose leaf label is a plain select (the user asked for it).
- **Rearranging the shown columns:**
  - An eye button beside the sidebar's search lists only the shown columns, in the grid's order, so they're next to each other and can be dragged into order. Its search reads "Find among N shown columns" and the All row reads "All N shown".
  - A column hidden while the list has only the shown columns keeps its row, dimmed as hidden rows are, so that its Show box doesn't go from under the pointer. The row goes when the list is next filtered (the eye, or the search).
  - The All menu's "By setting" has Shown, beside Hidden.
  - **Decided:** the eye is a toggle like A to Z, and isn't remembered between sessions (A to Z is), so the list never opens with columns missing.
- **Proposed, not built:** dragging column headers in the grid to reorder them. See "Rearranging columns in the grid" below.

### Rearranging columns in the grid: a design for review (2026-11-28)

The order the user cares about is the grid's, so the grid is the most direct place to change it. Spreadsheets and most table tools let you drag a header.
- **Proposed:**
  - A header can be dragged left or right. A drop line between headers shows where it will go, and the grid scrolls when the pointer nears its edge. A drop calls `moveColumn`, so it's one undoable step, as a drag in the list is.
  - The pointer becomes a grab hand over a header's name, so the drag isn't a hidden step.
  - A short move is still a click, as now (selecting the column). The resize handle at a header's edge keeps its own drag.
  - The pivot column stays first. A column pivot's columns move as blocks: dragging a value's block reorders the Values shelf.
  - For the keyboard, the header menu gets "Move left" and "Move right".
- **Rejected:** listing the shown columns first in the sidebar (then the hidden ones). It would make rearranging easy, but every Show click would move a row from under the pointer. Showing and hiding are much more common than rearranging (journeys 1, 4 and 6 show or hide 3 to 79 columns), and rows that stay put were a deliberate choice of the mock-up.
- **A journey to score it:** on movie_metadata.csv (28 columns), show only movie_title, director_name, title_year and gross, in that order. In the file they're the 12th, 2nd, 24th and 9th.

  | | Actions | Moves | Mode changes | Hidden steps |
  |---|---|---|---|---|
  | Before | 7: hide all, 4 Show boxes, 2 drags of 10 and 15 rows (past hidden ones, scrolling) | 1 | 0 | 0 |
  | Shown-only list (built) | 8: the same, the eye, and 2 drags within 4 rows | 1 | 1 (the list's contents) | 0 |
  | Header drag (proposed) | 7: hide all, 4 Show boxes, 2 header drags | 2 (list, then grid) | 0 | 0 with the grab hand, 1 without |

### Settings for a selection, and colouring any column by another: done (2026-11-28)

Two challenges from the user's review. The user approved both designs below, and they're built (see "Built" at the end). The mock-up has three boards for them: settings for a selection under the summary row, row labels and totals coloured under a column pivot, and a text column coloured by a number column.

#### 1. Settings for a selection have a place of their own

**The problem.** To format all the columns, you tick the All box and then open one column's card, using its chevron, which shows only on hover. A plain click on the name would instead select that column alone and drop the rest. The card then applies to the whole selection, yet it sits under one member, as if it were about that column. This is the same fault the review of type defaults found: settings for a group must have a place of their own, never only through one of its members.

**What other tools do.** Two patterns are well established, and Tad has only the second:
- **The selection's own header** (Gmail, Google Drive, Notion, Airtable, Linear; Material's contextual action bar). While items are selected, the list's header shows "3 selected", and that is where actions for the set start.
- **Any selected item as a handle** (Excel, Sheets, Finder). Right-click any selected item and the menu acts on them all. Tad's grid headers and row chevrons already do this.

Panels that show "Mixed" (Figma's, Finder's Inspector) are left out, because Tad has no implicit panels.

**Proposed:**
- **The summary row** ("All 10", "3 selected") gets a chevron in the slot it already reserves, above the rows' chevrons. It opens the same card, under the summary row, for the set:
  - with a selection, for the selection ("Settings for the 3 selected");
  - with none, for every listed column, selecting them: "Settings for all 10", "for all 4 matching" after a search, or "for all 5 shown" when only the shown columns are listed.
- **The card's heading names its set,** since a set's card isn't under a column of its own: "3 selected: budget, gross, imdb_score", or "All 4 matching “price”".
- **Unchanged:**
  - A member's chevron still opens the set's card under that member, where the pointer is (the second pattern).
  - The All menu still only selects, so the summary row keeps one purpose per control.
  - The All row's Show box still shows or hides every column.
- **Rejected:**
  - "Settings for the selected" as an item in the All menu: two actions, inside a menu that selects.
  - A labelled "Edit" button that appears with a selection: a second idiom on a row that already has the chevron.

| Operation | Now | Proposed |
|---|---|---|
| A setting for every column | 1 + 1 + the setting: the All box, then a member's chevron (a hover-only step) | 1 + the setting: the summary row's chevron |
| A setting for the columns matching a search | 1 + 1 + 1 + the setting: the search, the All box, a member's chevron | 1 + 1 + the setting: the search, the chevron |
| A setting for every number column | 2 + 1 + the setting: the All menu (Numbers), then a member's chevron | 2 + 1 + the setting: the All menu, then the chevron |
| Hidden steps | 1 (the hover-only chevron; a click on the name instead loses the selection) | 0 |
| Where the card is | Under a member | Under the selection's own row |

In the journeys, the operations in the table above are the only ones this changes. It's small to build: `openCard` already selects and opens a card, and the card already applies to its targets.

#### 2. Colouring any column by another, including the pivot column

**The problem.** Colours can come from another column, but only number columns can be coloured. Group labels (the pivot column) can't be coloured at all. Under a column pivot, the labels are the only cells for a row as a whole, so a row's overall value can't be shown, only each key's.

**The rule proposed:** a column's colours apply wherever its values appear.
- **Any column can be coloured by a number column:** a text, date or boolean column takes its colours from a number column's value in the same row. In a pivot, it uses the group's aggregate of that column. Only number columns can be coloured by their own values.
- **A pivoted column's colours colour its level in the pivot column.** Colour country by gross, and each country's label cell shows its gross. Colour director_name by imdb_score, and the director labels show their imdb_score. The leaf label column colours the leaf rows' labels the same way.
- **Under a column pivot,** a label takes the row's overall aggregate of the source: across all the keys, as the totals are. The cells take each key's value, as now. For example, Sub-Category labels coloured by overall Margin, and the cells by each year's Margin.

**Where it's set:**
- **The same card, with the same Colors and By rows,** so there's no new control. A pivoted column is in the list (hidden, with its Rows tag) and as a chip on the Rows shelf; either opens its card.
- **For a column that isn't a number,** a swatch colours it by a source chosen the way Values' first column is: the sorted number column, or else the first shown number column. The By row appears with that source, and the grid shows the result at once. The By list doesn't offer "Its own values" for such a column, and ∅ turns its colours off.
- **The card notes where the colours go:** "Colors the country labels in the pivot column".
- **The pivot column's header popover** (the column pivot options, also opened by right-clicking a group cell) gets a Colors section, with one By row per level, so the labels can be coloured from the grid too. These are the same settings as the pivoted columns' cards, not a copy.
- **What it shows:**
  - The pivot column's header gets the "by gross" tag, one per coloured level.
  - The legend gives a line for each level.
  - A label's tooltip gives the value: "USA · gross: 3.2B".
  - Each level has its own range, as numbers already do.
  - The Total row stays plain.

**It's cheap to build.**
- The pivot query already aggregates every column, also under a column pivot (`aggtree.ts`, `aggCols = baseSchema.columns`), so a label's colour needs no extra query.
- The level ranges already cover a source's columns.
- The work is in four places:
  - `columnColors` allows any kind with `by`;
  - the default source;
  - the pivot column's cells in the grids;
  - the popover's Colors section.

**Not proposed:**
- **Colours for a text column's own values** (a colour per category, like a legend's): a different feature, with its own limits (eight colours at most, then Other).
- **Colours for a column pivot's own columns,** whose values are the header.
- **Colours for the Total column.**

**What it changes in the journeys:**
- **Journey 4, Superstore:** the Sub-Category labels coloured by overall Margin show which sub-categories lose money across all four years. The cells still show each year. It takes 3 more actions: Sub-Category's chip, a diverging swatch, then By: Margin, for 24 → 27.
- **Journey 6, CO₂:** the country labels coloured by co2_per_capita, averaged over all years, give the per-person view that round 3 found missing. The countries stay ranked by total. It takes 3 more actions, for 30 → 33.
- **Journey 8, Iowa:** the category labels coloured by price per liter (hidden) keep the cells free for sales by month. It's about the same cost as colouring sales by it.
- **Journey 1, Movies:** the director labels coloured by imdb_score add "and are they any good?" to the top grossers, in 3 actions. It isn't the journey's question.
- **Journeys 2, 3, 5 and 7:** no change. In journey 7, the "by" tags in the pivot column's header and in the legend keep the labels' colours from being misread.
- **Flat tables:** a name column coloured by a measure, such as movie_title by gross. One coloured label column reads more quickly than every cell coloured.

**For the user to decide:**
- Is "a column pivot's row as a whole, on its label" what was meant by "when there are column pivots"? Or was something else missing, such as colouring the Total column?
- Should a text column's swatch choose the source as proposed, or should the By row ask for one before anything is coloured?

**The user's answers:**
- **On column pivots:** "please think through column pivots and make sure it makes sense and is consistent with the rest of the design". The user wasn't sure leaving the Total column plain was right, and noted that row pivots colour aggregate cells.
- **On the default source:** the sorted number column is "a great default" for text columns.

#### Built

- **Settings for a selection:**
  - The summary row's chevron opens the card for the selection, or (with none) for every listed column, which it selects. The card goes under the summary row and is named for its set: "3 selected", "All 10", or "All 4 matching “price”".
  - The same chevron closes the card and clears the selection.
  - The card stays there while the selection changes (⌘-click, Shift-click). A plain click on a row moves it to that row.
  - In `columnSelection.ts`, the selection's own place is `cardAt = SET_CARD`.
- **Colouring any column by another:**
  - Any column with a number column to go by can be coloured: in the card, from the header menu, and in the Row labels popover. A text, date or boolean column's By list has no "Its own values".
  - A pivoted column's colours colour its labels in the pivot column, and the leaf label column's colour the leaf rows' labels. A label's tooltip gives the source's value ("East · Sales: 1,047").
  - The pivot column's header shows a "by" tag for each source and a legend.
- **Tests:**
  - Unit tests for the default source, colouring a text column, the range options, the spread's subtotal sources and the selection's card.
  - Two e2e tests: `view-sidebar.e2e.ts` for the selection's card, and `color-by.e2e.ts` for a text column and the row labels.
  - The two column-pivot e2e tests now expect the Total column to be coloured.

**Decided:**
- **Under a column pivot, the totals are coloured, each kind of column on a range of its own.** In each row level, the keys of a value share one range, each subtotal level has its own, and the Total column has its own. The Total column takes the source's value for the row as a whole, as a label does. This is the row pivots' rule (each level of aggregates has its own range) applied to the columns. One range for keys and totals together would leave every key pale beside the totals.
  - The Total row is coloured across its keys and across each subtotal level. Its lone grand total stays plain: it's a range of one value.
  - Without a column pivot, the Total row stays plain, as before.
  - This changes the design, which proposed the Total column and Total row stay plain.
- **The labels' colours have a popover of their own, Row labels.** It opens from the pivot column header's row part, with row pivots whether or not there's a column pivot. It has one level per pivoted column (and the leaf label column), each with swatches and a By list.
  - This deviates from the design, which put a Colors section in the column-headers popover. That popover exists only under a column pivot and is about the column headers.
  - The mock-up does the same.
- **A number column that's pivoted and coloured by its own values** colours its labels on the leaf rows' range of its values: a group's key is one of those values.
- **A text column's source** is chosen when it's first given a palette: the sorted number column, or else the first shown number column, or else Values' first number column. The choice stays when the palette changes. ∅ removes the colours, and the source with them.
- **Several columns' card goes under the summary row** when opened from a header menu's Format… or a type default's "Select the N … columns". One column's card still goes under its row, and a member's chevron still opens the set's card under that member.
- **A shown-only list (the eye) adds "shown"** to the chevron's title and the card's name ("All 5 shown"), as in the summary row's own label. The mock-up has no shown-only list.
- **The pivot column widens for its "by" tags.** A plain column already widens for its tag. If the pivot column is narrowed by hand, the tags shrink before the title.

### Phase 7: the old UI and grids removed (2026-11-29)

- The old UI (`TAD_UI=blueprint`), SlickGrid, the Glide spike and both switches are gone, with Blueprint, react-dnd, `slickgrid-es6`, `@glideapps/glide-data-grid`, Less, Sass and normalize.css. The details are in `doc/ui-todo.md`, step 8.
- **Decided:** the global rules the new UI still relied on are kept in `components/ui/base.css`, so nothing changes visually. Its rules can be folded into `ui.css` over time.
- **Decided:** the grid's loading indicator is the new UI's (`LoadingOverlay`), as the app pane's already was.
- CI runs the UI tests once per platform now, without the old UI's second run on Linux.

### Phase 6, proposal 2: sorting by a column's colours: done (2026-11-29)

- A column coloured by another has two more sort items in its header menu: "Sort by Profit (the colors), high to low" and "low to high". They put the source on the Sort shelf, so pivot rows sort by the source aggregated as the colours are. Clear sort removes either.
- e2e: `color-by.e2e.ts`, regions sorted by a hidden Profit.
- **Decided:** high to low comes first: sorting by colours is usually to bring the strongest to the top. The items use the source's sort, so the Sort shelf shows Profit rather than a new kind of key.

### Phase 6, proposal 4: spotting repeated rows: done (2026-11-29)

- Every column's New column menu ends with "Times this row appears": a column, `copies`, of `count(*) OVER (PARTITION BY <every column of the table>)`. Filter it to more than 1 to see the repeated rows, or pivot by it to count them.
- **Decided: calculated columns can use windows.** The template needs one, so the safety check now accepts `… OVER (…)` with the usual aggregates and the ranking and offset functions (`WINDOW_FUNCTIONS` in reltab's sqlExprCheck.ts), still checking everything inside. So running totals, ranks and each group's share also work as custom expressions. A function written without OVER says to add it.
- **Fixed in reltab:** a filter no longer joins the WHERE of a select that computes a window, which would have applied it first. So a window counts the whole table, whatever the view's filters.
- **Decided:** the partition lists the table's columns, not `COLUMNS(*)`: DuckDB expands `COLUMNS(*)` into a window per column, and the safety check refuses `*`. The formula is long for a wide table, but it says what it does and can be edited.
- **Decided:** the menu offers it under every column, since it's about the row; its example says "1 if it's unique" rather than a computed value.
- The window runs with each query of the view (each page of rows), so on a very large table the view is slower while the column exists.
- Tests: reltab-duckdb's window tests (the check, and counts under filters), the template's unit test, and an e2e test in `calc-columns.e2e.ts`.

### Phase 6, proposal 1: formulas over aggregates ("Of the totals"): done (2026-11-29)

- A calculated column whose formula names number columns has one more aggregation, "Of the totals": its formula worked out from its inputs' sums. So Margin = Profit / Sales shows sum(Profit) / sum(Sales) in each group, in the totals row and under each key of a column pivot.
- It's in the Aggregate choices of the header menu, the column card, the Values chip and the By picker. The formula it stands for shows under the choice ("= sum(Profit) / sum(Sales)") and in its tooltip.
- Leaf rows keep their own value (the row's margin), so the column can still be filtered and its histogram is the rows'.
- Groups sort by it, and colours by value use its group values.
- **In reltab:** an `AggColSpec` can be `{ id, formula }`, an `AggFormula`. That's SQL with a slot for each input's aggregate, filled in when the query is rendered. Its SQL goes through the calculated columns' safety check, with the slots as NULLs.
- **In aggtree:** the tree's aggregation map takes formulas (`AggSpec`), for its levels, sort queries, level ranges and totals. Under a column pivot, each input gets a column for each key (inside the key's CASE), so each key's value is the formula of that key's own totals.
- **Decided:** each input is summed, as proposed. It's offered only when every column the formula names is a number, and not for a window (which already looks across rows).
- **Decided:** a column set to Of the totals goes back to its type's default if its formula is edited so that it no longer qualifies; the setting itself is kept.
- **Decided:** the column list's tag and the Values chip say "Of totals", which is shorter. The menus and the column pivot's block title say "Of the totals".
- **Not yet:** the column list's row is tight with both the fx mark and the tag, so a short name like Margin shows as "M…". The row's layout needs a look.
- **Not done: filtering on totals** (a HAVING filter, #131). It needs a design: which level of the pivot a filter on a group's total applies to, and how its chip differs from a row filter's.
- Tests:
  - reltab-duckdb: a formula equals the average it should, and a forbidden function is refused.
  - aggtree's `formulas.test.ts`, on DuckDB: groups, the totals row, the leaf rows, sorting, and per key under a column pivot.
  - Unit tests of the formula (`totalsFormula`) and of the view's setting.
  - e2e: "a margin of the totals, and Sales shown as the % change…" in `col-pivots.e2e.ts`.

### Phase 6, proposal 3: comparing pivoted columns ("Show as"): done (2026-11-29)

- A Values chip's menu has "Show as" under its aggregations: Values, Change from the previous, and % change from the previous. The chip reads "Sum · % change", and so does the value's block title ("Sales · Sum · % change"). A column's sort chip and tooltip say "Sales in 2023, % change".
- The first key's column is blank, and the total stays a total. Subtotals compare with the previous subtotal at their level.
- A % change shows as a percentage with one decimal place (12.5%), whatever the value's format; a change keeps the value's format.
- The changes are computed in SQL, as formulas over the keys' aggregates (built on proposal 1's), so they sort and colour like any other column. Keys get their own colour range, as before, so the total's size doesn't swamp the changes.
- A change has no value in a single row, so leaf rows are blank in those columns.
- **Decided:** % change is (this − previous) / |previous|, so a loss shrinking toward a profit reads as an increase. It's blank where the previous is 0.
- **Decided:** "previous" is the key before in the keys' order. With Newest first, that's the column to the right, so the newest column shows its growth and the oldest is blank.
- **Decided:** when keys are nested (Year › Quarter), a key compares with the one before it across the outer keys: Q1 2024 with Q4 2023.
- Changes are plain arithmetic, so they skip the DuckDB-only safety check (`isPlainArithmetic`) and work on every data source.
- It's stored per value in the column pivot options (`showAs`).
- Tests: aggtree's `formulas.test.ts` (change, % change, with the newest first, of a formula, and the leaf rows), and the e2e test above, which checks East's % changes, the total, the margins under each year and a sort by 2023's % change.

### Phase 6, proposal 5: an order of your own for a text pivot: not built (2026-11-29)

- Left for your decision. The proposal had no recommendation ("needed less than 1–4"), and each design adds UI the mock-up doesn't have:
  - an order editor in the pivot's chip (drag the values; what happens to values added later; a cap for long lists);
  - or a "Sort keys by" column for a column pivot.
- **What works now, for row pivots:** a calculated column such as `CASE priority WHEN 'Low' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END`, aggregated by Min, and the pivot sorted by it. Column pivots' keys are always in value order (A–Z, or newest first).
