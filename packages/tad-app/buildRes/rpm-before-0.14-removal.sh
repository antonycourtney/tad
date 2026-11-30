# tadviewer's %triggerun for 0.14's tad package, which runs as an upgrade
# removes tad, just before tad's own removal script. That script runs
# `update-alternatives --remove tad /usr/bin/tad`, naming the link where
# the command wants the program, and Fedora's alternatives fails on it, so
# dnf reported the upgrade as failed (it had worked). Registering
# /usr/bin/tad in the group, at the lowest priority, lets that command
# succeed; the link stays on /opt/Tad/tad, which has priority 100.
update-alternatives --install /usr/bin/tad tad /usr/bin/tad 0 >/dev/null 2>&1 || true
