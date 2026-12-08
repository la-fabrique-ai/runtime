#!/bin/sh
# Starts the separate Herdr of Console with its own environment, on the console
# layout and its Pilot page: the screens are installed again first (they follow
# this checkout), and the console is made the layout the app opens on.
set -eu
install="${CONSOLE_INSTALL:-$HOME/.mc1}"
app="$install/Herdr.app/Contents/MacOS/Herdr"
if [ ! -f "$install/env.sh" ] || [ ! -x "$app" ]; then
  echo "No console installation in $install (env.sh and Herdr.app): forge init sets it up." >&2
  exit 1
fi
. "$install/env.sh"
# stripTypeScriptTypes is experimental in Node 24: its warning says nothing here.
NODE_NO_WARNINGS=1 node "$(dirname "$0")/install.ts" >/dev/null
# Already open (its socket answers): the app keeps its state in memory and
# writes shared.json over what the installer wrote, so it is told instead,
# through that socket: the console layout, then its Pilot page. The screens
# just installed are reloaded by the app itself.
if [ -S "$HERDR_APP_HOME/herdr-app.sock" ] && "$app" do layout.switch '{"name":"console"}' >/dev/null 2>&1; then
  "$app" do console.pilot >/dev/null 2>&1 || true
  echo "The console was already open: shown on its Pilot."
  exit 0
fi
# While the console is open, `forge sync --watch 1` runs for each installed host
# (`forge hosts --json`), a pass a minute, so a pull request merged on GitHub moves its ticket
# without a manual sync. It inherits this shell's SSH agent; its output goes to
# sync-<host>.log of the installation, and it stops when the app closes.
forge="$(cd "$(dirname "$0")/../.." && pwd)/cli/forge"
pids=""
for host in $("$forge" hosts --json 2>/dev/null | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    try { for (const h of JSON.parse(s).hosts) if (/^[A-Za-z0-9._-]+$/.test(h.host)) console.log(h.host); } catch {}
  });' || true); do
  "$forge" sync --watch 1 --host "$host" >>"$install/sync-$host.log" 2>&1 &
  pids="$pids $!"
done
stop_sync() { [ -z "$pids" ] || kill $pids 2>/dev/null || true; }
trap stop_sync EXIT
trap 'exit 130' INT TERM
"$app"
