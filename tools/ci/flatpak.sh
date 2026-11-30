#!/bin/bash
# Builds Tad's Flatpak with packaging/flatpak's manifest, from this build's
# Linux tarball instead of a release's; checks it as Flathub would; installs
# it; and tests Tad as installed (doc/installed-build-tests.md). Run on Linux
# with flatpak and flatpak-builder, from the repository's root, with
# `npm ci` done, under xvfb-run:
#
#   tools/ci/flatpak.sh <tad-<version>[-arm64].tar.bz2> <label>
#
# - The Flatpak runs as installed, with `flatpak run`, and with Electron's
#   sandbox (zypak), as a user's does.
# - Its files must be under the home folder for the app to open them
#   (--filesystem=home), so the tests' temporary files are put there too.
# - The bundle (.flatpak) is kept for trying it elsewhere:
#   `flatpak install --user tad-<version>-<arch>.flatpak`.
set -euo pipefail

# `flatpak run`, and zypak, which starts Electron's sandboxed processes
# through Flatpak's portal, need a session bus and a runtime folder, which a
# desktop login gives and a CI machine may not: the whole script runs with
# them.
if [ -z "${XDG_RUNTIME_DIR:-}" ]; then
  export XDG_RUNTIME_DIR="$HOME/.xdg-runtime"
  mkdir -p -m 700 "$XDG_RUNTIME_DIR"
fi
if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]; then
  exec dbus-run-session -- "$0" "$@"
fi

tarball=$(readlink -f "$1")
label=$2
repo=$(pwd)
arch=$(flatpak --default-arch)
version=$(node -p 'require("./packages/tad-app/package.json").version')
work="$HOME/tad-flatpak"
out="$repo/packages/tad-app/e2e-results-flatpak/$label"
rm -rf "$work"
mkdir -p "$work" "$out"
manifest="$work/com.tadviewer.Tad.yml"
runtime=$(sed -n 's/^runtime-version: "\(.*\)"$/\1/p' packaging/flatpak/com.tadviewer.Tad.yml)

flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user -y --noninteractive flathub \
  "org.freedesktop.Platform//$runtime" "org.freedesktop.Sdk//$runtime" "org.electronjs.Electron2.BaseApp//$runtime" \
  org.flatpak.Builder

# The manifest and its files, with this build's tarball as the app's source,
# and the version and today's date in the metainfo:
cp packaging/flatpak/* "$work/"
cp -R packages/tad-app/buildRes/icons "$work/icons"
python3 - "$manifest" "$tarball" <<'EOF'
import re, sys
path, tarball = sys.argv[1], sys.argv[2]
s = open(path).read()
# Every "type: archive" source (one for each architecture) becomes this one.
archive = re.compile(r"      - type: archive\n(?:        .*\n|      #.*\n)*")
assert archive.search(s), "no archive source in the manifest"
s = archive.sub("", s, count=0)
s = s.replace("    sources:\n", f"    sources:\n      - type: archive\n        path: {tarball}\n        dest: tad\n", 1)
s = s.replace("        path: ../../packages/tad-app/buildRes/icons\n", "        path: icons\n")
open(path, "w").write(s)
EOF
sed -i "s/VERSION/$version/; s/DATE/$(date -u +%Y-%m-%d)/" "$work/com.tadviewer.Tad.metainfo.xml"
echo "The manifest, as built here:"
sed -n '/^modules:/,$p' "$manifest"

flatpak-builder --user --install --force-clean --state-dir="$work/state" --repo="$work/repo" "$work/build" "$manifest"
flatpak build-bundle "$work/repo" "$out/tad-$version-$arch.flatpak" com.tadviewer.Tad
echo "Built and installed: $(flatpak info --user com.tadviewer.Tad | grep -E 'Version|Arch|Runtime|Installed' | tr -s ' ' | paste -sd ';')"

# Flathub's checks (as its build service runs them), and AppStream's; these
# report, but don't fail the job: some of them are about Flathub's
# repository, which this isn't. (They run in the Builder app's sandbox,
# which is given the work folder.)
lint() {
  echo "== $*"
  flatpak run --filesystem="$work" --command="$1" org.flatpak.Builder "${@:2}" || echo "== ($1 found problems: above)"
}
lint flatpak-builder-lint manifest "$manifest"
lint flatpak-builder-lint repo "$work/repo"
lint appstreamcli validate --no-net "$work/com.tadviewer.Tad.metainfo.xml"

# What the desktop sees: the desktop entry and the file types.
exports="$HOME/.local/share/flatpak/exports/share"
desktop-file-validate "$exports/applications/com.tadviewer.Tad.desktop"
grep -E '^(Exec|MimeType)=' "$exports/applications/com.tadviewer.Tad.desktop"
ls "$exports/mime/packages/com.tadviewer.Tad.xml"

# The checks, on Tad as installed. The app's resources are copied to where
# the tests can name them and the app can open them:
loc=$(flatpak info --user --show-location com.tadviewer.Tad)
cp -R "$loc/files/tad/resources" "$work/resources"
cat >"$work/tad" <<'EOF'
#!/bin/sh
# Tad, as the Flatpak installed it (tools/ci/flatpak.sh).
exec flatpak run --user com.tadviewer.Tad "$@"
EOF
chmod +x "$work/tad"
mkdir -p "$work/tmp"
status=0
(cd packages/tad-app &&
  TMPDIR="$work/tmp" TAD_E2E_APP="$work/tad" TAD_E2E_COMMAND="$work/tad" TAD_E2E_RESOURCES="$work/resources" \
    TAD_E2E_LABEL="$label" npx playwright test --grep @installed) || status=1
cp -R packages/tad-app/e2e-results/installed-pictures/. "$out/" 2>/dev/null || true
cp packages/tad-app/e2e-results/junit.xml "$out/junit.xml" 2>/dev/null || true
[ $status = 0 ] || cp -R packages/tad-app/e2e-results "$out/e2e-results"

flatpak uninstall --user -y --noninteractive com.tadviewer.Tad
if flatpak info --user com.tadviewer.Tad >/dev/null 2>&1; then
  echo "FAIL: com.tadviewer.Tad is still installed" >&2
  status=1
fi
exit $status
