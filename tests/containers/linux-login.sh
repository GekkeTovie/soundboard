#!/usr/bin/env bash
# One FUSE / start-at-login case inside a container. Runs as root.
# Usage: DISTRO=ubuntu CASE=mount|extract|source|moved|disabled \
#        APPIMAGE=/out/Sidetone-1.0.7.AppImage bash linux-login.sh
#
# mount    AppImage mounted with FUSE (needs --privileged --device /dev/fuse)
# extract  AppImage unpacked with APPIMAGE_EXTRACT_AND_RUN=1, FUSE package removed
# source   Electron from the checkout, FUSE package removed: must show no banner
# moved    AppImage in another folder after the entry was written: entry follows it
# disabled the desktop turned the entry off with Hidden=true: switch goes off
set -uo pipefail
DISTRO=${DISTRO:-unknown}
CASE=${CASE:?CASE is required}
APPIMAGE=${APPIMAGE:-}
RESULT="/out/${DISTRO}-${CASE}.jsonl"
HOME_DIR=/home/tester
ENTRY="$HOME_DIR/.config/autostart/sidetone.desktop"

rm -f "$RESULT"
touch "$RESULT"
note() { echo "$*" | tee -a "/out/${DISTRO}-${CASE}.log" >&2; }

rm -rf /work
mkdir -p /work /out
cp -a /src/. /work/
chown -R tester /work /out
chmod -R a+rwX /out

# The machines that never installed FUSE: take the library away for every case
# that is not a real mount, so the detection has nothing to find.
if [ "$CASE" != mount ]; then
  case "$DISTRO" in
    ubuntu) apt-get remove -y libfuse2t64 fuse >/dev/null 2>&1 ;;
    debian) apt-get remove -y libfuse2 fuse >/dev/null 2>&1 ;;
    arch) pacman -Rns --noconfirm fuse2 >/dev/null 2>&1 ;;
  esac
fi

note "=== case $DISTRO/$CASE"
note "=== /dev/fuse: $( [ -e /dev/fuse ] && echo present || echo absent )"
note "=== libfuse.so.2 in ldconfig: $(ldconfig -p 2>/dev/null | grep -c 'libfuse\.so\.2' )"
note "=== os-release: $(grep -E '^(ID|VERSION_ID)=|^ID_LIKE=' /etc/os-release | tr '\n' ' ')"
case "$DISTRO" in
  ubuntu|debian) apt-get install -y --no-install-recommends desktop-file-utils >/dev/null 2>&1 ;;
  arch) pacman -S --noconfirm --needed desktop-file-utils >/dev/null 2>&1 ;;
esac

Xvfb :99 -screen 0 1280x900x24 -ac -nolisten tcp > /tmp/xvfb.log 2>&1 &
sleep 2
export DISPLAY=:99

stop_app() {
  pkill -9 -u tester >/dev/null 2>&1
  sleep 2
}

setup_source() {
  note "=== npm ci for the source run"
  su - tester -c 'cd /work && npm ci --no-audit --no-fund >/dev/null 2>&1; npm run build >/dev/null 2>&1; if [ ! -x node_modules/electron/dist/electron ]; then
    version=$(node -p "require(\"./node_modules/electron/package.json\").version")
    rm -rf node_modules/electron/dist
    curl -fsSL -o /tmp/electron.zip "https://github.com/electron/electron/releases/download/v$version/electron-v$version-linux-x64.zip"
    unzip -q /tmp/electron.zip -d node_modules/electron/dist
    printf electron > node_modules/electron/path.txt
  fi' || note "=== npm ci failed"
}

start_app() {
  local extra="" program args=""
  case "$CASE" in
    mount)
      program="$APPIMAGE" ;;
    source)
      setup_source
      program="/work/node_modules/.bin/electron"; args="/work" ;;
    extract|moved|disabled)
      program="$APPIMAGE"; extra="APPIMAGE_EXTRACT_AND_RUN=1" ;;
    *) note "UNKNOWN-CASE $CASE"; return 1 ;;
  esac
  note "=== start $program $args (${extra:-mounted})"
  su - tester -c "cd /work && DISPLAY=:99 $extra $program $args \
    --no-sandbox --disable-gpu --disable-dev-shm-usage --remote-debugging-port=9222 \
    > /tmp/app.log 2>&1 & echo \$! > /tmp/app.pid"
  for _ in $(seq 1 90); do
    curl -sf http://127.0.0.1:9222/json/list >/dev/null 2>&1 && break
    sleep 1
  done
  sleep 4
}

state() { node /src/tests/containers/fuse-login.mjs "$1" 9222 2>&1 | tee -a "$RESULT"; }
entry_file() {
  if [ -f "$ENTRY" ]; then
    note "=== entry: present"
    sed -n '1,20p' "$ENTRY" | tee -a "/out/${DISTRO}-${CASE}.log" >&2
    note "=== Exec: $(grep -m1 '^Exec=' "$ENTRY")"
    if command -v desktop-file-validate >/dev/null 2>&1; then
      if desktop-file-validate "$ENTRY"; then note "=== desktop-file-validate: ok"; else note "=== desktop-file-validate: FAILED"; fi
    else
      note "=== desktop-file-validate: not installed"
    fi
  else
    note "=== entry: missing"
  fi
}

# The entry a desktop runs at login: exactly its Exec line, nothing else.
run_entry() {
  local exec_line
  exec_line=$(grep -m1 '^Exec=' "$ENTRY" | cut -d= -f2-)
  note "=== login run: $exec_line"
  su - tester -c "DISPLAY=:99 $exec_line --no-sandbox --disable-gpu > /tmp/login.log 2>&1 & echo \$! > /tmp/login.pid"
  sleep 20
  if xwininfo -root -tree | grep -qi sidetone; then
    note "=== login run: window open"
    xwininfo -root -tree | grep -i sidetone | head -2 | tee -a "/out/${DISTRO}-${CASE}.log" >&2
  else
    note "=== login run: NO WINDOW"
  fi
  tail -5 /tmp/login.log | tee -a "/out/${DISTRO}-${CASE}.log" >&2
  stop_app
}

case "$CASE" in
  mount|extract|source)
    start_app
    state read
    import -window root "/out/${DISTRO}-${CASE}.png" 2>/dev/null && note "=== screenshot ok"
    state on
    entry_file
    if [ "$CASE" = mount ]; then
      stop_app
      run_entry
      start_app
      state read
      state off
      entry_file
      stop_app
    fi
    if [ "$CASE" = extract ]; then
      state off
      entry_file
    fi
    note "=== app log (fuse, login)"; grep -hE '\[(fuse|login)\]' /tmp/sbdata/sidetone.log "$HOME_DIR/.config/Sidetone/sidetone.log" 2>/dev/null | tee -a "/out/${DISTRO}-${CASE}.log" >&2
    note "=== app output (tail)"; tail -8 /tmp/app.log | tee -a "/out/${DISTRO}-${CASE}.log" >&2
    stop_app
    ;;
  moved)
    start_app
    state on
    entry_file
    stop_app
    mkdir -p "$HOME_DIR/Apps" && cp -a "$APPIMAGE" "$HOME_DIR/Apps/Sidetone.AppImage" && chown -R tester "$HOME_DIR/Apps"
    APPIMAGE="$HOME_DIR/Apps/Sidetone.AppImage"
    note "=== the AppImage moved to $APPIMAGE"
    start_app
    state read
    entry_file
    note "=== entry follows the new path: $(grep -m1 -c "^Exec=$APPIMAGE\$" "$ENTRY")"
    stop_app
    ;;
  disabled)
    mkdir -p "$HOME_DIR/.config/autostart"
    cat > "$ENTRY" <<EOF
[Desktop Entry]
Type=Application
Name=Sidetone
Exec=$APPIMAGE
Terminal=false
Hidden=true
EOF
    chown -R tester "$HOME_DIR/.config"
    note "=== pre-set entry with Hidden=true"
    start_app
    state read
    entry_file
    stop_app
    ;;
  *) note "UNKNOWN-CASE $CASE"; exit 1 ;;
esac

note "=== done"
