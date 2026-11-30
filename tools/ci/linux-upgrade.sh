#!/bin/bash
# The upgrade from 0.14 on Debian and Ubuntu: installs 0.14.0's .deb from
# its GitHub release (the package was named tad then), then this build's
# tadviewer package over it, as a user's apt would. Checks that tad is
# gone, tadviewer is installed, and the tad command runs this build.
# (release-1.0.md §3: tadviewer's Conflicts and Replaces.)
# doc/installed-build-tests.md.
#
#   tools/ci/linux-upgrade.sh <folder with CI's Linux packages>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
version=$(node -p "require('$here/../../packages/tad-app/package.json').version")
deb=$(find "$1" -name "tadviewer_${version}_amd64.deb" | head -1)
[ -n "$deb" ] || { echo "No tadviewer_${version}_amd64.deb under $1"; exit 1; }
deb=$(readlink -f "$deb") # (apt takes a path to a file, not a name)

old=$(mktemp -d)/tad_0.14.0_amd64.deb
curl -fsSL -o "$old" https://github.com/antonycourtney/tad/releases/download/v0.14.0/tad_0.14.0_amd64.deb
sudo apt-get install -y "$old"
dpkg -s tad | grep -E "^(Status|Version):"

echo "Installing $deb over it"
sudo apt-get install -y "$deb"

installed() { dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q "install ok installed"; }
if installed tad; then echo "tad is still installed"; exit 1; fi
installed tadviewer || { echo "tadviewer isn't installed"; exit 1; }
dpkg -s tadviewer | grep -E "^(Status|Version):"
target=$(readlink -f /usr/bin/tad || true)
[ "$target" = /opt/Tad/tad ] || { echo "/usr/bin/tad leads to '$target', not /opt/Tad/tad"; exit 1; }
owner=$(dpkg -S /opt/Tad/tad | cut -d: -f1)
[ "$owner" = tadviewer ] || { echo "/opt/Tad/tad belongs to '$owner'"; exit 1; }

# The tad command runs this build (its own user data, so it can't hand off
# to another Tad):
printed=$(TAD_USER_DATA_DIR=$(mktemp -d) TAD_NO_UPDATE_CHECK=1 xvfb-run -a tad --version)
[ "$printed" = "$version" ] || { echo "tad --version printed '$printed', not $version"; exit 1; }
echo "After the upgrade, tad --version prints $printed"
