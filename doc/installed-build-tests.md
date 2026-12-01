# Smoke tests for the installed builds

From a read of master (b7c4c7e) on 2026-11-29. This plans a small set of tests that install what CI packages, and run what was installed, on Windows and Linux. Progress is recorded at the end, as in the other plans.

Items marked **For you** need the maintainer.

## Why

- CI builds the installers on Windows, Linux and macOS, and runs the unit tests and the UI tests on each (`azure-pipelines.yml`). But the UI tests launch the built app in `dist/`, with the Electron in `node_modules`. Nothing installs a package and runs what it installed.
- What ships can break where `dist/` doesn't:
  - files left out of the package (`asarUnpack`, `extraResources`, DuckDB's native package after `tools/afterPack.js`);
  - arguments, which `app/main.ts` reads differently in a packaged app;
  - the package's own data: its dependencies, `Conflicts` and `Replaces`, the file associations, the `tad` command;
  - the sandbox, on a machine set up as a user's is.
- `doc/release-1.0.md` §3 leaves these to checks by hand on real machines. The maintainer's machines are Apple silicon Macs, which can't run x64 Windows or Linux at a usable speed. CI's agents are x64 machines, and already hold the files.
- **The aim:** every green build of master has had its Windows and Linux packages installed, opened on real files, and photographed. What's left for a person is the short list that needs eyes or hardware (see "What stays manual").

## What's there to build on

- **The files.** The Windows job publishes the NSIS installer and the portable build (`WindowsBuildOutputs`); the Linux job publishes the `.deb`, the `.rpm` and the `.tar.bz2` (`LinuxBuildOutputs`).
- **The fixture.** `e2e/fixtures.ts` launches Tad on a file and hands back the grid driver and the view controls. It launches `electron .` in `packages/tad-app`.
- **The switches.** `TAD_TEST_HOOKS`, `TAD_USER_DATA_DIR`, `TAD_NUMBER_LOCALE` and `TAD_NO_UPDATE_CHECK` are read from the environment when the app runs, so they work in a packaged build too.
- **No Electron fuses are set,** so Playwright can launch an installed executable (`executablePath`) as it launches `dist/`.
- **Files to open.** `examples/` (a CSV and two `.tad` files) is installed with the app as extra resources.

## What to build

### 1. The fixture launches an installed app

- With an environment variable naming an executable (say `TAD_E2E_APP`), `openInTad` launches that executable in place of `electron .`. Without it, nothing changes.
- This also works on a build that was packaged but not installed (`release/win-unpacked`, `release/linux-unpacked`, `release/mac-arm64/Tad.app`), so the checks can be written and run on a Mac before CI sees them.
- Every installed-build test first checks that it's testing the right thing: `app.isPackaged` is true, `app.getVersion()` is the version being built, and the app's path is outside the checkout.

### 2. The checks, on every platform

A dozen checks at most, a few minutes a platform. They aren't the full UI tests again: they're the ones a package can fail and `dist/` can't. Tag them (say `@installed`), and reuse existing tests where one already does the job.

- **A CSV opens.** The installed `examples/movie_metadata.csv`, found from `process.resourcesPath`. The row count is right.
- **A saved view opens.** One of the installed `.tad` examples, which finds its CSV beside it and shows its pivot.
- **A Parquet file opens.** This is DuckDB's native package, as packaged.
- **A pivot and a sort,** built through the UI, show the right first rows.
- **Arguments as a user gives them.** A plain file argument; a relative path from another working directory; a path with a space in it. A second launch while Tad is running opens a second window (#129).
- **`--version` and `--help`** print and exit with 0.
- **The Quick Start opens,** with its pictures.
- **The menu** has About, Check for Updates… and Check for Updates at Launch. (The check itself stays off in these tests, except in a test that serves its own feed.)
- **What updates need is there:** `app-update.yml` in the resources, on Windows.
- **Nothing went wrong quietly.** No error dialog was recorded (`__tadErrorDialogs`), and `main.log` has no uncaught exception.

### 3. Windows

On the installer (`Tad-Setup-<version>.exe`), installed silently:

- The install exits with 0. The app, its Start menu shortcut and its entry under Apps (with the right version) are there.
- §2's checks pass on the installed `Tad.exe`.
- **Opening from the shell.** A `.tad` file opened with `Start-Process` (as a double-click does) opens in Tad. `.tad` is Tad's own extension, so no other app competes for it. For `.csv`, `.tsv` and `.parquet`, check that Tad is registered for them: which app is the default is the user's choice on Windows, and a test can't make it.
- **The file isn't locked (#212).** While Tad shows a CSV, another process can overwrite, rename and delete the file. The same for a Parquet file. This doesn't need an installed build, so it may fit better in the regular UI tests, which already run on Windows.
- **Uninstalling silently** removes the app, the shortcut and the entry.

On the portable build (`Tad-<version>-portable.exe`): it opens a CSV without installing anything. Its first start unpacks the app, so give it time.

### 4. Linux

**On CI's Ubuntu agent, set up as a user's machine is:**

- `sudo apt-get install ./tadviewer_<version>_amd64.deb` succeeds, with dependencies from the package's own list.
- §2's checks pass on the installed app, under Xvfb.
- **Without the sandbox workaround.** The `dist/` tests first turn off Ubuntu 24.04's limit on user namespaces (`kernel.apparmor_restrict_unprivileged_userns=0`). A user who installs the `.deb` hasn't done that. Run the installed app without that line. If it only starts with it, that's a finding to report before 1.0, not something to work around in the test.
- **The `tad` command.** `tad file.csv` from a terminal opens the file, and `cat file.csv | tad` opens what was piped, as the website says.
- The installed `.desktop` file passes `desktop-file-validate`, and lists the file types `package.json` does.
- `apt-get remove tadviewer` leaves nothing of the app behind.

**The upgrade from 0.14.** Install 0.14.0's `.deb` from its GitHub release (the package is named `tad`), then 1.0's. `tad` is gone, `tadviewer` is installed, and the `tad` command runs 1.0. This is `release-1.0.md` §3's `Conflicts` and `Replaces` check.

**Other distributions, in containers on the same agent.** A clean image has only what the package asks for, which the agent's image (with hundreds of packages) doesn't show.

- Debian stable and Ubuntu 22.04: the `.deb`. (22.04 speaks to #170, in part.)
- Fedora and openSUSE: the `.rpm`, installed with `dnf` and `zypper`, and then over 0.14.0's `.rpm` (`Obsoletes`).
- In each: install, then launch on a CSV and a Parquet file under Xvfb. A container can't give Electron its sandbox, so `--no-sandbox` is fine here, and only here.
- The `.tar.bz2`: unpack it and run it, in one of them.

### 5. The CI jobs

- New jobs in `azure-pipelines.yml` (CI stays on Azure Pipelines), which depend on the Windows and Linux build jobs and download their artifacts. So the files tested are the files a release is made from.
- **On a fresh agent, not the one that built.** The build agent has the checkout, `dist/` and `node_modules`, which can stand in for a file the package lacks. The fresh agent needs the tests, Playwright and a small Parquet file; how it gets them is yours to choose (see the questions below).
- Results go to the run's Tests tab, as the UI tests' do.
- **A picture from every run, not only failures.** Each platform and distribution saves a screenshot of the installed app showing a pivot of the example data, and the job publishes them as one artifact. Before a release, the maintainer looks through them: it's the nearest thing to seeing the app on each system.
- **Time.** Aim for under 10 minutes a job. If it comes to much more, say so and propose which parts run on every push and which only when asked.

## If time allows

- **A large file on a small machine.** `release-1.0.md` §3 asks for a 1–2 GB CSV on a machine with 8 GB. CI's agents are small: print the agent's memory at the start of the job. If it's about that size, generate the file with DuckDB, open it in the installed app, and record the time to the first rows and the peak memory. Report the numbers; don't fail the build on them.
- **An update, end to end.** "Install…" only runs in a packaged build, and nothing tests it (`release-1.0.md`, Progress, the update check). On Windows, a test could serve a feed with a second build of the same commit numbered 1.0.1, choose Install, and check that 1.0.1 starts. It's the least tested path that matters most after the release. It's also the most work here, so plan it separately.

## Left out

- **macOS.** The maintainer has the machines, and §1 lets the same checks run on a packaged Mac build locally.
- **Flatpak.** `packaging/flatpak` has never been built. Building it in CI is worth its own plan.
- **ARM builds for Windows and Linux** (#303), which are for 1.1.
- **Signing the Windows build.**

## What stays manual

After this, `release-1.0.md` §3's list for a person comes down to:

- a real double-click in Explorer and in a Linux file manager, and what Windows says about an unsigned installer when it's downloaded;
- cancelling the first Open dialog on Linux (#146), unless a native dialog turns out to be drivable under Xvfb;
- #278, and how the app looks on a real screen;
- the Mac checks: both builds, two displays, the update from 0.14.0;
- real `.tad` files saved by 0.14.

## Questions to settle in your plan, before building

1. **One fixture or two?** Is an environment variable on `openInTad` enough, or do the installed-build tests want a fixture of their own?
2. **What does the fresh agent need?** The test data is generated with `@duckdb/node-api` in `e2e/global-setup.ts`. A full `npm ci` on the test agent is simple but slow. A small Parquet file published with the build's artifacts may be enough.
3. **Do the containers hold up?** If Electron under Xvfb in a container is flaky, say so early. Install-only checks in the containers (no launch) still cover the dependencies and the upgrade.
4. **Is anything here already covered,** or wrong about the code? Say so rather than building it.

## An order

1. The fixture (§1) and the checks (§2), passing on a locally packaged Mac build.
2. The Windows job (§3, §5).
3. The Ubuntu job, without the sandbox workaround, and the `tad` command (§4, §5).
4. The upgrade from 0.14's `.deb` (§4).
5. The containers (§4).
6. "If time allows".

Steps 1–4 are worth having before 1.0.0 is tagged. Steps 5 and 6 can follow it.

## Done when

- A build of master shows the installed-build jobs green on Windows and Linux, with a screenshot from each.
- **The tests can fail.** On a branch that isn't pushed to master, break the package on purpose, once each: leave `examples` out of `extraResources`, and leave DuckDB's native package out of the app. The jobs go red, with a message that says what's missing.
- `doc/release-1.0.md` §3 says which of its boxes CI now covers, and which are still a person's.
- `doc/building.md` says how to run the installed-build tests on a local packaged build.

## Progress

### Before step 1: what the plan had wrong, and what was fixed (2026-11-29)

- **Playwright couldn't launch a packaged Tad.** It adds `--inspect=0 --remote-debugging-port=0` (and `--no-sandbox` on Linux) to the command line. For `electron .` it also loads a script that removes them from `process.argv`; with `executablePath` it doesn't. Tad stopped at the first option it didn't know, printed its usage and quit, and so did `tad --no-sandbox file.csv` for a user. Fixed: Tad leaves options it doesn't know to Electron (3ee6665), with a test in `open-files.e2e.ts`.
- **The Linux sandbox:** the `dist/` tests don't depend on the `sysctl` line, as Playwright turns the sandbox off on Linux unless it's launched with `chromiumSandbox: true`. The installed-build tests launch that way, so they run with the sandbox; `TAD_E2E_NO_SANDBOX=1` is for containers.
- **The portable Windows build** has no `app-update.yml`, so its "Install…" would have failed. It now offers "Download…", as the Linux packages do (96d2c1b).
- **`main.log`:** Tad keeps no log file on Windows (`app/main.ts`), so that check runs on macOS and Linux only.
- **The example views** (`examples/*.tad`) named their CSV by a path on the maintainer's Mac, and Tad doesn't look beside a view for its file, so they didn't open anywhere else. Nothing in the app used them. They're no longer shipped (a966b90); the saved-view check uses a view the tests write.
- **Linux file types:** `package.json` gave the file associations no `mimeType`, so the `.desktop` file had no `MimeType` line, and Linux file managers didn't offer Tad. Now it lists CSV, TSV and SQLite as they are, and defines `.tad`, `.duckdb` and Parquet by their extension (c6f5724); compressed CSV isn't listed, so Tad doesn't claim every `.gz` file. Checked in a `.deb` built locally; step 3 checks it on CI.

### Step 1: the fixture and the checks: done (2026-11-29)

- **The fixture** (488e311): with `TAD_E2E_APP` set to an executable, `openInTad` launches it as a user does (`<exe> <file>`, in a working directory the test chooses), with the sandbox, the update check off, and the first-run marker written so the Quick Start stays shut (`firstRun: true` opens it). It returns the user data directory, which a second launch shares to reach the running Tad.
- **The checks:** `e2e/installed.e2e.ts`, 14 tests tagged `@installed`, skipped without `TAD_E2E_APP`. After each test: no error dialog, and no `[error]` line in `main.log` since the test started (not on Windows, which keeps no log file). Each run saves a picture of a pivot of the example data to `e2e-results/installed-pictures/`. `doc/building.md` says how to run them on a packaged Mac build.
- **What they found, fixed in the app** (81b2800):
  - a second launch with a relative path, from another folder, while Tad runs, opened nothing: the running Tad looked for the file in its own folder, not the second launch's;
  - a file URL, as a Linux file manager passes one through the desktop entry's `%U`, opened nothing;
  - in both, nothing said why, or was logged: a file named on the command line that couldn't be opened was dropped. Now it's reported, and with no window open Tad quits after saying so.
- **On a packaged Mac build** (an unsigned arm64 zip, unpacked outside the checkout): all 14 pass, in 22 seconds. The regular UI tests for opening files pass too.

### Step 2: the Windows job: done (2026-11-30)

- **`Windows_installed`** (`azure-pipelines.yml`), after the Windows job, on a fresh agent: the checkout and `npm ci` (with `ELECTRON_SKIP_BINARY_DOWNLOAD`, so the agent has no Electron of its own to fall back on), the Windows job's packages, and no build. The scripts are in `tools/ci`.
- **Install:** `Tad Setup <version>.exe /S /currentuser` exits with 0; the job checks the Start menu shortcut, the entry under Apps (with this version) and that Tad is registered for each of its seven file types. The entry has no `InstallLocation`, so the scripts fall back to the default folder.
- **The checks:** all of `installed.e2e.ts` on the installed `Tad.exe`, plus one for Windows: a `.tad` file opened with `Start-Process`, as a double-click does, opens in the running Tad.
- **Uninstall:** silently, with the entry's own command; then the app, the shortcut, the entry and the file types are gone.
- **The portable build** opens the example CSV (its window shows the file after 16 seconds, from its unpacked copy in Temp) and installs nothing. Playwright can't drive it, as the launcher doesn't pass on the app's output, so the script checks the window's title.
- **For all users,** as IT would install Tad: `/S /allusers`, as administrator, installs into `C:\Program Files\Tad`, with the same checks; it opens the example CSV, and its uninstaller, run silently, leaves nothing (build 510).
- **#212:** in the regular UI tests (`open-files.e2e.ts`), so on all three systems: while Tad shows a CSV or a Parquet file, another program can overwrite, rename and delete it.
- **Time:** about 4.5 minutes, of which `npm ci` is 1.5 (build 510).
- **Results** go to the Tests tab; the picture of the installed app is the artifact `InstalledPictures_Windows`.

### Step 3: the Ubuntu job: done (2026-11-30)

- **`Linux_installed`** (`azure-pipelines.yml`), after the Linux job, on a fresh `ubuntu-latest` agent (Ubuntu 26.04): `npm ci`, the Linux job's packages, no build.
- **Install:** `apt-get install ./tadviewer_<version>_amd64.deb` works; `/usr/bin/tad` leads to `/opt/Tad/tad`; the desktop entry passes `desktop-file-validate` and lists the same types as `package.json`, each with its definition in `/usr/share/mime`.
- **Without the sandbox workaround:** the agent restricts unprivileged user namespaces (`kernel.apparmor_restrict_unprivileged_userns = 1`), `chrome-sandbox` isn't setuid, and the package's AppArmor profile is in place. Tad starts with Chromium's sandbox on, both as Playwright launches it and from the `tad` command, without `--no-sandbox`.
- **The checks:** 14 pass, under Xvfb, in 36 seconds, the `tad` command among them (a file, and data piped to it). The two skipped are for Windows and for `app-update.yml`, which a .deb doesn't have.
- **Removal:** `apt-get remove` leaves none of the package's 104 files, `/usr/bin/tad` or the AppArmor profile.
- **Time:** about 2.5 minutes, with step 4.

### Step 4: the upgrade from 0.14's .deb: done; it found a fault in the package, now fixed (2026-11-30)

- **`tools/ci/linux-upgrade.sh`,** in the same job: installs 0.14.0's `tad_0.14.0_amd64.deb` from its GitHub release, then the new package over it, and expects `tad` gone, `tadviewer` installed, and `tad --version` to print the new version.
- **It fails (build 508), and the fault is in the package.** Ubuntu (since 22.10) and Debian (since 12) have their own package named `tad`: an unrelated JavaScript test runner, version 3.1.1, which installs a `/usr/bin/tad` of its own. The new package says `Conflicts: tad (<< 1.0)`. To meet that, apt upgrades 0.14's `tad` to the test runner, with 40 Node.js packages, instead of removing it. Fedora and openSUSE have no `tad` package, so the .rpm's `Obsoletes` isn't affected.
- **Fixed, with Antony's OK** (6fb37b0): `Conflicts: tad`, with no version, since the two can't share `/usr/bin/tad` anyway; `Replaces: tad (<< 1.0)` stays. In build 513, apt removes 0.14's `tad` and installs `tadviewer` alone, `/usr/bin/tad` leads to `/opt/Tad/tad`, and `tad --version` prints the new version. Someone with the test runner installed has to remove it to install Tad.

### The tests can fail

CI builds only master, so a package broken on purpose can't go through the jobs without being pushed there. On a packaged Mac build instead (step 1's setup): without `examples`, 12 checks fail; without DuckDB's native package, 15 do, as the app can't start. Each failure named the missing file only in a stack trace, so two checks now say it first (ea75e9f, ae27606): "the package has the example CSV" and "the package has DuckDB's native package, for this platform", with the path.

### Step 5: the containers, ARM and the Flatpak: built; the containers found four faults in the Linux packages, fixed on a branch that awaits Antony's OK (2026-11-30)

On 2026-11-30 Antony asked for step 5, for ARM builds for Windows and Linux (#303) and the Flatpak, which "Left out" had put after 1.0, and for the installers to be checked as thoroughly as possible before the release.

- **`Linux_containers`** (`azure-pipelines.yml`, `tools/ci/linux-container.sh`): the Intel `.deb` and `.rpm` in clean containers of Debian 13, Ubuntu 22.04, Fedora, openSUSE Tumbleweed and openSUSE Leap 15.6. Each installs with its own tool (apt, dnf, zypper) and nothing recommended, so the package's declared dependencies have to be enough. `ldd` on every program and library in `/opt/Tad` must find what it needs. The installed-build tests run on Tad there: Playwright on the agent, Tad in the container through `docker exec`, with `--no-sandbox`, as a container can't give Electron its sandbox. The `tad` command's check is left to the Ubuntu job, as piped input can't reach a container's terminal. Removal must leave nothing. Debian and Fedora go over 0.14's package first; Ubuntu 22.04 also runs the `.tar.bz2`. The install's output is kept with the pictures, as `install.log`.
- **It found four faults in the Linux packages, and none in the tests.** The fixes are on the local branch `linux-package-deps` (not pushed), for Antony to merge or not, as the brief asks. Until then the job is red on master, and so are the ARM container and Ubuntu jobs.
  1. **Missing dependencies, as in 0.14's packages.** With only what the `.deb` or `.rpm` declares, Tad doesn't start. `/opt/Tad/tad` needs `libgbm.so.1` and `libasound.so.2` on every distribution (build 515). On Fedora and openSUSE it also needs `libX11-xcb.so.1`, without which it crashes at once (exit 133), even for `--version`. A minimal openSUSE has no fonts, and Chromium aborts. electron-builder's default dependencies leave these out, and desktops usually have them, so only minimal installs show it. The fix adds the libraries to `deb.depends` and `rpm.depends` (by soname for the `.rpm`, which works on both architectures and both distributions), and `liberation-fonts`.
  2. **DuckDB's musl build in the Intel packages.** On a Linux agent, npm installs `@duckdb/node-bindings-linux-x64-musl` beside the glibc package, and `tools/afterPack.js` kept both. DuckDB loads the musl one only on a musl system such as Alpine, where Electron doesn't run. So the packages carried 88 MB (unpacked) that can never load, and `ldd` reported it needs `libc.musl-x86_64.so.1`. The fix makes afterPack keep only the glibc package. The ARM packages never had it.
  3. **On Fedora, the upgrade from 0.14's `.rpm` says it failed.** dnf installs `tadviewer` and removes `tad`, then says "Transaction failed". 0.14's own removal script runs `update-alternatives --remove tad /usr/bin/tad`, which Fedora's alternatives rejects (exit 2). Tad works afterwards, but the user is told it didn't. In the fix, a trigger in the new package runs just before 0.14's removal script and registers `/usr/bin/tad` in the group at priority 0, so that command succeeds. `/usr/bin/tad` still leads to `/opt/Tad/tad` (priority 100), and removing `tadviewer` later removes the `tad` command. It leaves `/opt/Tad`, though: fault 5, below.
  4. **The desktop entry lists Tad's file types more than once:** twice in the ARM `.deb`, and three and four times in the `.rpm`s. The ARM Ubuntu job's check found it. electron-builder 26.18 adds the file associations' types to the configured `linux.mimeTypes` array itself, each time it writes a package, so every package after the first lists them again. (0.14's entries listed no types at all.) The fix makes afterPack ignore a type that's already in that array.
  - **With the four fixes** (packages built locally from the branch):
    - the ARM packages pass the whole flow in Debian 13, Ubuntu 22.04, Fedora 45, Tumbleweed and Leap 15.6 (14 checks each, and removal);
    - the Intel `.rpm` goes over 0.14's on Fedora (emulated): dnf exits 0, and `dnf check` is clean;
    - all four packages' desktop entries pass `desktop-file-validate`, with each type once.
- **The Windows upgrade** (`tools/ci/windows-upgrade.ps1`, in `Windows_installed`): it installs 0.14.0's installer from its GitHub release, silently, for this user, then this build's over it. Apps lists Tad once, with the new version. `Tad.exe` and `app.asar` are the new build's: on master both builds are numbered 0.14.0, so it compares `app.asar`'s hash. The shortcut and the seven file types are in place. Then the uninstaller leaves nothing. It passes in builds 515 and 516; in 516, with the hash check, `app.asar` goes from 0.14.0's (`6A2A7C…`) to this build's (`1E9285…`).
- **ARM builds.** The Windows job builds an ARM installer (`Tad Setup <version>-arm64.exe`) beside the Intel one, and the Linux job builds ARM `.deb`, `.rpm` and `.tar.bz2`. `latest.yml` lists both installers. `tools/ci/check-update-files.js` checks their sizes and hashes, and that electron-updater picks the Intel installer on x64 and the ARM one on arm64 (build 515). The portable build stays Intel only.
- **ARM on ARM machines.** Azure has no ARM agents, so `.github/workflows/arm.yml` runs on GitHub's ARM runners, which are free for public repositories, for the same commit. It waits for Azure's packages, downloads them (`tools/ci/azure-artifact.js`), and runs the same scripts and tests: the Windows installer, the tests, uninstall and the upgrade from 0.14 (whose Intel build an ARM machine ran emulated); the `.deb` on Ubuntu 24.04 with the sandbox, and the `tad` command; Debian, Fedora, Tumbleweed and Leap in containers; and the Flatpak. In run 46491540475 (3556a65):
  - **Windows:** the ARM installer installs with an arm64 `Tad.exe` and the seven file types; 16 checks pass (1 skipped) in 44 seconds; the uninstaller leaves nothing. Over 0.14.0's Intel build, run emulated, it leaves one entry in Apps and an arm64 `Tad.exe`, with the new `app.asar`.
  - **The Flatpak** passes, as above.
  - **The `.deb` and `.rpm`s** fail on faults 1 and 4, as expected until `linux-package-deps` is merged. Locally, from that branch, they pass (above).
- **The Flatpak** (`Flatpak` job, and `flatpak-arm64`; `tools/ci/flatpak.sh`). flatpak-builder builds it from the CI tarball, as Flathub will from the release's, with the manifest moved to the 26.08 runtime (24.08 is end of life) and given an aarch64 source. Then Flathub's linter runs, and it's installed and tested through `flatpak run`, inside zypak's sandbox.
  - Both architectures pass 15 checks, the `tad` command among them, with 2 skipped (for Windows, and for `app-update.yml`). After `flatpak uninstall`, Flatpak no longer lists it (build 515, and runs 46480481020 and 46491540475).
  - The linter finds nothing in the manifest. In the repository it reports only that the screenshots aren't mirrored; Flathub mirrors them itself when it builds.
  - `appstreamcli validate` passes.
  - The bundle is kept as an artifact (118 MB for ARM).
  - Submitting to Flathub is Antony's.
- **macOS:** build 514's notarized builds, checked locally on Apple silicon.
  - Both apps are accepted by Gatekeeper ("Notarized Developer ID"), with their tickets stapled, including copies with the quarantine flag; `syspolicy_check` passes.
  - The installed-build checks pass: 16 on arm64, and 16 on x64 under Rosetta. On x64 that needed a longer wait for a file's first rows, as DuckDB takes more than 30 seconds to read the example CSV under Rosetta (58f1a52).
  - The `.dmg`s themselves aren't signed, which is electron-builder's default; the apps inside are.
- **Time** (build 516):
  - each `Linux_containers` job takes 1.5–2 minutes while it stops at the library check, so the whole flow isn't timed on CI yet;
  - `Flatpak` takes 9 minutes;
  - the ARM packages add about 14 minutes to the Linux build job (23 to 37) and 1–3 to the Windows one;
  - on GitHub, each ARM job waits 15–32 minutes for Azure's packages, then works for 1–7 (Windows 4, the Flatpak 7).

### Step 5: the four fixes merged; a fifth fault, in the upgrade from 0.14's `.rpm` (2026-11-30)

- Antony OK'd `linux-package-deps`, and master fast-forwarded to it (9e1142d). In build 518 and GitHub run 46554480592, every job passes but one:
  - `Linux_containers` now runs the whole flow on the Intel packages. Debian (over 0.14's `.deb`), Ubuntu 22.04 (with the `.tar.bz2`), Tumbleweed and Leap 15.6 pass the installed-build tests (14 passed, 2 skipped), and removal leaves nothing.
  - On GitHub's ARM machines: Ubuntu 24.04, the four containers, Windows and the Flatpak.
  - `Windows`, `Windows_installed`, `Linux`, `Linux_installed`, `Flatpak` and both macOS jobs.
- **5. On Fedora, after the upgrade from 0.14's `.rpm`, removing Tad leaves `/opt/Tad` behind.** The upgrade itself now works: dnf exits 0, and the tests pass. But 0.14's `.rpm` doesn't own its directories, so when the upgrade removes it, the ones `tadviewer` doesn't have (the old `duckdb` and `reltab-bigquery` modules, 10 in all) stay behind, empty. Removing `tadviewer` later then can't remove `/opt/Tad`. Without the upgrade, removal leaves nothing (the ARM Fedora job).
  - The fix was put on the branch `rpm-old-dirs` for Antony to merge or not; it was merged as 2a15f85 (below). It adds a `%triggerpostun` on `tad < 1.0`, which runs once 0.14's files are gone and removes the empty directories under `/opt/Tad`. `tadviewer`'s own `.rpm`s have none.
  - Built locally and run in emulated Intel Fedora: over 0.14 and then removed, nothing is left, and the same holds for a fresh install.
- openSUSE has no upgrade to check. 0.14's `.rpm` requires packages by Fedora's names (`gtk3`, `libXScrnSaver`, `nss`, `libuuid`), so zypper can't install it.
- **Time** (build 518):
  - each `Linux_containers` job takes 2–4 minutes for the whole flow;
  - the Linux build job 34 minutes, Windows 23, `Flatpak` 7.

### Step 5: the fifth fix merged; every job passes (2026-11-30)

Antony OK'd `rpm-old-dirs`, and master fast-forwarded to it (2a15f85). In build 520 and GitHub run 46565294345, every job passes.

- **`Linux_containers`, on the Intel packages:**
  - Fedora installs over 0.14's `.rpm` with no error, and Debian over 0.14's `.deb`.
  - Each distribution passes 14 checks, with 2 skipped. Ubuntu 22.04 passes them twice, for the `.deb` and the `.tar.bz2`.
  - Removal leaves nothing in all five.
- **On GitHub's ARM machines:** Windows, Ubuntu 24.04, the four containers and the Flatpak.
- **The rest:** `Windows`, `Windows_installed`, `Linux`, `Linux_installed`, `Flatpak` and both macOS jobs.
- **Time** (build 520):
  - each `Linux_containers` job takes 2–3 minutes;
  - the Linux build job 34 minutes, Windows 24, `Flatpak` 8.
