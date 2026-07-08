#!/bin/bash
# Build a DMG installer containing csswitch + bun + cscience
set -e

STAGE=/tmp/csswitch-dmg
DMG_OUT="$HOME/Desktop/csswitch-installer.dmg"

echo "==> preparing staging dir"
rm -rf "$STAGE"
mkdir -p "$STAGE"

# 1. csswitch binary (must be built first via build.sh)
if [ ! -f "$HOME/.local/bin/csswitch" ]; then
  echo "ERROR: csswitch not found. Run scripts/build.sh first."
  exit 1
fi
cp "$HOME/.local/bin/csswitch" "$STAGE/csswitch"

# 2. bun binary
BUN_BIN=$(readlink -f "$(which bun)" 2>/dev/null || which bun)
cp "$BUN_BIN" "$STAGE/bun"
chmod +x "$STAGE/bun"

# 3. cscience package
CSCIENCE_SRC="$HOME/.bun/install/global/node_modules/@cometix/cscience"
if [ ! -d "$CSCIENCE_SRC" ]; then
  echo "ERROR: cscience not found at $CSCIENCE_SRC"
  exit 1
fi
cp -r "$CSCIENCE_SRC" "$STAGE/cscience"

# 4. install script + README
cp "$(dirname "$0")/../installer/install.sh" "$STAGE/install.sh"
cp "$(dirname "$0")/../installer/README.txt" "$STAGE/README.txt"
chmod +x "$STAGE/install.sh"

echo "==> creating DMG"
rm -f "$DMG_OUT" /tmp/csswitch-rw.dmg
hdiutil create -ov -volname "csswitch" -fs HFS+ -srcfolder "$STAGE" -format UDRW /tmp/csswitch-rw.dmg 2>&1 | tail -1
hdiutil convert /tmp/csswitch-rw.dmg -format UDZO -o "$DMG_OUT" 2>&1 | tail -1
rm -f /tmp/csswitch-rw.dmg
rm -rf "$STAGE"

echo "==> done: $DMG_OUT ($(du -h "$DMG_OUT" | cut -f1))"
