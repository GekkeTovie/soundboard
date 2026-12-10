#!/usr/bin/env bash
# Runs the FUSE / start-at-login cases on a Docker host, one case per container.
# Usage (from the folder that holds src/ and out/):
#   DISTRO=ubuntu CASES="mount extract source" bash src/tests/containers/run-login-matrix.sh
set -uo pipefail
DISTRO=${DISTRO:?DISTRO is required}
CASES=${CASES:-"mount extract source"}
IMAGE=${IMAGE:-sbl-$DISTRO}
SRC=${SRC:-$PWD/src}
OUT=${OUT:-$PWD/out}
APPIMAGE=${APPIMAGE:-/out/Sidetone-1.0.7.AppImage}

for CASE in $CASES; do
  FLAGS=""
  [ "$CASE" = mount ] && FLAGS="--privileged --device /dev/fuse"
  echo "##### $DISTRO $CASE"
  docker run --rm $FLAGS \
    -e DISTRO="$DISTRO" -e CASE="$CASE" -e APPIMAGE="$APPIMAGE" \
    -v "$SRC":/src:ro -v "$OUT":/out "$IMAGE" \
    bash /src/tests/containers/linux-login.sh 2>&1 |
    grep -E '^(#####|===)|\{"step"' || true
  echo "##### end $DISTRO $CASE"
done
