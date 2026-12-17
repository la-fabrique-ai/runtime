#!/bin/sh
# The trial of T-54.1: can a program that Herdr's `exec` starts outlive the `exec` that started it?
# It installs a throwaway mod (console-trial) beside the console's own, without touching the console
# screen, and opens it as a tab. Needs the console's installation (CONSOLE_INSTALL, ~/.mc1 by default).
#   trial.sh start    install the mod and open its tab (the console must be open)
#   trial.sh status   say, from the shell, whether each child is still beating (no Herdr needed)
#   trial.sh clean    remove the mod and its folder (the children stop by themselves after 60 s)
set -eu
install="${CONSOLE_INSTALL:-$HOME/.mc1}"
if [ -f "$install/env.sh" ]; then . "$install/env.sh"; fi
home="${HERDR_APP_HOME:-}"
if [ -z "$home" ] || [ ! -f "$home/.mission-control" ]; then
  echo "HERDR_APP_HOME must name the console's separate installation (no env.sh found in $install)." >&2
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
mod="$home/mods/console-trial"
dir="$home/console-trial"
app="$install/Herdr.app/Contents/MacOS/Herdr"
case "${1:-}" in
  start)
    mkdir -p "$mod" "$dir"
    chmod 700 "$dir"
    # Types stripped as install.ts does (stripTypeScriptTypes is experimental: its warning says nothing here).
    NODE_NO_WARNINGS=1 node -e '
      const { stripTypeScriptTypes } = require("node:module"); const fs = require("node:fs");
      fs.writeFileSync(process.argv[2] + "/main.js", stripTypeScriptTypes(fs.readFileSync(process.argv[1] + "/main.ts", "utf8")));
    ' "$here" "$mod"
    cp "$here/mod.json" "$mod/mod.json"
    "$app" do tab.new "{\"name\":\"Essai\",\"mod\":\"console-trial\",\"props\":{\"dir\":\"$dir\"}}"
    cat <<MSG
The tab "Essai" is open. In it, press "plain", then "nohup" (each child beats for 60 s).
Look at:
  1. "exec rendu ok après N ms": N must be small (well under 1000), not ~60000 (exec waited for the child);
  2. the beat must read VIVANT for about 60 s after exec returned;
  3. quit Herdr (Cmd+Q) within those 60 s, then run: $0 status
     each child is either still beating or stopped.
Report the three, and whether the tab opened at all.
MSG
    ;;
  status)
    now=$(date +%s)
    for way in plain nohup; do
      if [ -f "$dir/beat-$way" ]; then echo "$way: last beat $((now - $(cat "$dir/beat-$way"))) s ago"; else echo "$way: never started"; fi
    done
    ;;
  clean)
    rm -r "$mod" "$dir"
    echo "Trial removed."
    ;;
  *) echo "usage: trial.sh start|status|clean" >&2; exit 2 ;;
esac
