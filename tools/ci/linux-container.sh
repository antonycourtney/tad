#!/bin/bash
# Installs a Linux package in a clean container of a distribution, and tests
# Tad as installed there (doc/installed-build-tests.md, step 5). Run on a
# Linux machine with Docker, from the repository's root, with `npm ci` done,
# under xvfb-run:
#
#   tools/ci/linux-container.sh <image> <package> <label> [<0.14's package>] [--tarball <tar.bz2>]
#
# - In the container: tools/ci/linux-container-install.sh installs the
#   package with the distribution's tool (over 0.14's, if given), and checks
#   that its dependencies are enough, before anything else goes in.
# - Here: the installed-build checks (e2e/installed.e2e.ts) run with
#   Playwright, and Tad runs in the container, through a script that starts
#   it with `docker exec`. The container shares this machine's network (for
#   Playwright's connection), /tmp (for the tests' user data and the X
#   display), the checkout and a work folder (with a copy of the app's
#   resources, for the files the checks open), at the same paths. A
#   container can't give Electron its sandbox, so Tad runs with --no-sandbox
#   here, and only here.
# - With --tarball: the .tar.bz2 unpacked in the same container (which has
#   the package's dependencies by then), and the same checks on it.
# - Then the package is removed, and nothing of it may be left.
set -euo pipefail

image=$1
pkg=$(readlink -f "$2")
label=$3
shift 3
old=""
tarball=""
while [ $# -gt 0 ]; do
  case $1 in
    --tarball) tarball=$(readlink -f "$2"); shift 2 ;;
    *) old=$(readlink -f "$1"); shift ;;
  esac
done
repo=$(pwd)
name="tad-test-$label"
# What's kept of the run (published as the job's artifact, even when the
# install fails): the install's output, and the tests' pictures and results.
results="packages/tad-app/e2e-results-containers/$label"
rm -rf "$results"
mkdir -p "$results"
# (Run locally inside a container that has Docker's socket, TAD_CONTAINER_TMP
# names the volume both share as /tmp, and TAD_CONTAINER_WORK a folder both
# see at the same path.)
work="${TAD_CONTAINER_WORK:-$HOME}/tad-container-$label"
rm -rf "$work"
mkdir -p "$work/pkgs"
cp "$pkg" "$work/pkgs/"
[ -n "$old" ] && cp "$old" "$work/pkgs/"

docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --name "$name" --network host --ipc host \
  -v "${TAD_CONTAINER_TMP:-/tmp}:/tmp" -v "$repo:$repo" -v "$work:$work" -v "$work/pkgs:/pkgs:ro" \
  "$image" sleep infinity >/dev/null
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT

docker exec -e DISPLAY -e XAUTHORITY "$name" bash "$repo/tools/ci/linux-container-install.sh" install \
  "/pkgs/$(basename "$pkg")" ${old:+"/pkgs/$(basename "$old")"} 2>&1 | tee "$results/install.log"

# The checks, here, on Tad in the container:
run_checks() {
  local exe=$1 label=$2
  rm -rf "$work/resources"
  docker cp "$name:$(dirname "$exe")/resources" "$work/resources"
  mkdir -p "$work/home"
  # (Tad runs as this machine's user, as a user would run it, not as root;
  # the files it writes, in the tests' folders, are then theirs to remove.)
  cat >"$work/tad" <<EOF
#!/bin/sh
# Tad, in the container $name, for the checks here (tools/ci/linux-container.sh).
envs=""
for v in \$(env | sed -n 's/^\(TAD_[A-Z_]*\)=.*/\1/p'); do envs="\$envs -e \$v"; done
exec docker exec -i -u $(id -u):$(id -g) -w "\$(pwd)" -e HOME=$work/home -e DISPLAY -e XAUTHORITY -e LANG \$envs $name $exe --no-sandbox "\$@"
EOF
  chmod +x "$work/tad"
  # The tad command's check pipes data to it, and docker exec can't give
  # piped input a terminal; the Ubuntu job checks the command.
  local result=0
  (cd packages/tad-app &&
    TAD_E2E_APP="$work/tad" TAD_E2E_RESOURCES="$work/resources" TAD_E2E_NO_SANDBOX=1 TAD_E2E_LABEL="$label" \
      npx playwright test --grep @installed --grep-invert "the tad command") || result=1
  # Each run of Playwright clears e2e-results, so its picture and results
  # are kept in e2e-results-containers/<label>:
  local out="packages/tad-app/e2e-results-containers/$label"
  mkdir -p "$out"
  cp -R packages/tad-app/e2e-results/installed-pictures/. "$out/" 2>/dev/null || true
  cp packages/tad-app/e2e-results/junit.xml "$out/junit.xml" 2>/dev/null || true
  [ $result = 0 ] || cp -R packages/tad-app/e2e-results "$out/e2e-results"
  return $result
}

status=0
run_checks /opt/Tad/tad "$label" || status=1

if [ -n "$tarball" ]; then
  # (Unpacked here: a clean image may have no bzip2.)
  echo "The .tar.bz2, unpacked: $tarball"
  rm -rf "$work/tarball"
  mkdir -p "$work/tarball"
  tar -xjf "$tarball" -C "$work/tarball" --strip-components=1
  docker cp "$work/tarball" "$name:/opt/tad-tarball"
  run_checks /opt/tad-tarball/tad "$label-tarball" || status=1
fi

docker exec "$name" bash "$repo/tools/ci/linux-container-install.sh" remove || status=1
exit $status
