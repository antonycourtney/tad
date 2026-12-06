# Critical user journeys for the view controls

A fixed set of tasks for judging designs of Tad's view controls: the sidebar, the header menu, the filter bar, and the proposed new columns, column pivots, colours, bars and charts.

Each journey describes a finished view and the operations that build it, without assuming any particular UI. To judge a design, walk each journey through it and count the costs below. The journeys use public data, or (journey 9) a sample anyone can make, so anyone can repeat them. Journey 1 rebuilds a report that ships with Tad.

## Scoring

Walk the journey from its starting state by the most direct path that a user who knows the design would take. Count:

- **Actions:** clicks, drags and key presses.
  - Typing a search or a value counts as one.
  - Opening a menu and picking from it counts as two.
  - Scrolling isn't counted.
- **Moves:** each time attention has to go to a different area: the column list, the shelves, a settings panel, a popover, the grid, a header menu, the filter bar. Going back counts again.
- **Mode changes:** each time the user switches a control that changes what other controls mean (such as Layout / Aggregation / Format), and each time a panel's contents change under them.
- **Hidden steps:** steps that use something not visible until you know it's there: a key, a right-click, a hover-only button, a drag with no drop hint.

Also note:
- whether the grid shows the result after each step;
- the first step a newcomer would have to search for.

Lower is better on every count. The counts aren't added together, though: two extra clicks in one place cost less than one trip to a distant panel.

Unless a journey says otherwise, it starts like this:
- the file has just been opened;
- every column is shown, in the file's order;
- nothing is pivoted, sorted or filtered;
- the sidebar shows View settings.

## The journeys

### 1. Movies: the top-grossing directors in each country

Rebuilds `packages/tad-app/csv/movie-grossByCountryDirector.tad`.

- **Who:** an analyst showing a colleague which directors' films earn the most in each country, with a link to each film.
- **Data:** `packages/tad-app/csv/movie_metadata.csv` (5,043 films, 28 columns; the IMDB 5000 set from Kaggle).
- **Finished view:**
  - Rows: country › director_name, with each film's row labelled by its title.
  - Columns: gross and movie_imdb_link only; 26 of the 28 are hidden.
  - Sorted by gross, highest first, so the biggest countries and directors come first.
  - USA is open, and under it Steven Spielberg and Tim Burton.
  - Links show as links (the Text default).
- **Operations:**
  1. Hide all the columns except gross and movie_imdb_link.
  2. Pivot by country, then director_name.
  3. Label the leaf rows with movie_title.
  4. Sort by gross, descending.
  5. Open USA, Steven Spielberg and Tim Burton.
- **Variant 1b** (`movie-grossByDirectorWithFilter.tad`): also show budget, and keep only films that have a gross and a budget of at least $10M (three conditions).
- **Tests:**
  - the layout basics;
  - showing a few columns out of many;
  - the pivot's order;
  - a filter with several conditions.

### 2. Titanic: who survived

- **Who:** someone opening Tad for the first time, on a famous small dataset.
- **Data:** the Titanic passenger list, with copies on GitHub and Kaggle. It has 891 rows and 12 columns: PassengerId, Survived (0 or 1), Pclass, Name, Sex, Age, SibSp, Parch, Ticket, Fare, Cabin, Embarked.
- **Finished view:** a 3 × 2 table, with Pclass down the side and Sex across the top. Each cell holds the survival rate (the average of Survived, as a percentage) and the number of passengers.
- **Operations:**
  1. Pivot rows by Pclass.
  2. Pivot columns by Sex. *(Proposed: column pivots.)*
  3. Show Survived, aggregated by Avg, as a percentage, and hide everything else.
  4. Show the number of passengers. *(Today this comes from the pivot column's row counts, or from Count on PassengerId.)*
- **Tests:**
  - The first five minutes: can a newcomer find pivoting unaided?
  - Changing one column's aggregation.
  - A column pivot.
  - A percentage format, which Tad doesn't have today.

### 3. Penguins: compare species

- **Who:** a student comparing the measurements of three species of penguin.
- **Data:** Palmer Penguins, from the palmerpenguins project on GitHub. It has 344 rows and 8 columns: species, island, bill_length_mm, bill_depth_mm, flipper_length_mm, body_mass_g, sex, year.
- **Finished view:**
  - Rows: species › sex.
  - Columns: the four measurements, each the **average** rather than the sum.
  - The two bill measurements with 1 decimal place; flipper length and body mass with none.
  - Body mass coloured by value, heavier darker. *(Proposed: colours.)*
- **Operations:**
  1. Pivot by species, then sex.
  2. Hide species, island, sex and year. (Pivoting by a column doesn't hide it.)
  3. Change the aggregation of four columns to Avg.
  4. Format two columns with 1 decimal place.
  5. Colour body_mass_g.
- **Tests:**
  - the same change to several columns at once (aggregation and format);
  - type defaults versus a column's own setting.

### 4. Superstore: where the profit is

- **Who:** an analyst doing the classic BI exercise on Tableau's sample data.
- **Data:** Sample – Superstore, which ships with Tableau; copies are on Kaggle. It has about 10,000 order lines in 21 columns, including Order Date, Region, Category, Sub-Category, Sales, Quantity, Discount and Profit.
- **Finished view:**
  - Rows: Region › Category › Sub-Category.
  - Columns: each order year, and under each year Sales, Profit and Margin.
  - Margin is total profit ÷ total sales, as a percentage. It's a ratio of sums, not an average of each line's ratio.
  - Profit and Margin are coloured red for losses, blue for gains and grey at 0.
  - Sales and Profit show as whole dollars, with thousands separators.
- **Operations:**
  1. New column: the year of Order Date. *(Proposed.)*
  2. New column: Margin = Profit / Sales, aggregated as sum(Profit) / sum(Sales). *(Proposed. It needs a formula over aggregates; see Gaps.)*
  3. Pivot rows by Region › Category › Sub-Category, and columns by the year.
  4. Show only Sales, Profit and Margin.
  5. Format Sales and Profit with no decimals, and Margin as a percentage.
  6. Colour Profit and Margin with a diverging palette centred on 0.
- **Tests:**
  - new columns;
  - a column pivot with several values;
  - diverging colours;
  - formats on a few columns.

### 5. NYC taxis: when do people tip?

- **Who:** a data engineer exploring a month of trip records.
- **Data:** one month of NYC TLC yellow taxi trips as Parquet, from the NYC TLC trip record page. It has about 3 million rows and 19 columns, including the pickup and drop-off times, trip_distance, payment_type, fare_amount, tip_amount and total_amount.
- **Finished view:** a heatmap. The rows are the hour of pickup (0–23) and the columns are the day of the week (Mon … Sun). Each cell is the average tip as a percentage of the fare, coloured.
- **Operations:**
  1. Filter: payment_type = 1 (card) and fare_amount > 0. Cash tips aren't recorded.
  2. New columns: the hour of pickup, the day of the week of pickup, and tip_pct = tip_amount / fare_amount. *(Proposed.)*
  3. Pivot rows by hour and columns by day of the week, with the days in calendar order, not A–Z.
  4. Show only tip_pct, aggregated by Avg, as a percentage.
  5. Colour tip_pct.
- **Tests:**
  - filters and new columns on a large file;
  - date-part templates;
  - ordering a pivot by something other than its labels' text;
  - a heatmap.

### 6. CO₂: a wide table

- **Who:** a journalist working with Our World in Data's CO₂ dataset.
- **Data:** `owid-co2-data.csv` from the owid/co2-data repository on GitHub. It has about 50,000 rows and 80 columns, including country, year, iso_code, population, gdp, co2, co2_per_capita and share_global_co2.
- **Finished view:**
  - Countries only, without World, the continents or the income groups.
  - Rows: country. Columns: decade, from the 1950s to the 2020s. Each cell: the average CO₂ per person.
  - All 8 decade columns show 1 decimal place and are coloured on the same scale.
  - Sorted by the 2020s value, highest first.
- **Operations:**
  1. Filter: iso_code is not NULL.
  2. New column: decade, the year rounded down to a multiple of 10. *(Proposed.)*
  3. Pivot rows by country and columns by decade.
  4. Show only co2_per_capita, aggregated by Avg (79 of the 80 columns hidden).
  5. Format it with 1 decimal place and colour it; every pivoted column follows.
  6. Sort by the 2020s column.
- **Tests:**
  - finding a few columns among many, and showing only one;
  - many pivoted columns that should be formatted and coloured as one;
  - sorting by a pivoted column.

### 7. Read someone else's view

- **Who:** a colleague who has been sent `movie-grossByDirectorWithFilter.tad`.
- **Task:**
  - Without changing anything, say what the view shows: what it's pivoted and sorted by, what's filtered, what's hidden, and which columns have their own aggregation or format.
  - Then undo one thing: remove the budget filter.
- **Tests:**
  - how much of a view's state is visible without opening anything;
  - whether settings that differ from the defaults stand out.

### 8. Iowa liquor sales: the questions courses ask

- **Who:** a student working through the questions that courses and tutorials set on this dataset, in one sitting, changing the view from one question to the next.
- **Data:** "Iowa Liquor Sales, January 2012 – Current", from the Iowa Department of Revenue on data.iowa.gov (dataset 1051; it moved off Socrata in 2025).
  - About 35 million rows, one per invoice line, from 2012 to now. The CSV download is several GB.
  - BigQuery's public `iowa_liquor_sales.sales` is an older copy.
  - Tutorials use the classic column names: Date, Store Number, Store Name, City, Zip Code, County, Category Name, Vendor Name, Item Description, Bottle Volume (ml), State Bottle Cost, State Bottle Retail, Bottles Sold, Sale (Dollars), Volume Sold (Liters) and more (24 in all). The current download uses snake_case names (`sales_dollars`, `county_name`, …).
- **Where the questions come from:**
  - General Assembly's Data Science Immersive, project 3: sales by county and by store;
  - Google's BigQuery DataFrames codelab: ZIP codes, and categories by volume;
  - Iowa State's DS 202 homework: stores, categories, and sales by month;
  - BigQuery ML's contribution-analysis tutorial: which vendors drove a change between years;
  - the ialiquor R package's vignette: the top county each year, and profit by type.
- **Finished views, one after another:**
  1. **Where are sales highest?** Rows: County. Columns: Sale (Dollars) as whole dollars, and the number of distinct stores (Store Number, counted distinct; see Gaps). Sorted by sales, highest first.
  2. **Which categories sell most?** The same, but by Category Name, and with Volume Sold (Liters) too.
  3. **When do people buy?** Rows: year. Columns: month. Each cell is the total sales, coloured, so that the December and June peaks stand out.
  4. **Which vendors are growing?** Rows: Vendor Name. Columns: year. Sorted by the latest year.
  5. **What does a liter cost, in each category?** Rows: Category Name. A new column, price per liter = sum(Sale) / sum(Liters), sorted highest first.
- **Operations:**
  1. Show only Sale (Dollars) and Store Number. Pivot by County. Aggregate Store Number by a distinct count. Sort by sales, descending. Show sales with no decimals.
  2. Swap County for Category Name in the pivot, and show Volume Sold (Liters).
  3. New columns: the year and the month of Date. *(Proposed.)* Pivot rows by year and columns by month. Show only sales, and colour it. Stop sorting by sales, so the years stay in order.
  4. Change the pivot to Vendor Name in the rows and the year in the columns. Sort by the latest year's column.
  5. New column: price per liter, a ratio of sums. *(Proposed.)* Pivot by Category Name, and sort by price per liter.
- **Tests:**
  - Moving from one question to the next by changing the view rather than starting again: swapping one pivot column for another, and moving a column from Rows to Columns.
  - Count distinct.
  - A very large file. Every change is a query over 35 million rows, so a step that passes through an intermediate state costs seconds.
  - Data that needs care.
    - Research for this journey found that the current download repeats every August and September 2025 row; in view 3 that would show as a false peak.
    - Category names vary ("WHISKIES" and the like).

### 9. Household spending: where did the money go?

- **Who:** someone looking back over a year of their household's card spending: where it went, what drives each category, and what changed over the year. They may share the view with a partner.
- **Data:** a synthetic year of household card transactions, about 2,000 rows: date, description, merchant, category, amount and account. Refunds are negative amounts. Any bank or card export has this shape, so anyone can make a sample like it.
- **Finished view:**
  - Rows: category › merchant, each transaction labelled by its description.
  - Columns:
    - amount, summed, with a bar in each cell;
    - the amount's share of its group;
    - the amount by month, as one small chart in each row.
  - Sorted by amount, highest first.
  - Above the table, a chart of the amount by month: the total, then each of the biggest categories.
  - Opening a category shows which merchant drives it. Opening a merchant shows the one or two transactions that drive that.
  - Double-clicking a month in a category's chart shows the transactions behind it.
- **Operations:**
  1. Pivot rows by category, then merchant. Hide the other columns. Sort by amount, descending.
  2. Label leaf rows with description.
  3. Show amount as bars. *(Proposed.)*
  4. New column: the trend by month, from date. It pivots the columns by month and shows them as one chart. *(Proposed.)*
  5. New column: amount's share of its group. *(Proposed.)*
  6. Show the chart above the table. *(Proposed.)*
  7. Open the biggest category, then its biggest merchant.
  8. Show the transactions behind the biggest category's biggest month. *(Proposed: a double-click on that month.)*
- **Tests:**
  - Display settings that aren't colours: bars, shares and charts, and where their controls live.
  - Whether one setting serves every level of the tree, leaf rows included.
  - Negative amounts (refunds) in bars, shares and charts.
  - A column pivot used as a trend, where one chart reads better than 12 columns.
  - Going from a chart to the rows behind it, and filtering from a chart.

## Walkthroughs

Four designs are walked here:
- **A**, today's release, with the Blueprint sidebar;
- **B**, the new UI as built (behind the switch);
- **C**, the mock-up's sidebar redesign ("select, then act": a settings panel under the column list that shows whatever is selected);
- **D**, the mock-up's "Direct" design, built from the review of C (see "The Direct design" below).

The many-columns study is B plus multi-select: any control on a selected row applies to every selected row.

Where a journey needs a proposed feature, B and D use the proposal's mechanism for it, such as the header menu's "New column ›" and its colours. B and D differ only in the sidebar.

### Journey 1

**A. Today's release**

| # | Step | Actions | Where |
|---|---|---|---|
| 1 | Untick Show on "All Columns" | 1 | Column list |
| 2 | Tick Show on gross and movie_imdb_link (the list is A–Z) | 2 | Column list |
| 3 | Tick Pivot on country, then director_name | 2 | Column list |
| 4 | Tick Sort on gross; open the Sort tab; pick desc | 4 | Column list, then the tabs |
| 5 | Pivot Tree Leaf Level: movie_title | 2 | Under the list |
| 6 | Open USA, Spielberg, Burton | 3 | Grid |
| | **Total** | **14** | **3 moves** |

**B. The new UI**

| # | Step | Actions | Where |
|---|---|---|---|
| 1 | Click the All row's Show box, which hides every column | 1 | Column list |
| 2 | Tick Show on gross and movie_imdb_link | 2 | Column list |
| 3 | Tick Pivot on country, then director_name | 2 | Column list |
| 4 | Click the Sort box on gross twice (ascending, then descending) | 2 | Column list |
| 5 | Label leaf rows with: movie_title | 2 | Under the Pivot shelf |
| 6 | Open USA, Spielberg, Burton | 3 | Grid |
| | **Total** | **12** | **2 moves** |

- Steps 1–4 happen in one place, a row at a time, and each shows in the grid at once.
- There are no mode changes and no hidden steps.
- Sorting from the grid (clicking gross's header twice) costs the same.

**C. The redesign**

| # | Step | Actions | Where |
|---|---|---|---|
| 1 | Click any row, ⌘A, then Show: Hidden | 3 | List, then panel |
| 2 | Click gross, ⌘-click movie_imdb_link, then Show: Shown | 3 | List, then panel |
| 3 | Click gross, then Sort: ↓ Desc | 2 | List, then panel |
| 4 | Drag country to Rows, then director_name | 2 | List to shelf, twice |
| 5 | Label leaf rows with: movie_title | 2 | Under the shelves |
| 6 | Open USA, Spielberg, Burton | 3 | Grid |
| | **Total** | **15** | **about 10 moves** |

- The panel's contents change 3 times: all columns, two columns, one column.
- Without dragging, step 4 becomes "click country, Pivot: Rows; click director_name, Pivot: Rows". That's 4 actions and 4 more moves.
- With the keys (⌘A H, click, ⌘-click, H, …) C is about as short as B, but every key is a hidden step.

**D. Direct:** the same steps as B, so 12 actions and 2 moves. D keeps B's layout controls. Pivoting hides a column in D, but here step 1 has hidden every column already.

### Journey 3

Colours aren't in B yet. Here B uses the proposal's header menu for them: ▾, then Colors, then a palette.

**B. The new UI**

| # | Step | Actions | Where |
|---|---|---|---|
| 1 | Tick Pivot on species, then sex | 2 | Column list |
| 2 | Untick Show on species, island, sex, year | 4 | Column list |
| 3 | Switch to Aggregation; pick Avg in four menus | 1 + 8 | Column list (a mode change) |
| 4 | Switch to Format; open the Real default; Custom; 1 decimal; close | 1 + 4 | Column list (a mode change), popover |
| 5 | Header menu on body_mass_g: Colors, Greens | 3 | Grid header |
| | **Total** | **23** | **3 moves, 2 mode changes** |

**The study (B with multi-select)**

| # | Step | Actions | Where |
|---|---|---|---|
| 1–2 | As B | 6 | Column list |
| 3 | Switch to Aggregation; click bill_length_mm, Shift-click body_mass_g; Avg in one menu | 1 + 4 | Column list (a mode change) |
| 4–5 | As B | 8 | Popover, grid header |
| | **Total** | **19** | **3 moves, 2 mode changes** |

**C. The redesign**

| # | Step | Actions | Where |
|---|---|---|---|
| 1 | Drag species, then sex, to Rows | 2 | List to shelf, twice |
| 2 | Click species, ⌘-click island, sex, year; Show: Hidden | 5 | List, then panel |
| 3 | Click bill_length_mm, Shift-click body_mass_g; Aggregate: Avg | 4 | List, then panel |
| 4 | Click the Real defaults chip; Format: Custom; 1 decimal | 3 | Defaults row, then panel |
| 5 | Click body_mass_g; Colors: On | 2 | List, then panel |
| | **Total** | **16** | **about 11 moves; the panel changes 4 times** |

**D. Direct**

| # | Step | Actions | Where |
|---|---|---|---|
| 1 | Tick Pivot on species, then sex (pivoting hides them) | 2 | Column list |
| 2 | Untick Show on island and year | 2 | Column list |
| 3 | Click bill_length_mm, Shift-click body_mass_g; Aggregate: Avg in the card | 4 | Column list, and the card under the row |
| 4 | Click bill_length_mm, Shift-click bill_depth_mm; Format: Custom; − (from 2 decimals to 1) | 4 | Column list, card |
| 5 | Click body_mass_g; a palette under Colors | 2 | Column list, card |
| | **Total** | **14** | **no moves, no mode changes** |

The card opens under the row that was clicked, so attention never leaves the list.

### Journey 7

| | B | C | D |
|---|---|---|---|
| Pivot, sort, filter | Visible on the shelves and in the filter bar | The same | The same |
| Hidden columns | Dimmed rows; scroll the list | The same, plus a "hidden" tag | Unticked Show boxes. A pivoted column shows its Pivot mark and isn't dimmed |
| Own aggregations | Switch to Aggregation and look for blue | A tag on the row | A tag on the row |
| Own formats | Switch to Format and look for dots | A tag on the row | A tag on the row |
| **Mode changes** | **2** | **0** | **0** |
| Remove the budget filter | × on its chip: 1 action | The same | The same |

### What common operations cost in B and D

| Operation | B | D |
|---|---|---|
| Show or hide a column | 1, its Show box | 1 |
| Show only k columns | 1 + k: the All box, then k boxes | 1 + k |
| Pivot rows by a column | 1, plus 1 to hide it if it's shown | 1; it hides itself |
| Pivot columns by a column | 1, a drag to the Columns shelf | 1 by drag, or 2 on its Pivot box |
| Sort descending | 2 | 2 |
| One column's aggregation | 3: switch to Aggregation, then the menu. 2 for each further column while in that mode | 3: click its name, then the menu |
| The aggregation of k adjacent columns | 1 + 2k | 4: click, Shift-click, menu |
| One column's decimal places | 5: switch to Format, open, Custom, −, close | 3: name, Custom, − |
| A percentage *(proposed)* | 4: switch, open, Percent, close | 2: name, Percent |
| Colour a column | 2: header ▾, then a palette | 2: the same, or name, then a palette |
| A new column from a template | 4 or 5: header ▾, New column, the template, (another column), Add | The same |
| A filter condition | 3 or 4 | The same |

### Journeys 2, 4, 5, 6 and 8 in B and D

**Journey 2, Titanic**

| Operation | B | D |
|---|---|---|
| Hide every column (the All box) | 1 | 1 |
| Pivot rows by Pclass; drag Sex to Columns | 2 | 2 |
| Survived and PassengerId as the values | 2 | 2 |
| Survived by Avg as a percentage; PassengerId by Count | 9: Aggregation, 2 menus; Format, open, Percent, close | 7: name, menu, Percent; name, menu |
| **Total** | **14**, 3 moves, 2 mode changes | **12**, 2 moves |

**Journey 4, Superstore**

| Operation | B | D |
|---|---|---|
| New columns: the year of Order Date; Margin | 9 | 9 |
| Hide all; show Sales, Profit, Margin; pivot rows by Region, Category, Sub-Category; drag the year to Columns | 8 | 8 |
| Sales and Profit with no decimals; Margin as a percentage | 9: Format; the Real default (open, Custom, −, −, close); Margin (open, Percent, close) | 7: click Sales, ⌘-click Profit, Custom, −, −; click Margin, Percent |
| Profit and Margin in a diverging palette | 4: header ▾ and a palette, twice | 2: ⌘-click Profit into Margin's card, a diverging palette |
| **Total** | **30**, ~7 moves, 1 mode change | **26**, ~3 moves |

**Journey 5, NYC taxis**

| Operation | B | D |
|---|---|---|
| Two filter conditions | 7 | 7 |
| New columns: hour, day of the week, tip_pct | 13 | 13 |
| Hide all; show tip_pct; pivot rows by hour and columns by day | 4 | 4 |
| tip_pct by Avg, as a percentage, coloured | 9: Aggregation, menu; Format, open, Percent, close; header ▾, palette | 5: name, menu, Percent, a palette |
| **Total** | **33**, ~6 moves, 2 mode changes | **29**, ~4 moves |

**Journey 6, CO₂**

| Operation | B | D |
|---|---|---|
| Filter: iso_code is not NULL | 3 | 3 |
| New column: decade | 5 | 5 |
| Hide all; search for co2_per_capita and show it; pivot rows by country and columns by decade | 5 | 5 |
| co2_per_capita by Avg, with 1 decimal, coloured | 10: Aggregation, menu; Format, open, Custom, −, close; header ▾, palette | 6: name, menu, Custom, −, a palette |
| Sort by the 2020s column, descending | 2 | 2 |
| **Total** | **25**, ~5 moves, 2 mode changes | **21**, ~4 moves |

**Journey 8, Iowa liquor sales**

| View | Operations | B | D |
|---|---|---|---|
| 1 | Hide all; show sales and Store Number; pivot by County; sort by sales, descending | 6 | 6 |
| | Store Number by distinct count; sales with no decimals | 9: Aggregation, menu; Format, open, Custom, −, −, close | 7: name, menu; name, Custom, −, − |
| 2 | County out of the pivot, Category Name in; show liters | 3 | 3 |
| 3 | New columns year and month; pivot rows by year and columns by month; hide liters and Store Number; colour sales; remove the sort | 17: B must also hide the year, which pivoting leaves shown | 16 |
| 4 | Month out of the pivot, and hidden again; year from Rows to Columns; Vendor Name into Rows; sort by the latest year | 6 | 6 |
| 5 | New column: price per liter; vendor and year out of the pivot, and the year hidden again; Category Name in; hide sales; sort by price per liter | 12 | 12 |
| | **Total** | **53**, ~10 moves, 2 mode changes | **50**, ~8 moves |

### Scores

Each cell gives actions · moves · mode changes.

| Journey | A | B | Study | C | D |
|---|---|---|---|---|---|
| 1, movies | 14 · 3 · 0 | **12 · 2 · 0** | 12 · 2 · 0 | 15 · ~10 · 3 | **12 · 2 · 0** |
| 1b, with filters | | 23 · 3 · 0 | | | 23 · 3 · 0 |
| 2, Titanic | | 14 · 3 · 2 | | | **12 · 2 · 0** |
| 3, penguins | | 23 · 3 · 2 | 19 · 3 · 2 | 16 · ~11 · 4 | **14 · 0 · 0** |
| 4, Superstore | | 30 · ~7 · 1 | | | **26 · ~3 · 0** |
| 5, NYC taxis | | 33 · ~6 · 2 | | | **29 · ~4 · 0** |
| 6, CO₂ | | 25 · ~5 · 2 | | | **21 · ~4 · 0** |
| 7, reading a view | | 2 mode changes | 2 | **0** | **0** |
| 8, Iowa | | 53 · ~10 · 2 | | | **50 · ~8 · 0** |

C's mode changes are the times its panel changed what it showed. The counts come from walking through the code and the mock-ups, not from watching users.

## Review of the two sidebars

### The new UI (B)

What works:
- **Layout in one place.** Show, Pivot and Sort take one click each, on the column's own row, and every change shows in the grid at once. Journey 1 is the cheapest in B.
- **Showing only a few columns is cheap:** the All box, then the few.
- **Order is visible and direct:** the shelves show the pivot's and the sort's order, and chips are dragged to reorder.

What doesn't:
- **The Layout / Aggregation / Format switch is a mode.** The same rows mean three different things.
  - A column's aggregation and format are never visible at the same time as its layout.
  - Reading a view (journey 7) means visiting every mode.
- **Three idioms for three kinds of setting:** check boxes for layout, menus for aggregation and a popover for format. Colours would add a fourth.
- **One column at a time.** Setting four aggregations takes 8 actions (journey 3).
- **Pivot and Sort check boxes partly duplicate the shelves.** That's fine as a fast path, but the Pivot box can only add to Rows. With column pivots it would need a second box or a menu.
- **Showing a hidden column moves its row.** The list puts shown columns first. Ticking Show moves the row up to the end of the shown block, away from the pointer. (This comes from reading the code, not from watching it.)
- **A pivoted column stays shown as a column.** Journeys 1 and 3 both hide it by hand.

### The redesign (C)

What works:
- **One vocabulary for settings.** Every setting is a row with the same anatomy, and "mixed" and "own" look the same everywhere.
- **Bulk changes are cheap.** Journey 3 is the cheapest in C.
- **Tags make the state readable from the list.** Journey 7 needs no mode changes.
- **Type defaults are first-class.**

What doesn't:
- **For Show, selecting is the task.** "Which columns" is a choice *of* columns. Separating selection from action adds a step and a move exactly where the task is selection itself. (This is the review's point about jumping between the list and the panel.)
- **The panel is far from what it describes.** Journey 1 takes about 10 moves against B's 2.
- **The panel is implicit.**
  - Its contents depend on state you can't see, namely what's selected.
  - It switches between three kinds of content: the view, columns and a type default.
  - The Defaults chips look like columns but select something else.
- **Speed relies on hidden steps:** H, R, S and ⌘A.
- **The panel takes about a third of the sidebar,** all the time.

### Prior art

Excel's PivotTable field list, Tableau and Google Sheets' pivot editor all split things the same way:
- **Membership** is direct.
  - Excel: ticking a field puts it in the report, and it's dragged between the Rows, Columns and Values areas.
  - Tableau: fields are dragged onto the Rows, Columns, Filters and Marks shelves.
- **A field's own settings open from the field itself,** on its chip in an area:
  - Excel's Value Field Settings: summarize by, number format;
  - Tableau's pill menu: measure, format, sort;
  - Sheets' value card: summarize by, show as.

None of them uses a separate inspector for a field's settings.

## What the journeys suggested (round 1)

Hypotheses for the next design, to be walked through every journey before anything is built:

1. **Membership stays direct.** Shown, pivoted and sorted are choices *of* columns. They belong on the list's rows and on the shelves, as check boxes, chips and drags.
   - Uniformity here means that the three behave alike: the same kind of mark on the row, and the same chip on a shelf.
2. **Settings open where the column is.**
   - A column's aggregation, format and colours appear in a popover attached to the row, chip or header that was clicked, using the redesign's uniform rows.
   - With several columns selected, the same popover sets them all, showing Mixed where they differ.
   - This is one move away, rather than a distant panel.
3. **No modes in the list.**
   - Each row shows its non-default settings as compact tags, as in the redesign, so no Layout / Aggregation / Format switch is needed to see them.
   - Clicking a tag opens that setting.
4. **Pivoting hides the column,** and un-pivoting shows it again. This removes a step that journeys 1 and 3 repeat for every pivot.
5. **Type defaults:** reached from a column's popover ("Use for all Real columns"), or kept as a short list of their own. This is an open question. *(Settled in review: a row of their own. A default belongs to a type, and has to be there even when the table has no column of that type.)*

## The Direct design (round 2)

This design follows the hypotheses above. It's in the mock-up as the "Direct" boards.

- **The list keeps B's Show, Pivot and Sort boxes,** and the shelves above them. A box on a selected row applies to every selected row.
- **The Pivot box cycles:** Rows, then Columns, then off. Its mark shows which, and the level.
- **Pivoting hides the column,** since the tree shows it already.
  - A toast says so, with "Show it too".
  - Taking the column out of the pivot shows it again. A column that was hidden before it was pivoted stays hidden.
- **A column's settings open as a card under its row,** from a click on its name or its chevron.
  - The card has the redesign's rows (Aggregate, Format, Colors, Low → high), with Mixed, blue for the column's own settings, and ↺.
  - Colors is one row of palette swatches, the first one empty (no colors), the same control as in the header menu. A dot marks what the type default gives. (An earlier version had an Off / On switch and a separate Palette row.)
  - ⌘-click and Shift-click add columns, and the card then sets them all.
  - The card's footer says where the other settings come from, and links to that type default. From there a link leads back to the column.
  - The header menu's "Format…" and a click on a shelf chip open the same card.
- **Type defaults have a row of their own,** above the column list: a chip for each type that has settings (Integer, Real, Text), with how many columns of that type the table has.
  - Clicking a chip opens the same card under that row, and the columns of that type turn blue in the list.
  - A chip is there even when the table has no column of its type ("None in this table yet. New ones start with these").
  - A default belongs to the whole type, so it isn't reached only through one of its columns. (An earlier version of this design did that; the review rejected it.)
- **No Layout / Aggregation / Format switch.** Each row shows tags for its own aggregation, format and colours.
- **Options** (histograms, totals) are back at the bottom, where B has them.

What the walkthroughs show:
- **Layout costs the same as in B** (journeys 1 and 1b).
- **Display settings cost less everywhere.** Each journey with them takes 2 to 9 fewer actions, and no journey has a mode change.
- **Moves fall most where several settings change together.** In journey 3 they go from 3 to 0, and in journey 4 from about 7 to about 3. The card opens where the user is already looking.
- **Journey 8 gains least** (50 actions against 53). It's mostly pivots and new columns, which D does the same way B does.

What D costs, and open questions:
1. **Finding the card.**
   - B's Aggregation and Format are labelled switches, in plain sight. D's settings appear only when a column's name is clicked, and the only cue is a small chevron.
   - A newcomer (journey 2) may not think to click there. This is worth testing; a first-run hint or the chevron's tooltip may be enough.
2. **Showing a column again when it leaves the pivot.**
   - That's right when pivoting hid a column the user had shown.
   - In journey 8, though, it brings back the year and month columns twice, and they have to be hidden again. Both designs pay this: B because it never hid them.
   - The alternative is to leave the column hidden, and let its Show box bring it back.
3. **The Pivot box passes through Rows on its way to Columns.**
   - On a 35-million-row file (journey 8), that intermediate pivot is a query of its own.
   - Queries could wait for a pause, as the filter bar's do (300 ms), or Option-click could go straight to Columns. Dragging to the Columns shelf avoids the problem.
4. **A toast after every pivot would grow tiresome.** It could stop once a user has seen it a few times.
5. **The card pushes the rows below it down.** That's the price of keeping the grid uncovered while formats and colours change. In a long list, the card may need to be scrolled into view.
6. **Date and true/false columns have no defaults** in this design, as in Tad today. If they gain settings (date formats, say), they would get chips too, and the Defaults row may then need to wrap.

## Colouring by another column (round 3)

A column can take its colours from another number column's values, hidden or not. In the mock-up, the "Direct: colored by another column" board shows revenue by product and quarter, coloured by profit, which is hidden. Gizmos, the best sellers, are red in every quarter.

How it works in the Direct design:
- **A By row** under Colors in the card: "Its own values", or any number column. The header menu has the same choice, under its swatches.
- **Each cell takes its colour from the other column's value in the same row.** Under a column pivot, the matching copy is used: Sales in 2016 by Margin in 2016.
- **The range is the other column's.** A diverging palette centres on zero (or the average) of the other column's values. When that column has values below zero and the palette is sequential, the card suggests a diverging one.
- **Saying what the colours mean:**
  - The header says "by Margin". Its tooltip gives the other column's range, and notes when that column is hidden.
  - A cell's tooltip gives both values.
  - The list shows a "by Margin" tag on the coloured column's row.
  - The card notes when the other column is hidden.
- **Several columns at once,** like every other setting. A mixed selection shows Mixed.
- **When the other column is deleted,** the colours fall back to the column's own values.
- **It's cheap to build.** Tad's pivot query already returns every column's aggregate, hidden ones included (`packages/aggtree/src/aggtree.ts`), so no extra query is needed.

### What it changes in the journeys

These are counted for D, with and without colouring by another column. Where it's used, the finished view changes, so each journey below says how.

**Journey 4, Superstore:** Sales by year, coloured by Margin. Profit and Margin are hidden, and their values are in the tooltips.

| Operation | D | Coloured by Margin |
|---|---|---|
| New columns: the year; Margin | 9 | 9 |
| Hide all; show the values; pivot rows by Region, Category, Sub-Category; drag the year to Columns | 8: Sales, Profit and Margin | 6: Sales only |
| Formats | 7: Sales and Profit with no decimals; Margin as a percentage | 6: Margin as a percentage (for the tooltips): click it, Percent; Sales with no decimals: click it, Custom, −, − |
| Colours | 2: a diverging palette for Profit and Margin | 3: in Sales' card, a diverging palette, then By: Margin |
| **Total** | **26** | **24** |
| Data columns, over 4 years | 12 | **4** |

The view answers the journey's question at a glance: what sells, and whether it makes money. Tables and Bookcases sell a lot and are red. The exact profit is one hover away rather than on screen.

**Journey 6, CO₂:** each country's average yearly emissions (co2) by decade, coloured by emissions per person (co2_per_capita, hidden). Big emitters with low emissions per person, such as India, are pale. Small ones with high emissions, such as Qatar, are dark.

| Operation | D | Coloured by co2_per_capita |
|---|---|---|
| Filter; New column decade | 8 | 8 |
| Hide all; search; show the value; pivot rows by country and columns by decade | 5 | 5 (co2 instead) |
| The value: by Avg, formatted | 6: co2_per_capita, 1 decimal, coloured | 6: co2, no decimals |
| The source: co2_per_capita by Avg, 1 decimal | | 5: click it (the search "co2" lists it), menu, Custom, − |
| Colours | (above) | 4: click co2, a palette, By: co2_per_capita |
| Sort by the 2020s | 2 | 2 |
| **Total** | **21** | **30** |
| Data columns | 8 | 8, and 16 to show both values as numbers |

It costs 9 more actions, and it answers a second question in the same 8 columns. But the countries are now ranked by total emissions. Nothing ranks them by emissions per person, because a column can't be sorted by its colours.

**Journey 8, Iowa:** views 2 and 5 merge. Each category's sales, coloured by its price per liter (hidden), answer both "which categories sell most?" and "which are premium?".
- In D, view 2 takes 3 actions and view 5 takes 12.
- With colouring, the merged view takes 13: view 2's 3, the new column (5), hiding it (1), and colouring sales by it (4).
- View 3's heatmap then needs By set back to sales' own values (+1).
- In all, **49 actions instead of 50, in 4 views instead of 5.**

**Journey 2, Titanic:** Count of passengers, coloured by survival rate (Survived by Avg, hidden), would halve the data columns from 4 to 2, at 14 actions against 12. But the survival rate is the journey's answer, and it would exist only as colour. Here the rate should stay a number.

**Journey 5, NYC taxis:** no gain. Colouring tip % by the number of trips would flag cells based on few trips, but then the tip pattern leaves the colour. That needs a different encoding, such as fading cells with few rows.

**Journeys 1 and 3:** no natural use. In journey 1, gross could be coloured by imdb_score, but that isn't the journey's question.

**Journey 7, reading a view:** still no mode changes. The "by Margin" tag in the header and on the list row is what keeps the colours from being read as Sales' own. One gap remains: the hidden source's own row doesn't say that it colours another column.

| Journey | D | Coloured by another column | Data columns |
|---|---|---|---|
| 2, Titanic | 12 | 14 | 4 → 2, but the answer becomes a colour |
| 4, Superstore | 26 | **24** | **12 → 4** |
| 6, CO₂ | 21 | 30 | 8 (16 for both as numbers); ranked by total, not per person |
| 8, Iowa | 50 | **49** | 5 views → 4 |

### Findings

1. **It's worth most under a column pivot,** where every extra measure multiplies the columns (journey 4), and where a second question can share the same cells (journeys 6 and 8).
2. **It changes what a view says.** The colouring column's exact values move into tooltips, and the rows can't be sorted by it. That suits "where are the losses?" and doesn't suit a view whose answer is the colouring column (journey 2).
3. **The source's aggregation is a hidden dependency.** co2_per_capita sums by default. Summed over a decade's years, the 2020s (with only a few years of data) would look paler than the others, and wrongly. The aggregation is set on the source's own row, which is hidden. The By row should show the source's aggregation ("co2_per_capita · Avg") and let it be changed there.
4. **Open questions:**
   - Should a column coloured by another offer "Sort by its colours" in its header menu?
   - Should the source's row in the list say what it colours?
   - In journey 6's 80 columns, the By list needs search, as the column list has; the mock-up's plain menu wouldn't scale.

## Bars, trends and a chart (round 4)

Four display settings for journey 9. In the mock-up, the "Display" boards show them on the orders sample (two of them show bars, on Same and on Own scale): revenue by region › country, with bars, a share column, and revenue by month as one chart. Two more show the chart pane drilled into North, then into North › Sweden, with one order found in the table. Read region › country as category › merchant, revenue as amount, and customer as the description.

How they work in the Direct design:
- **Bars are one more swatch in the Colors row,** after "No colors", in the card and in the header menu. The list shows a bar glyph on the column's row, where a palette would show its swatch.
  - A Scale row follows Colors, and the header menu has the same choice under its swatches:
    - **Same** (the default): one scale for every row, at every level, whatever is open. A row's bar fits inside its group's, so a merchant's biggest transaction sits just under the merchant, nearly as long. Leaf rows' bars are often very small.
    - **Own:** each group's rows on the group's own scale. Every bar, at every level, is its share of its group, drawn on a thin rail that stands for the whole group. This needs the column to sum; otherwise each level has its own range.
  - Either way a bar means one thing in every row, and a cell's tooltip gives its share ("47.6% of Sweden"). An earlier version mixed them: groups compared within their level, leaf rows showed shares.
  - With values below zero, a zero line appears and those bars are hollow. With Own, a group whose total isn't above zero gives its rows no bar, only the number.
  - Bars replace colours on that column. The By, Low → high and Center rows don't apply, so they go.
  - The total row has no bar.
  - The column widens to fit the bar beside the number.
- **A column pivot can be shown as one chart.** The Column headers popover gains "Show as: Columns | One chart".
  - With One chart, the value's block has one column with a small column chart in each row, then the Total column. Its header gives the first and last values ("2025-07 – 2026-06").
  - A Scale row follows Show as, with the bars' two choices but the other default:
    - **Own** (the default): each row's chart on its own scale, to show its shape. A leaf row has only one value, so its one bar, in its month, is on its group's scale.
    - **Same:** every row on one scale, at every level, to compare sizes. Small groups and leaf rows come out nearly flat. The total row keeps a scale of its own.
    - The review (2026-12-05) chose Own because a trend is about shape, while bars are about size.
  - Clicking the chart column's header opens the popover beside the chart, so the chart stays in view.
  - The chart column can't be sorted. Values above or below, and the subtotals, don't apply, so they're hidden.
- **Two New column templates:**
  - On a date column, "Trend by month", first in the list. One pick makes the month column (or reuses one), pivots the columns by it, puts the sorted number column in Values (unless Values has one already), and shows it as one chart. The formula bar doesn't open.
  - On a number column, "Share of its group". It adds amount_share after amount: a row's share of its group, a group's share of the one above, and the top level's share of the total. It follows the pivot, so it isn't an SQL expression over rows, and it has no ƒx.
- **The chart pane:** an Options switch, "Chart above the table". It's drawn from the pivot, and the table's filters, sort, pivot and values apply to it.
  - It has a place of its own in the pivot, shown as a trail in its header: "All regions › North". The review (2026-12-05) chose this, the prototype's way, over following the table, which can't say which of several open groups to draw.
  - With a column pivot, it shows small multiples of the first value across it: the place's total, on a scale of its own, then each group under the place. With more than 5 groups, the first 4, then "Other · 6 countries".
  - Without a column pivot, it shows a bar for each group under the place (up to 8, then Other).
  - Below the last pivot level, it shows a dot for each row: across, the date the column pivot comes from (or the first date column); up, the value. Negative values are hollow dots. Without a date column, it shows a bar for each row.
  - Clicking a group's name (it has a › after it) draws the groups under it, and opens that group in the table, so the two stay in step. Clicking a name in the trail goes back up. That doesn't close anything in the table.
  - Clicking a dot finds its row: the table opens the groups above it and marks the row.
  - If a filter or a new pivot leaves the place with no rows, the pane goes back to the top.
  - Its only settings are Same scale / Own scale (for the small multiples) and Hide chart.
- **A column explorer is Column histograms,** which Options has already.

### Acting on the charts

These rules follow the prototype. They add no settings, and they work the same in the chart pane and in a One chart column. A mark is a bar in a small chart, a month's bar in a One chart cell, a bar in the pane's bar chart, or a dot.

**The rows behind a mark**
- Double-clicking a mark opens every group on the way down to its rows. The table scrolls to the first of them and flashes them.
- A month's bar is one month of a group, so double-clicking it also filters to that month (as below). Only that month's rows show.
- Double-clicking "Other · N" does the same for every group in it.
- In the table, a group row's right-click menu gets "Open all levels below" (and "Close all levels below" when any are open). Option-click on a group's triangle does the same, as in macOS outline views.

**Filtering from a chart**
- Clicking a month's bar, in the pane or in a One chart cell, adds a filter on the column the chart is drawn across: order_month = 2026-03. It goes in the filter bar like any other filter, and flashes as it appears.
- Clicking the same bar again, or × on its chip, removes the filter. So does Esc, when no menu or popover is open.
- Dragging across the bars of any small chart in the pane picks a range: order_month from 2026-02 to 2026-04.
- **A chart keeps its own axis.** With a filter on order_month, a chart drawn across order_month still shows every month: the filtered ones as before, the rest faded, so another month is still there to click. Everything else follows the filter: the Total column, bars, shares, and charts drawn across anything else. The filter popover's histograms already work this way: each shows the rows that the other filters allow.
- Clicking a bar in the pane's bar chart (a group, not a month) doesn't filter. The table scrolls to that group and flashes it.
- Clicking a group's name never filters. It drills down (above).

**Hover**
- Hovering a mark, a table row or a group marks the same rows everywhere. Nothing changes: no filter, no scrolling.
  - In the pane, the hovered rows' part of each bar is drawn darker over it. Hovering Sweden in the table shows Sweden's part of North's bars.
  - In the table, the hovered group or row is tinted. When the mark is a month, that month is marked in every One chart cell.
  - With Column histograms on, each histogram shows the hovered rows' part.
- Moving along a One chart cell shows each month's value in a tooltip: "Sweden · 2026-03: 1,606".
- A mark's tooltip gives more than its value: the number of rows, the share of the month (in the pane), the average month, and the change from the month before.
- Most of this needs no query. A row's monthly values are already in its One chart cell. Where they aren't (there's no One chart column, or the hovered group isn't drawn), the query waits for a pause, as the filter bar's do (300 ms).

### Journey 9, walked

D is the Direct design as of round 3. "D + display" adds this round's controls.

| Operation | D | D + display |
|---|---|---|
| Pivot rows by category and merchant (Pivot boxes); hide date, description and account; sort by amount, descending | 7 | 7 |
| Label leaf rows with description | 2 | 2 |
| Amount: bars, or in D colours | 2: its name, a palette | 2: its name, Bars |
| The trend by month | 5: date's header ▾, New column, Month, Add; drag the month to Columns | 3: date's header ▾, New column, Trend by month |
| Share of its group | not possible | 3: amount's header ▾, New column, Share of its group |
| The chart above the table | not possible | 1: the Options switch |
| Open the biggest category, then its biggest merchant | 2 | 2 |
| The transactions behind the biggest category's biggest month | 3 + k: a filter on that month, then open the category's other k merchants | 1: double-click that month in the category's One chart cell |
| **Total** | **21 + k**, ~6 moves, for less of the view | **21**, 4 moves |
| Data columns | 13: 12 months and the total | 3: the chart, the total and the share |

- The trend is done before the columns are hidden, because its template is on date's header. Both header menus come first, then the list (with the card), the shelves, Options and the grid. That order gives 4 moves.
- There are no mode changes and no hidden steps. The grid shows the result after each step.
- Leaving out the share, the chart and the last step, D + display costs 16 actions against D's 18: the one-pick template saves 2.
- **From a chart to its rows is one action.** In D, the last step is a filter condition (3 actions, in the filter bar), then opening each of the category's other merchants. A category of 6 merchants makes that 8, and finding the biggest month means comparing 12 colours. In D + display it's one double-click, in the grid where the step before ended. It also leaves a chip in the filter bar, which × removes.
- **The first step a newcomer would search for is Bars.** Nothing says that bars are under Colors. The header menu's heading says "Bars or colors by value"; the card's row is still "Colors".
- **The leaf rows answer the journey's question.** With bars on one scale, the merchant that drives a category has the longest bar, and its biggest transaction's bar is nearly as long as the merchant's, just under it. With Own scale (1 more action), it fills most of its rail. With D's colours, a leaf's colour compares it with every transaction in the file, so a merchant's biggest transaction may still be pale.
- **12 month columns don't fit.** With the total and the row labels they come to about 1,550px, in a grid 1,060px wide (a 1,440px window with the sidebar open). One chart is 264px wide.

### Other journeys

- **Journey 4, Superstore:** bars on Profit show the losses as hollow bars to the left of a zero line. Sales by year stays as columns, since its question compares years.
- **Journey 6, CO₂:** "One chart" on the decade pivot turns 8 columns into 1 for 2 actions (the popover, then One chart). But the journey sorts by the 2020s, and a chart column can't be sorted. Switching back to Columns to sort is 2 more.
- **Journey 8, Iowa:** view 3 (sales by year and month) can be one chart a year. The June and December peaks show as a shape in every row, instead of as colours across 12 columns.
- **Journey 7, reading a view:** on one scale, bars need no rule: a longer bar is a bigger number, at any level. With Own, the rail says that each bar is a share, and the tooltip gives it ("47.6% of Sweden"). A filter made from a chart is an ordinary chip in the filter bar, so the reader sees it. Whether the chart pane's place is saved with the view is open; if it isn't, a reader sees the top level.

### Findings

1. **Bars in the Colors row cost no new control,** but may be hard to find. If testing shows that, the card's row could become "Colors and bars".
2. **Bars and colours can't both be on one column.** That fits most views. Colouring a column's bars by another column's values would be the next step, if a journey needs it.
3. **Bars have one meaning per setting.** The first version gave one column two: groups compared within their level, and leaf rows showed their share. The review (2026-12-05) chose one scale for every row as the default, with Same / Own as a choice. Same keeps leaf bars small; Own makes them easy to read but says "share", not "size".
4. **Bars across a column pivot's copies need one scale.** Colours already have a range for each kind of column. With bars, the eye compares lengths from one month to the next, so the existing gap (one scale across a column's pivoted copies) matters more.
5. **The trend takes the Columns shelf.** "Trend by month" replaces any column pivot the view had, so a view can't have a trend and another column pivot. Making the trend a column of its own, apart from the shelf, would fix that, at the cost of a new kind of column.
6. **A chart column can't be sorted.** Sorting by the latest month, or by growth, means switching back to Columns, and growth needs the existing gap (comparing pivoted columns).
7. **Share of its group is a measure, not a column.** It follows the pivot, so it can't be filtered or used in a formula. It would be Tad's first column of this kind, and its row in the list needs to say what it is.
8. **The chart pane has a place of its own.** It draws the table's first value, at the place its trail shows. Following the table instead breaks down once several groups are open. The cost is two places to keep track of: clicking a name keeps them in step, but going back up the trail leaves the table open.
9. **A chart keeps its own axis when it filters.** Without that rule, clicking March would leave every One chart cell with one bar, and no other month to click. It's new for the One chart column, though the filter popover's histograms already work this way. A pivot shown as Columns still loses the other months' columns, as any filter does.
10. **A double-click on a month does two things:** it filters, and it opens groups. Both show, in the filter bar and in the table. × on the chip undoes the filter, but closing the groups takes "Close all levels below".
11. **Hover is the one rule that depends on speed.** It needs nothing from the user, but it has to be fast to be worth having. Where the marks are already drawn it's free; elsewhere it waits for a pause.

## Gaps the journeys expose

These are features the journeys need, whatever the design:
- **A percentage format** (journeys 2, 4 and 5).
- **A share of a group** (journey 9): a row's share of its group, and a group's of the one above. A percentage format alone can't give it, since what it divides by depends on the pivot. Round 4 proposes a template for it.
- **Formulas over aggregates.** Margin = sum(Profit) / sum(Sales) differs from the average of each line's margin (journey 4). Tip percentage could reasonably be either (journey 5), so the user should be able to choose.
- **Ordering a pivot's values** other than A–Z: days of the week in calendar order, and hours as numbers (journey 5).
- **Sorting rows by a pivoted column,** for example countries by their 2020s value (journey 6).
- **A count per cell under a column pivot** (journey 2).
- **One colour scale across a column's pivoted copies,** so that the 8 decades are comparable (journey 6).
- **Comparing pivoted columns.** A vendor's growth from one year to the next (journey 8) is a change between two of a column's pivoted copies, not a formula over one row.
- **A distinct count** (journey 8). Tad's Uniq shows a group's value only when every row has the same one; it doesn't count.
- **Spotting repeated rows.** Journey 8's data repeats two months, and nothing in a pivot would show it.
