#!/bin/sh
# Starts Tad inside the Flatpak; zypak gives Electron's sandbox a way to work there.
export TMPDIR="${XDG_RUNTIME_DIR}/app/${FLATPAK_ID}"
exec zypak-wrapper /app/tad/tad "$@"
