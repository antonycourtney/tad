#!/bin/bash
# Removes the installed tadviewer package with apt, and checks that nothing
# of it is left: its files, the tad command, its AppArmor profile.
# doc/installed-build-tests.md.
set -euo pipefail
mapfile -t files < <(dpkg -L tadviewer | while IFS= read -r f; do if [ -f "$f" ] || [ -L "$f" ]; then echo "$f"; fi; done)
echo "tadviewer has ${#files[@]} files"
sudo apt-get remove -y tadviewer
left=()
for f in "${files[@]}" /usr/bin/tad /etc/apparmor.d/tad /opt/Tad; do
  if [ -e "$f" ] || [ -L "$f" ]; then left+=("$f"); fi
done
if [ ${#left[@]} -gt 0 ]; then
  echo "Removing tadviewer left ${#left[@]}, among them: ${left[*]:0:10}"
  exit 1
fi
echo "Removed: nothing of Tad is left"
