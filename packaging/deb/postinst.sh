#!/bin/sh
# Sidetone can not see which package manager put it here, so it leaves a note.
set -e
mkdir -p /usr/share/sidetone
printf 'deb' > /usr/share/sidetone/installed-by
# A `sidetone` command, so the app starts from a terminal too.
ln -sfn /opt/Sidetone/sidetone /usr/bin/sidetone
# Chromium's sandbox helper needs root, or a start from the menu stops at once.
chmod 4755 /opt/Sidetone/chrome-sandbox
exit 0
