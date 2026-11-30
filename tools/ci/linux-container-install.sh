#!/bin/bash
# Inside a clean Linux container (tools/ci/linux-container.sh starts it):
# installs Tad's package with the distribution's own tool, and checks what
# that gives, before anything else is added to the image:
#
#   linux-container-install.sh install <package> [<0.14's package>]
#   linux-container-install.sh remove
#
# - With 0.14's package, that goes in first, and the new one over it: 0.14's
#   `tad` must go (the .deb's Conflicts and Replaces, the .rpm's Obsoletes).
# - Every program and library in /opt/Tad finds the libraries it needs: the
#   package's dependencies are enough on a system that has only them.
# - `tad --version` prints the version.
# - remove: the package manager removes it, and nothing of it is left.
set -euo pipefail

. /etc/os-release
echo "${PRETTY_NAME:-$ID}, $(uname -m)"

if command -v apt-get >/dev/null; then
  pm=apt
elif command -v dnf >/dev/null; then
  pm=dnf
elif command -v zypper >/dev/null; then
  pm=zypper
else
  echo "FAIL: no apt-get, dnf or zypper here" >&2
  exit 1
fi

# Recommended and weak dependencies are left out, so that what's declared
# as required has to be enough.
pm_install() {
  case $pm in
    apt)
      apt-get update -qq
      DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends "$@"
      ;;
    dnf) dnf install -y -q --setopt=install_weak_deps=False "$@" ;;
    zypper) zypper --non-interactive --no-gpg-checks install --allow-unsigned-rpm --no-recommends "$@" ;;
  esac
}
pm_remove() {
  case $pm in
    apt) DEBIAN_FRONTEND=noninteractive apt-get remove -y -q "$@" ;;
    dnf) dnf remove -y -q "$@" ;;
    zypper) zypper --non-interactive remove "$@" ;;
  esac
}
installed() {
  case $pm in
    apt) [ "$(dpkg-query -W -f='${Status}' "$1" 2>/dev/null)" = "install ok installed" ] ;;
    *) rpm -q "$1" >/dev/null 2>&1 ;;
  esac
}
count_packages() {
  case $pm in
    apt) dpkg-query -W -f='${Status}\n' | grep -c "install ok installed" ;;
    *) rpm -qa | wc -l ;;
  esac
}

if [ "${1:-}" = remove ]; then
  pm_remove tadviewer
  if installed tadviewer; then
    echo "FAIL: tadviewer is still installed" >&2
    exit 1
  fi
  # (The package's files outside /opt/Tad, and what its install script
  # adds: the tad command, and on Debian and Ubuntu an AppArmor profile.)
  left=$(ls -d /opt/Tad /usr/bin/tad /usr/share/applications/tad.desktop /usr/share/mime/packages/tad.xml \
    /usr/share/icons/hicolor/512x512/apps/tad.png /etc/apparmor.d/tad 2>/dev/null || true)
  if [ -n "$left" ]; then
    echo "FAIL: left behind: $left" >&2
    exit 1
  fi
  echo "Removed: nothing of Tad is left"
  exit 0
fi

pkg=$2
old=${3:-}
before=$(count_packages)
if [ -n "$old" ]; then
  echo "Installing 0.14's package first: $old"
  pm_install "$old"
  installed tad || { echo "FAIL: 0.14's tad didn't install" >&2; exit 1; }
fi
echo "Installing $pkg"
pm_install "$pkg"
installed tadviewer || { echo "FAIL: tadviewer isn't installed" >&2; exit 1; }
if [ -n "$old" ] && installed tad; then
  echo "FAIL: 0.14's tad is still installed beside tadviewer" >&2
  exit 1
fi
echo "Installed, with $(($(count_packages) - before - 1)) other packages it needs (the image had $before)"

target=$(readlink -f /usr/bin/tad || true)
if [ "$target" != /opt/Tad/tad ]; then
  echo "FAIL: /usr/bin/tad leads to '${target}', not /opt/Tad/tad" >&2
  exit 1
fi

# The libraries each program and library needs, as the dynamic loader finds
# them (ldd is in every image here; it's glibc's):
missing=""
while IFS= read -r -d '' f; do
  case "$(head -c 4 "$f" | od -An -tx1 | tr -d ' \n')" in
    7f454c46) ;;
    *) continue ;;
  esac
  m=$(ldd "$f" 2>/dev/null | grep "not found" || true)
  if [ -n "$m" ]; then
    missing="$missing
$f:
$m"
  fi
done < <(find /opt/Tad -type f \( -perm -u+x -o -name '*.so' -o -name '*.so.*' -o -name '*.node' \) -print0)
if [ -n "$missing" ]; then
  echo "FAIL: libraries the package's dependencies don't provide:$missing" >&2
  exit 1
fi
echo "Every program and library in /opt/Tad finds the libraries it needs"

# (Electron needs a display even for --version: linux-container.sh passes
# its X display in.)
if out=$(TAD_USER_DATA_DIR="$(mktemp -d)" TAD_NO_UPDATE_CHECK=1 /opt/Tad/tad --no-sandbox --version 2>&1); then
  echo "tad --version: $(echo "$out" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+' | tail -1)"
else
  echo "FAIL: tad --version exited with $?:" >&2
  echo "$out" >&2
  exit 1
fi
