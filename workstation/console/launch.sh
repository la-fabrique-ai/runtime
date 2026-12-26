#!/bin/sh
# Starts the separate Herdr of Console with its own environment, on the console
# layout of the last console chosen (the old one, with its Pilot page, unless the new one was the last): the screens are
# installed again first (they follow this checkout), and that layout is the one the app opens on.
set -eu
install="${CONSOLE_INSTALL:-$HOME/.mc1}"
# macOS : le bundle Herdr.app copié ; Linux : le binaire herdr-app copié.
case "$(uname -s)" in
  Darwin) app="$install/Herdr.app/Contents/MacOS/Herdr" ;;
  *) app="$install/herdr-app" ;;
esac
if [ ! -f "$install/env.sh" ] || [ ! -x "$app" ]; then
  echo "No console installation in $install (env.sh and the Herdr App binary): forge init sets it up." >&2
  exit 1
fi
. "$install/env.sh"
# stripTypeScriptTypes is experimental in Node 24: its warning says nothing here.
NODE_NO_WARNINGS=1 node "$(dirname "$0")/install.ts" >/dev/null
# While the console is open, `forge sync --watch 10s` runs for each installed
# host (`forge hosts --json`): a merged pull request moves its ticket within ten
# seconds, without a manual sync. A watch never forwards the SSH agent and never
# fetches a repository without a deploy key (the console's button does, on
# demand): nothing runs in the background with the personal key. Its output goes
# to sync-<host>.log of the installation. One watch per installation (sync.pid): a console already
# open starts it if none runs. It outlives the app process started here, since
# Herdr restarts itself after an update, and stops once no Herdr of this
# installation runs, then closes the shared SSH connections.
forge="$(cd "$(dirname "$0")/../.." && pwd)/cli/forge"
# The shared SSH connection to each host, opened once and without the agent, before the app, the
# agents' sessions and the sync watches start: each of them would otherwise open its own (a touch of
# the hardware key each). It is closed below, by the watch, which outlives the app.
"$forge" connection open || echo "The connection to a host could not be opened: the console opens each one as it needs it." >&2
start_watch() {
  pidfile="$install/sync.pid"
  if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then return 0; fi
  (
    pids=""
    n_host=0
    for host in $("$forge" hosts --json 2>/dev/null | node -e '
      let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
        try { for (const h of JSON.parse(s).hosts) if (/^[A-Za-z0-9._-]+$/.test(h.host)) console.log(h.host); } catch {}
      });' || true); do
      # Not all in the same second: each host's watch starts two seconds after the previous one.
      ( [ "$n_host" -eq 0 ] || sleep $((n_host * 2))
        exec "$forge" sync --watch 10s --host "$host" >>"$install/sync-$host.log" 2>&1 ) &
      n_host=$((n_host + 1))
      pids="$pids $!"
    done
    trap '[ -z "$pids" ] || kill $pids 2>/dev/null || true' EXIT
    trap 'exit 0' INT TERM HUP
    # The app may not be up yet: a minute to appear, then as long as it runs.
    n=0
    while ! pgrep -f "$app" >/dev/null 2>&1 && [ "$n" -lt 60 ]; do sleep 1; n=$((n + 1)); done
    while pgrep -f "$app" >/dev/null 2>&1; do sleep 5; done
    # No console of this installation runs any more: the shared connections are closed.
    "$forge" connection close >/dev/null 2>&1 || true
  ) </dev/null >/dev/null 2>&1 &
  echo "$!" >"$pidfile"
}
# Already open (its socket answers): the app keeps its state in memory and
# writes shared.json over what the installer wrote, so it is told instead,
# through that socket: the layout the console opens on (the last one chosen of the old console and the new one,
# the old one when none was), then, for the old one only, its Pilot page. The screens
# just installed are reloaded by the app itself.
if [ -S "$HERDR_APP_HOME/herdr-app.sock" ]; then
  layout="$(NODE_NO_WARNINGS=1 node "$(dirname "$0")/install.ts" --layout 2>/dev/null)" || layout=console
  if "$app" do layout.switch "{\"name\":\"$layout\"}" >/dev/null 2>&1; then
    if [ "$layout" = console ]; then
      "$app" do console.pilot >/dev/null 2>&1 || true
      echo "The console was already open: shown on its Pilot."
    else
      echo "The console was already open: shown on the new console."
    fi
    start_watch
    exit 0
  fi
fi
# Linux: the app needs a desktop session and a Vulkan driver; without one it
# would not start, so it is not started.
if [ "$(uname -s)" = "Linux" ] && [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
  echo "No desktop session (DISPLAY or WAYLAND_DISPLAY): Herdr App on Linux needs one, plus a Vulkan driver: not started." >&2
  exit 1
fi
start_watch
"$app"
