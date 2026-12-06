#!/bin/sh
# Opens the console in the human's own Herdr App, on the console layout and its
# Pilot page: the screens are installed again first (they follow this
# checkout), next to the app's other layouts and mods.
set -eu
# The app, where herdr.dev's installer or a drag and drop puts it; HERDR_APP picks another.
bundle="${HERDR_APP:-}"
if [ -z "$bundle" ]; then
  for candidate in /Applications/Herdr.app "$HOME/Applications/Herdr.app"; do
    if [ -x "$candidate/Contents/MacOS/Herdr" ]; then bundle="$candidate"; break; fi
  done
fi
if [ -z "$bundle" ] || [ ! -x "$bundle/Contents/MacOS/Herdr" ]; then
  echo "No Herdr App in /Applications or ~/Applications (https://herdr.dev): install it, or set HERDR_APP." >&2
  exit 1
fi
app="$bundle/Contents/MacOS/Herdr"
home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
# stripTypeScriptTypes is experimental in Node 24: its warning says nothing here.
NODE_NO_WARNINGS=1 node "$(dirname "$0")/install.ts" >/dev/null
# Already open (its socket answers): the app keeps its state in memory and
# writes shared.json over what the installer wrote, so it is told instead,
# through that socket: the console layout, then its Pilot page. The screens
# just installed are reloaded by the app itself.
if [ -S "$home/herdr-app.sock" ] && "$app" do layout.switch '{"name":"console"}' >/dev/null 2>&1; then
  "$app" do console.pilot >/dev/null 2>&1 || true
  echo "Herdr App was already open: switched to the console, on its Pilot."
  exit 0
fi
# Closed: it opens on the layout the installer chose, the console.
open "$bundle"
echo "Herdr App opens on the console."
