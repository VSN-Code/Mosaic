#!/usr/bin/env bash
# Checks release/linux on a Linux PC or in WSL, as root (npm run verify:linux, after npm run dist:linux):
# installs the .deb, then runs scripts/verify-linux.mjs as an ordinary test user ("mosaictest") on a
# virtual screen (Xvfb), so nothing shows on the real screen. Screenshots go to test-output/linux.
# Afterwards the .deb is removed again; the test user's ~/Mosaic is left for a look.
# Needs: node, xvfb, imagemagick (for the screenshots), libfuse2 (to run AppImages).
set -euo pipefail

SRC="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
REL="$SRC/release/linux"
OUT="$SRC/test-output/linux"
USER_NAME=mosaictest
APPIMAGE="$(ls "$REL"/*.AppImage | head -1)"
DEB="$(ls "$REL"/*.deb | head -1)"

[ "$(id -u)" = 0 ] || { echo "Run as root (it installs the .deb)."; exit 1; }
id "$USER_NAME" >/dev/null 2>&1 || useradd -m -s /bin/bash "$USER_NAME"
pkill -u "$USER_NAME" 2>/dev/null || true
sleep 1
rm -rf "/home/$USER_NAME/Mosaic" "/home/$USER_NAME/Apps" "/home/$USER_NAME/Stuff" "/home/$USER_NAME/.config"

echo "Installing $DEB"
cp "$DEB" /tmp/mosaic-test.deb
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq /tmp/mosaic-test.deb >/tmp/mosaic-deb-install.log 2>&1 || { cat /tmp/mosaic-deb-install.log; exit 1; }

mkdir -p "$OUT"
rm -f "$OUT"/*.png
chmod 777 "$OUT"
cp "$SRC/scripts/verify-linux.mjs" /tmp/verify-linux.mjs
cp "$APPIMAGE" /tmp/mosaic-test.AppImage
chmod 755 /tmp/mosaic-test.AppImage

Xvfb :99 -screen 0 1440x900x24 -ac >/dev/null 2>&1 &
XVFB=$!
sleep 1
set +e
runuser -u "$USER_NAME" -- env DISPLAY=:99 HOME="/home/$USER_NAME" node /tmp/verify-linux.mjs /tmp/mosaic-test.AppImage "$OUT"
STATUS=$?
set -e
pkill -u "$USER_NAME" 2>/dev/null || true
kill "$XVFB" 2>/dev/null || true

DEBIAN_FRONTEND=noninteractive apt-get remove -y -qq mosaic >/dev/null 2>&1 || true
if [ -e /opt/Mosaic/mosaic ]; then echo "  FAIL .deb: removing it left the program behind"; STATUS=1; else echo "  ok   .deb: uninstalls cleanly"; fi
[ -d "/home/$USER_NAME/Mosaic/data/workspaces" ] && echo "  ok   .deb: uninstalling keeps the user's boards in ~/Mosaic" || { echo "  FAIL boards gone after uninstall"; STATUS=1; }
exit $STATUS
