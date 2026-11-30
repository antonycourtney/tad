#!/bin/bash
# Installs Tad from CI's .deb with apt, as a user would, with the
# dependencies from the package's own list, and checks what it installed:
# the tad command, and the desktop entry and its file types. Then sets the
# pipeline variable TAD_E2E_APP (the installed app) for the tests.
# doc/installed-build-tests.md.
#
#   tools/ci/linux-install.sh <folder with CI's Linux packages>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
pkg="$here/../../packages/tad-app/package.json"
version=$(node -p "require('$pkg').version")
deb=$(find "$1" -name "tadviewer_${version}_$(dpkg --print-architecture).deb" | head -1)
[ -n "$deb" ] || { echo "No tadviewer_${version}_$(dpkg --print-architecture).deb under $1"; exit 1; }
deb=$(readlink -f "$deb") # (apt takes a path to a file, not a name)

echo "Installing $deb"
sudo apt-get update -q
sudo apt-get install -y "$deb"
dpkg -s tadviewer | grep -E "^(Status|Version):"

# The tad command:
target=$(readlink -f /usr/bin/tad || true)
[ "$target" = /opt/Tad/tad ] || { echo "/usr/bin/tad leads to '$target', not /opt/Tad/tad"; exit 1; }

# The desktop entry, and the file types it lists (package.json's):
desktop=/usr/share/applications/tad.desktop
command -v desktop-file-validate >/dev/null || sudo apt-get install -y -q desktop-file-utils
desktop-file-validate "$desktop"
expected=$(node -e "
  const b = require('$pkg').build;
  const types = [...b.linux.mimeTypes, ...b.fileAssociations.filter((a) => a.mimeType).map((a) => a.mimeType)];
  console.log([...new Set(types)].sort().join(' '));")
listed=$(grep '^MimeType=' "$desktop" | cut -d= -f2 | tr ';' '\n' | grep -v '^$' | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')
[ "$listed" = "$expected" ] || { echo "$desktop lists '$listed', not '$expected'"; exit 1; }
echo "The desktop entry lists: $listed"
# The types Tad defines itself (.tad, .duckdb, Parquet) are in the system's
# database (update-mime-database writes a file for each):
for type in $(node -e "require('$pkg').build.fileAssociations.filter((a) => a.mimeType).forEach((a) => console.log(a.mimeType))"); do
  [ -f "/usr/share/mime/$type.xml" ] || { echo "The MIME database doesn't know $type"; exit 1; }
done

# For the record: how Electron's sandbox can work here.
echo "kernel.apparmor_restrict_unprivileged_userns = $(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || echo unset)"
echo "AppArmor profile: $(ls /etc/apparmor.d/tad 2>/dev/null || echo none)"
echo "chrome-sandbox: $(stat -c '%A %U' /opt/Tad/chrome-sandbox)"

# (For the job's later steps, on Azure Pipelines or GitHub Actions.)
if [ -n "${GITHUB_ENV:-}" ]; then
  echo "TAD_E2E_APP=/opt/Tad/tad" >>"$GITHUB_ENV"
else
  echo "##vso[task.setvariable variable=TAD_E2E_APP]/opt/Tad/tad"
fi
