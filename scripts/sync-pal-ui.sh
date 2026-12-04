#!/bin/bash
# Copies the shared control UI from the CubiPal firmware repo, so the app
# shows the same page as the Pal's own web page. Edit it there
# (CubiPal/web/pal-ui), then run this and commit src/pal-ui.
#   scripts/sync-pal-ui.sh [path to the CubiPal repo]   (default ../CubiPal)
set -e
SRC="${1:-$(dirname "$0")/../../CubiPal}/web/pal-ui"
DEST="$(dirname "$0")/../src/pal-ui"
for f in pal-ui.html pal-ui.css pal-ui.js; do
  cp "$SRC/$f" "$DEST/$f"
done
echo "Copied pal-ui from $SRC"
