#!/usr/bin/env bash
# Builds the Linux release (npm run dist:linux runs this; on Windows it runs inside WSL):
#   release/linux/Mosaic-<version>-x86_64.AppImage   runs on any 64-bit Linux
#   release/linux/Mosaic_<version>_amd64.deb         installs on Ubuntu, Debian, Mint, Pop!_OS
# Linux programs have to be packed on Linux (file permissions and links), so the project is copied to a
# build folder on the Linux side, built there with Linux packages, and the two files copied back.
# Usage: bash scripts/dist-linux.sh [project folder]
set -euo pipefail

SRC="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
WORK="${MOSAIC_LINUX_BUILD:-$HOME/mosaic-linux-build}"
echo "Project: $SRC"
echo "Building in: $WORK"
mkdir -p "$WORK"

# the sources only; node_modules stay in the build folder between runs (they are Linux ones there)
rsync -a --delete \
  --exclude=/node_modules --exclude=/out --exclude=/release --exclude=/test-output --exclude=/.mosaic-dev \
  --exclude=/.git --exclude=/playwright-report --exclude=/test-results --exclude=/docs \
  "$SRC/" "$WORK/"

cd "$WORK"
npm ci --no-audit --no-fund
npm run build
node scripts/make-icon.mjs
rm -rf release/build
npx electron-builder --linux --config electron-builder.yml --publish never

mkdir -p "$SRC/release/linux"
rm -f "$SRC"/release/linux/*.AppImage "$SRC"/release/linux/*.deb
cp release/build/*.AppImage release/build/*.deb "$SRC/release/linux/"
chmod +x "$SRC"/release/linux/*.AppImage 2>/dev/null || true
echo
echo "Done:"
ls -la "$SRC/release/linux"
