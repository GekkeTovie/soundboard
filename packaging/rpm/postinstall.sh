#!/bin/sh
# The note tells the app which package manager installs its updates.
mkdir -p /usr/share/sidetone
printf 'rpm' > /usr/share/sidetone/installed-by
ln -sfn /opt/Sidetone/sidetone /usr/bin/sidetone
# Chromium's sandbox helper needs root, or a start from the menu stops at once.
chmod 4755 /opt/Sidetone/chrome-sandbox
exit 0
