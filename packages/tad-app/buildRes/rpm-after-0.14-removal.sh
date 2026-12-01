# tadviewer's %triggerpostun for 0.14's tad package, which runs as an
# upgrade removes tad, once tad's files are gone. 0.14's .rpm doesn't own
# its directories, so removing it leaves the ones tadviewer doesn't have
# (the old DuckDB and BigQuery modules), empty, and removing tadviewer
# later can't remove /opt/Tad. tadviewer's own package has no empty
# directories, so every empty one under /opt/Tad is 0.14's.
if [ -d /opt/Tad ]; then
  find /opt/Tad -mindepth 1 -depth -type d -empty -delete >/dev/null 2>&1 || true
fi
