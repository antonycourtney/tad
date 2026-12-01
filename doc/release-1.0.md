# Releasing 1.0: what's left

From a review of master (35345ab) and `doc/site` on 2026-11-29. The features are in. This lists what stands between master and a 1.0 release, and what the website needs before then. Progress is recorded at the end, as in the other plans.

Items marked **For you** need the maintainer: credentials, machines, or a decision.

## Where things stand

- The Direct design is built, the old UI and grids are gone, and 92 of the 160 open issues are closed (`doc/github-issues.md`).
- A great deal changed in a few days: the grid, the view controls, DuckDB 2.0.1, Electron 45, and version 5 of the file format.
- The tests are good: 134 UI tests in 21 files, on Linux, Windows and macOS, plus the unit tests. But they run the built app in `dist/`, not the installers, and no one outside has used this version yet.
- So what's left is about confidence and delivery, not features. No new features should go in before 1.0.

## The app: before the release

### 1. Check for updates at launch

- **Now:** the only caller of `updater.checkForUpdates` is the menu item (`app/appMenu.ts`). Nothing checks at launch, on any platform.
- **Why it matters for 1.0:** a release with this much new code will need a 1.0.1 soon after. Without a check at launch, a fix reaches only the people who think to look.
- **What to build:**
  - A quiet check some seconds after the first window shows, at most once a day.
  - No dialog when Tad is up to date, offline, or the check fails. (Today's `autoUpdater.on("error")` shows an error box, which is right for the menu item and wrong for a background check.)
  - When there's a newer version: a notice that doesn't block the window, naming the version, with a link to its release notes. macOS and Windows offer to install it; the Linux packages link to the releases page, as `checkGitHubRelease` does.
  - A way to turn it off (a setting, or an environment variable for managed machines).
- **While there:** the menu item's dialogs don't name the new version ("A new release of Tad is available"), and "Update downloaded, will  update..." quits the app as soon as it's dismissed. Say which version, and offer "Restart now" or "Later".
- **Say so:** the check contacts GitHub. The Quick Start and the website's privacy line (below) should mention it.
- **Done when:** a test with a stubbed feed shows the notice once for a newer version, nothing for the same version, and nothing when the feed can't be reached.

### 2. Straight to 1.0.0

- **Decided (2026-11-29):** no release candidate. Tad is small enough to go straight to 1.0.0.
- In place of a pre-release's week:
  - The version is 1.0.0 before the checks on real machines (§3), so they're done on CI's builds of the code that ships.
  - The GitHub release is made as a **draft** first. A draft isn't the "latest" release, so the website's links, `checkGitHubRelease`, the update check and 0.14.0's updater don't see it. Its files can be checked (the names, and `latest-mac.yml` listing both Macs) before it's published.
  - The update check at launch (§1) tells people about a 1.0.1, if one is needed, the next time they open Tad.
- The cost: 1.0.0 is the first build anyone outside uses, and Homebrew and Scoop pick it up within hours.
- **For you:** publishing the release.

### 3. The packaged builds, on real machines

`doc/github-issues.md` lists several things as not verified. Before 1.0, on installed builds:

- [ ] **Windows 10 or 11:** the installer and the portable build. Open a CSV and a Parquet file by double-click. Check that Tad doesn't keep a file locked while it's open (#212). Help has About and Check for Updates.
- [ ] **Ubuntu or Debian:** install the `.deb` over 0.14's `tad` package, and check that it's replaced (`Conflicts` and `Replaces`). Cancel the first Open dialog (#146).
- [ ] **Fedora or openSUSE:** the `.rpm`, over 0.14's (`Obsoletes`).
- [ ] **Flatpak:** CI builds and tests it now, on both architectures (below). It reaches people once it's on Flathub, through a submission made after the release from its tarballs (`packaging/flatpak/README.md`). **For you.**
- [ ] **macOS, Intel and Apple silicon:** install each. Drag a window between two displays (the stale frame workaround).
- [ ] **A machine with 8 GB:** open a 1–2 GB CSV. The large-file timings came from a 64 GB Mac.
- [ ] **#170 and #278:** closed as fixed, but not checked.
- [ ] **Saved views from 0.14:** 0.14 saved file format 2, which the UI tests' views use; a UI test opens a format 1 view (`csv/`, as the bundled examples were, which no longer ship). Open a few real `.tad` files saved by 0.14 as well.

**For you:** most of these need machines CI doesn't have.

**What CI covers now** (`doc/installed-build-tests.md`): each push to master installs the Windows and Linux builds on fresh agents and runs the installed-build checks on them, with a picture of each: the Intel builds on Azure, and the ARM builds on GitHub's ARM runners (`.github/workflows/arm.yml`).

- **Windows:** the installer, silently, for one user and for all users, with its shortcut, its Apps entry and its file types, and the uninstaller; the portable build opens a CSV and installs nothing; a CSV, a Parquet file and a `.tad` file open, the last through the shell as a double-click does; Help's About and Check for Updates; the upgrade over 0.14.0's installer, which leaves one entry in Apps and replaces the app. The ARM installer gets the same checks on an ARM machine, over 0.14.0's Intel build. #212 is in the UI tests on all three systems. **Still a person's:** a double-click in Explorer, and what Windows says about the unsigned installer when it's downloaded.
- **Ubuntu:** the `.deb` with apt, started with the sandbox (no `sysctl` change); the `tad` command, with a file and with piped data; the desktop entry's file types; removal; the upgrade over 0.14's `tad`, which found a fault in the package's `Conflicts`, now fixed (that file's Progress, step 4). **Still a person's:** #146, and a double-click in a file manager.
- **Other distributions:** the `.deb` and `.rpm`, Intel and ARM, in clean containers of Debian 13, Ubuntu 22.04, Fedora, openSUSE Tumbleweed and Leap 15.6, with only the dependencies the packages declare; the `.rpm` over 0.14's on Fedora; the `.tar.bz2`. They found five faults in the packages (that file's Progress, step 5). Four are fixed on master. The fifth, `/opt/Tad` left behind on Fedora when Tad is removed after the upgrade from 0.14, is fixed on the local branch `rpm-old-dirs`. **For you:** merging it. **Still a person's:** a desktop session; the containers run Tad under Xvfb, without Chromium's sandbox.
- **Flatpak:** built from CI's tarball for x86_64 and aarch64, checked with Flathub's linter, installed, and the same checks through `flatpak run`.
- **macOS:** the same checks, run locally on CI's notarized builds (build 514): arm64, and x64 under Rosetta. **Still a person's:** two displays, and the update from 0.14.0.
- **Not covered:** a machine with 8 GB, #170 and #278.

### 4. Release mechanics

- [ ] **Versions.** All 13 packages and `lerna.json` still say 0.14.0. They go to 1.0.0 before the checks on real machines (§2).
- [x] **Both Mac builds.** (Done: see Progress.) CI runs `npm run dist` once on `macOS-latest`, which builds one architecture. The website offers two. Build both (`dist` and `dist-arm64`), and check that `latest-mac.yml` lists both, so each Mac updates to its own build.
- [ ] **The update from 0.14.0.** On an Intel Mac and an Apple silicon Mac with 0.14.0 installed, check that Check for Updates finds 1.0 and installs the right build. With no pre-release, this can only be checked once 1.0.0 is published, so do it straight away. If a Mac gets the wrong build, the release's `latest-mac.yml` can be replaced.
- [x] **Signing and notarization.** (Done: see Progress.) The Apple certificate and the notarization login were last used in June 2024. Run a signed, notarized build early, so that an expired certificate isn't found on release day. **For you.**
- [x] **Release notes.** (Drafted: see Progress.) `doc/ui-todo.md` has a draft covering the filter changes. The notes also need what users will notice or trip over:
  - the Linux package is now `tadviewer` (the command is still `tad`);
  - `.tad` files saved by 1.0 can't be read by 0.14;
  - the Rec column is now Row count, hidden when a table opens;
  - filters treat NULL differently, and alphabetical comparisons on text are read-only;
  - numbers follow the system region's separators, and dark mode follows the system;
  - for code that uses aggtree: internal columns are named `_tad_…`.
- [x] **README.** (Done: see Progress.) It says the grid is SlickGrid, shows screenshots from 2023, and lists four formats. Update it for the new grid, the new formats and the Quick Start.

## The app: if time allows

- **Sign the Windows build.** Windows was half of 0.14.0's installer downloads (35,870 of 71,672), and CI has no signing step for it, so Windows warns about an unknown publisher. It needs a certificate. **For you.**
- **The decisions in §8 of `doc/github-issues.md`,** such as closing CSV editing (#51) as not planned. A tidy tracker on release day shows the project is looked after.

## For 1.1

Left out of 1.0 on purpose:

- first, the CSV import options and column types UI (#241, #70), whose backend is in: import problems (the delimiter, the header row, skipped rows, column types) are the most common kind of problem reported;
- filtering on totals (#131);
- an order of your own for a text pivot (phase 6, proposal 5);
- line numbers (#134), saved filters (#287), link text for URLs (#264), fonts (#298).

## The website: before the release

1. **Deploying it.** GitHub Pages is set to serve `/docs` on master, which no longer exists, so changes to `doc/site` don't reach tadviewer.com. Deploy `doc/site` with a workflow, or point Pages at a branch that holds it. **For you** (repository settings).
2. **Measuring the release.** The page's Google Analytics tag is Universal Analytics, which stopped recording in 2023. Either replace it with a counter that doesn't track people, counting visits and download clicks by platform, or remove it. **For you** to decide. **Decided (2026-11-29):** removed, and not replaced for now: it recorded nothing, and loaded a Google script on a page that says Tad doesn't track you.
3. **The caveat above the download buttons.** "Tad is a perpetual work-in-progress hobby project, so you are likely to encounter bugs… If you're comfortable with that caveat, pick your platform" is the last thing a visitor reads before deciding. It no longer describes the app. Replace it with one line: where to report a problem.
4. **The downloads, for 1.0.**
   - New file names: `tadviewer_1.0.0_amd64.deb`, and the portable Windows build.
   - Apple silicon first, labelled "Mac (Apple silicon)" without "M1/M2". "Mac (Intel)" rather than "x86". Plain "Windows" and "Linux (.deb)".
   - One main button for the visitor's own system, with every download listed under it.
   - Mention the package managers that already carry Tad: Homebrew's cask, Chocolatey, Scoop.
   - The four buttons share one `id` (`download-latest-release`); ids must be unique.

## The website: changes worth making

- **A headline that says what Tad does.** "A better way to view & analyze data" could describe any data tool, and "Get Started" only scrolls to News. Put the download in the header. (Copy below.)
- **Show a pivot being built.** A 10–15 second loop of dragging two columns to Rows and one to Columns shows what's different about Tad faster than text. `e2e/quickstart-shots.e2e.ts` already drives the app for the screenshots, and Playwright can record video.
- **Say why to trust it.**
  - In use since 2017, about 266,000 downloads, MIT licensed.
  - A measured speed, with the machine named: a 50-million-row CSV (5.9 GB) opened in 2.8 seconds on an M-series Mac with 64 GB (`doc/github-issues.md`, §9).
- **Say where the data goes.** No account. Files are read on your machine and stay there. The app has no usage tracking. Once the update check is in, say that it contacts GitHub.
- **"What's new in 1.0",** with three or four pictures: a column pivot with colours, the filter bar with a histogram, calculated columns, dark mode.
- **Release notes on their own page.** The home page carries every release back to 2017. Keep 1.0's summary there and move the rest.
- **For search and sharing:**
  - there's no meta description;
  - the title could name what people search for: "Tad: a free CSV and Parquet viewer with a pivot table";
  - "DuckDb" is spelled DuckDB;
  - the formats listed leave out JSON, Excel and dataset folders;
  - `og:image` is an `http:` URL.
- **Say who makes it.** A footer with the maintainer's name, the year it started, the licence and the GitHub link. People deciding whether to install something look for this.
- **The mailing list, higher up.** Until 1.0's update check is on users' machines, the list is the only way to tell existing users about a release. Its form is at the bottom, under Contact. **For you:** confirm with one sign-up that the list is live (#88).
- **Contact.** The page says to email feedback; the app's Help menu now opens GitHub issues. Say the same thing in both.
- **Small fixes:**
  - `user-scalable=no` in the viewport tag stops people zooming on phones;
  - the IE 8 shims can go.

### The look

The page is a Bootstrap 3 template from 2017: a blue gradient, Lato, large rounded buttons. The app is now quiet, with Inter and little ink. The Quick Start already has its own light and dark styles without Bootstrap. Using those for the home page would make the site and the app look like one product, and would drop Bootstrap, jQuery and the web font request.

### Proposed copy

**Headline:** Open any data file. Pivot it in seconds.

**Under it:** Tad is a free, open-source desktop viewer for CSV, Parquet, JSON, Excel, SQLite and DuckDB files, with a fast pivot table built in. Millions of rows, all on your machine.

**Button:** Download for macOS (or Windows, or Linux, by the visitor's system). Under it, in small text: "Version 1.0 · other downloads · `brew install --cask tad`".

**Three points, in place of the current three:**

- **Opens big files fast.** A 50-million-row CSV opens in seconds. Parquet opens at once. DuckDB does the work.
- **A pivot table you build by dragging.** Rows, columns, totals, calculated columns and colours by value, without writing a formula or a query.
- **Fits how you work.** `tad sales.parquet` from a terminal, or `some-command | tad`. Save a view, or export it as CSV or Parquet.

**In place of the caveat:** Tad is free and open source (MIT). Found a problem? Use Help › Report a Problem or Suggest a Feature…

## A suggested order

1. The update check (app §1), since it must be in the build that goes out.
2. Both Mac builds, and a signed, notarized build (app §4).
3. Release notes and README.
4. The website: deploying, the downloads section, the caveat, the headline and copy.
5. The version to 1.0.0 (app §4), then the checks on real machines (app §3), on CI's builds.
6. Fixes from those checks. Once CI is green on every platform for the commit to release: tag v1.0.0, make the release as a draft from CI's files, check them, and publish it (§2). Then the update from 0.14.0 on both Macs (app §4), the website's links and the mailing list. **The website branch is merged only once the v1.0.0 release and its files are on GitHub:** Netlify publishes the site on every push to master, and its download links point at the 1.0.0 files.
7. Homebrew and Scoop, after 1.0.0 is out: both update themselves, usually within a few hours, and skip pre-releases. Until then `brew install --cask tad` and `scoop install tad` get 0.14.0. Once the cask has 1.0.0, a pull request to Homebrew/homebrew-cask adds `depends_on macos: ">= :ventura"` (**for you**, or I draft it). Nothing is needed before the release.

## Progress

### App §1, the update check at launch: done (2026-11-29)

- **The check** (`app/updater.ts`, `app/updateCheck.ts`): 10 seconds after launch, at most once a day, Tad asks GitHub's API for the latest release (which leaves out pre-releases). It's the same check on every platform. Development builds don't check.
- **Nothing shows** when Tad is up to date, offline, or the check fails. It logs the failure and tries again the next day.
- **A newer version** shows a toast at the bottom of the window for 30 seconds: "Tad 1.0.1 is available · What's new · Install…". "What's new" opens the release's page. "Install…" uses electron-updater on macOS and Windows; on Linux it's "Download…" and opens the release's page.
- **Turning it off:** "Check for Updates at Launch", a checkbox after Check for Updates… (in the Help menu; in the Tad menu on macOS), or `TAD_NO_UPDATE_CHECK=1`. It's kept in `update-check.json` in the user data folder.
- **The menu item's dialogs** name the version ("Tad 1.0.1 is available. You have 0.14.0.") with Install, What's New and Later. Once downloaded: "Restart Now" or "Later", which installs at the next quit. Errors show only when the user asked for the check or the install.
- **Versions compare** with pre-releases first (1.0.0-rc.1 < 1.0.0).
- **Say so:** the Quick Start has a new section, "Your data, and updates". It says what Tad goes online for: DuckDB extensions the first time a file needs one, and the daily check. The website gets the same line with its copy (§4).
- **Tests** (`e2e/update-check.e2e.ts`): the version and once-a-day logic, plus the window against a feed the test serves (`TAD_UPDATE_FEED`, only with `TAD_TEST_HOOKS`). A newer version shows the notice once, the next launch that day doesn't check, and the same version, a failing feed, an unreachable feed and `TAD_NO_UPDATE_CHECK` show nothing.
- **Not tested here:** "Install…" itself. electron-updater only runs in a packaged build. 0.14.0's is checked in §4 once 1.0.0 is out; 1.0's own first runs on the update to 1.0.1.

### App §4, both Mac builds and signing (2026-11-29)

- **Both Macs in one run.** The `mac` targets in `package.json` list x64 and arm64, so `npm run dist` on macOS builds Intel and Apple silicon together. Two separate runs would each write a `latest-mac.yml`, and the second would replace the first. Now there's one, listing both Macs' zips and dmgs. `dist-arm64` is gone.
- **DuckDB's native code.** npm installs it only for the machine it runs on. `tools/addDuckDBBindings.js darwin-x64 darwin-arm64` adds the other Mac's package, as a CI step before `npm run dist`. `tools/afterPack.js` removes the other architecture's package from each app (63 MB), and fails the build if an app lacks its own.
- **Checked locally** with an unsigned build (`CSC_IDENTITY_AUTO_DISCOVERY=false`, which `tools/notarize.js` now skips). The Intel app (under Rosetta) and the Apple silicon app each opened a CSV. Each is the same size as today's.
- **CI's artifacts** now keep `latest-mac.yml` and the blockmaps, so a release can be made from them.
- **Signing and notarization work today.** CI signs and notarizes every macOS build: build 474's app passes `spctl` as "Notarized Developer ID", and `stapler validate` passes. The signing certificate expires on **20 February 2027**, so renewing it is the item **for you**. `tools/notarize.js` now logs when it notarizes, and imports `@electron/notarize` (an ES module) so that it also runs on Node 21.
- **The first CI run with both Macs works** (build 479, 796fe13). The log shows each app keeping only its own DuckDB package, each one notarized, and the four files: `Tad-<version>.dmg` and `-mac.zip` (Intel), and `Tad-<version>-arm64.dmg` and `-arm64-mac.zip`. The macOS job took 19 minutes, up from 12; packaging took 12 minutes, up from 6. Both apps are opened from the artifacts in §3's checks on real machines.

### App §4, release notes and README (2026-11-29)

- **Release notes:** `doc/release-notes-1.0.md`, for the GitHub release and the website's Release Notes once 1.0 has a date. What's new, "Before you upgrade" (each item in §4's list, plus Shift-click selecting columns), and what's fixed, with issue numbers. It takes in `doc/ui-todo.md`'s draft. #278 and #170 are left out until they're checked.
- **README:** the formats Tad opens, the pivot table's features, its own grid in place of SlickGrid, the website's current screenshot in place of 2023's, the Quick Start, the Mac builds, and Homebrew and Scoop.
- **Package managers, checked:** Homebrew's cask (`tad`) and Scoop's Extras bucket have 0.14.0. Chocolatey's `tad` stops at 0.11.0, so it isn't mentioned. Homebrew's cask fetches `Tad-<version>-arm64.dmg` and `Tad-<version>.dmg`, names 1.0 keeps.

### App §2, a pre-release first: checked (2026-11-29), then dropped

- **Dropped (2026-11-29):** there's no pre-release (§2). What was found about 0.14.0 still holds: it's offered the latest full release, so 1.0.0 once it's published, and not a draft.
- **0.14.0 won't be offered a pre-release.** It bundles electron-updater 4.6.5 (read from its `app.asar`). That turns pre-releases on only when the running version is one. For 0.14.0 it asks GitHub for `/releases/latest`, which leaves out pre-releases, and offers that release.

### The website (2026-11-29)

- **How it's deployed (the brief was wrong here).** tadviewer.com is served by Netlify, not GitHub Pages. Netlify publishes `doc/site` from master on every push. The live Quick Start already has today's changes: the new UI's Quick Start (#173) and the "Your data, and updates" section, which describes the 1.0 update check. GitHub Pages is set to build from a workflow with `/docs` as its source, and its status is "errored". It isn't used.
- **So the 1.0 copy isn't on master.** Pushing it would publish it before 1.0 exists. It's on a local branch, `website-1.0` (not pushed), to merge when 1.0 is released.
- **On that branch** (§3, §4 and the proposed copy):
  - The headline, the line under it, the three points, and "Tad is free and open source (MIT). Found a problem? …" in place of the caveat.
  - The second point reads "Rows, columns, totals and colours by value, by dragging. Calculated columns from templates or a short formula." Calculated columns past the templates do take a formula.
  - The header's button downloads the visitor's system's build: Apple silicon's on a Mac, as most Macs are now; the Windows installer; the .deb. Phones, and systems the script doesn't know, get the list. Under it: "Version … · other downloads · `brew install --cask tad`".
  - The downloads, Apple silicon first: "Mac (Apple silicon)", "Mac (Intel)", "Windows", "Linux (.deb)", each with an id of its own. Homebrew and Scoop are mentioned, and the .rpm and .tar.bz2 are on the Releases page.
  - A line on where the data goes, including the update check.
  - Contact points to Help › Report a Problem and GitHub issues, as the app does, in place of the feedback email.
  - Small fixes: a meta description; the title "Tad: a free CSV and Parquet viewer with a pivot table"; an https `og:image`; zooming allowed on phones; the IE 8 shims removed; "DuckDB" spelled so throughout.
  - Checked in Chrome at 1280 and 390 pixels wide: no errors and no sideways scrolling. On a Mac, the button reads "Download for Mac (Apple silicon)".
- **The redesign (approved, done on `website-1.0`, for review):**
  - The look is the app's: Inter (in `doc/site/fonts`, with its licence), the app's colours, light and dark. Bootstrap, jQuery, the glyph font and the old icons are gone.
  - A 17-second video of a pivot being built on 2,000,000 rows, light or dark with the system. It plays muted, without controls, and has a pause button. It doesn't play by itself when motion is reduced. `e2e/site-media.e2e.ts` records the frames and takes the pictures, only with `SITE_MEDIA=1`. `tools/encodeSiteVideo.js` encodes the frames as an H.264 MP4 (2 MB) with Chrome's WebCodecs.
  - "What's new in 1.0", with four pictures: a column pivot with colours, the filter bar and its histogram, the formula bar, and dark mode with a column's menu.
  - The trust line: MIT, since 2017, over 260,000 downloads. After review, the measured speed and its section were dropped (arbitrary figures, and repeated elsewhere), and so were JSON and Excel, how to turn off the update check, and other detail that belongs in the release notes.
  - The downloads already have 1.0's links and file names, so they 404 until the release. The portable Windows build and the .rpm are included.
  - The release notes are on their own page, `release-notes.html`: 1.0 from `doc/release-notes-1.0.md`, with links for its issue numbers, then every earlier version.
  - The mailing list and "Found a problem?" come before a footer that names who makes Tad.
  - Checked in Chrome, light and dark, at 1280 and 390 pixels wide: no errors and no sideways scrolling. Each mode loads only its own video.
- **At the release,** on that branch: the date in the release notes, then merge and push, which publishes it.
- **Not done:** the Quick Start keeps its own look, without the site's header. The copy tool (`tools/copyQuickStart.js`) is where a header would go, so this waits until other work on that file is merged.
- **For you:** the analytics tag (Universal Analytics, which records nothing since 2023: remove it, or replace it with a counter that doesn't track people). Netlify's settings, if master shouldn't publish the site straight away until 1.0 (Netlify's "Stop auto publishing" holds the live version). The GitHub Pages setting, which could be turned off.

### Homebrew, Scoop and macOS 13 (2026-11-29)

- **Homebrew and Scoop update themselves.** The `tad` cask has `autobump: true`, and its URLs (`Tad-<version>-arm64.dmg`, `Tad-<version>.dmg`) match 1.0's file names, so Homebrew's bot bumps it once 1.0 is the latest release on GitHub. Scoop's Extras manifest does the same, from `Tad-Setup-<version>.exe` and the hash in `latest.yml`. Neither takes a pre-release.
- **1.0 needs macOS 13 (Ventura) or later**: Electron 45's `LSMinimumSystemVersion` is 13.0. The release notes now say so under "Before you upgrade".
  - The cask has no `depends_on macos:`, so after the bump Homebrew would install 1.0 on Macs that can't open it. A pull request to Homebrew/homebrew-cask adding `depends_on macos: ">= :ventura"` fixes that. **For you**, after the release (or I can draft it).
  - 0.14.0's updater (electron-updater 4.6) doesn't check a minimum OS. It runs only when someone chooses Check for Updates, and then offers 1.0 on macOS 10.15 to 12, where it won't open. **Decided:** keep the requirement. The website's Mac downloads point people on 10.15 to 12 to Tad 0.14, and "Before you upgrade" says to answer No there, and how to go back to 0.14.
- **JSON and Excel** open (checked in the app: a `.json`, a `.jsonl` and an `.xlsx` file), but the website, the release notes and the Quick Start no longer mention them: Tad is for flat tables, and most spreadsheets aren't.

### The Rec column is now Row count (2026-11-29)

- The record count column is shown as "Row count", under an id no table has (`__tad_row_count`), so a table's own Rec, Rows or Row count column is just one of its columns, and the pivot still shows its row counts. Before, a table with its own Rec got none.
- A view saved with Rec, on a table without a Rec of its own, uses Row count wherever it used Rec. Pivot exports name the column Row count, not Rows.
- Tests: aggtree (a table with its own Rec, Rows and Row count), tadviewer (old views), and the e2e tests for opening files, the sidebar, the filter bar, exports, the grid, column pivots and the journeys. The release notes' line is updated, and the website's video re-recorded (on `website-1.0`).

### NULLs are blank cells again (2026-11-29)

- The grid showed a NULL in a leaf row as the word NULL, in the DuckDB UI's style, which made sparse data hard to read. It's now a blank cell, as in 0.14, on a faint shade that tells it apart from an empty string. In a column pivot's leaf rows, a cell under another key is a plain blank: it isn't a NULL in the data.
- "NULL" is still shown where it names a value: a pivot group's label, a filter's list of values, a color legend.
- The Quick Start's screenshots are taken again.

### From the outside review of the website (2026-11-29)

- Menus scroll when they're taller than the room left in the window. A column's menu, in a short window, ran off the foot of the window, out of reach.
- "Before you upgrade" says how to go back to 0.14 on macOS 10.15 to 12.
- The README no longer lists JSON and Excel, as the website, the release notes and the Quick Start don't.

### App §3, the containers, ARM builds and the Flatpak (2026-11-30)

- **Asked for on 2026-11-30,** as exceptions to "no new features before 1.0": ARM builds for Windows and Linux (#303), and the Flatpak, built and tested. The details are in `doc/installed-build-tests.md` (Progress, step 5).
- **ARM:** `Tad Setup <version>-arm64.exe` sits beside the Intel installer, and `latest.yml` lists both, so each PC updates to its own build. Linux gets an ARM `.deb`, `.rpm` and `.tar.bz2`. The portable build stays Intel only. The website branch links the ARM files.
- **Tested on ARM machines:** Azure has no ARM agents, so a GitHub Actions workflow (`.github/workflows/arm.yml`) tests Azure's files on GitHub's ARM runners. It builds nothing. **For you:** whether that's acceptable, since CI was meant to stay on Azure.
- **The Flatpak:** runtime 26.08 (24.08 is end of life), both architectures, and Tad's file types. **For you:** the Flathub submission.
- **The containers found four faults in the Linux packages:**
  - missing dependencies: Tad doesn't start on a minimal Debian, Fedora or openSUSE;
  - DuckDB's musl build (88 MB) in the Intel packages, which can never load;
  - a "Transaction failed" from dnf on the upgrade from 0.14's `.rpm`;
  - the desktop entry listing its file types several times.

  The fixes were merged on your OK (9e1142d), and in build 518 every container job passes except one, on Intel Fedora, which found a fifth fault. After the upgrade from 0.14's `.rpm`, removing Tad leaves empty directories in `/opt/Tad`, because 0.14's package doesn't own its directories. The fix is on the local branch `rpm-old-dirs` (`doc/installed-build-tests.md`, Progress, step 5). **For you:** merging it, before the version change. Until then, that one job is red on master.
