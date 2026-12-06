#!/bin/sh
# Shows a page in the browser of the console that is open: the app being built
# (an address, or a port of this machine) or an HTML mockup (the path of its
# file). The browser starts if there is none, else the page opens in a new tab
# of it. The console then shows the browser's page.
set -eu
if [ $# -ne 1 ] || [ -z "$1" ]; then
  echo "Usage: browse.sh <address | port | HTML file>" >&2
  exit 2
fi
install="${CONSOLE_INSTALL:-$HOME/.mc1}"
app="$install/Herdr.app/Contents/MacOS/Herdr"
if [ ! -f "$install/env.sh" ] || [ ! -x "$app" ]; then
  echo "No console installation in $install (env.sh and Herdr.app): forge init sets it up." >&2
  exit 1
fi
page="$1"
# A file is named by its full path: the browser starts from another folder.
if [ -f "$page" ]; then
  page="$(cd "$(dirname "$page")" && pwd)/$(basename "$page")"
fi
. "$install/env.sh"
if [ ! -S "$HERDR_APP_HOME/herdr-app.sock" ]; then
  echo "The console is not open: start it with herdr/console/launch.sh." >&2
  exit 1
fi
if ! command -v terminal-browser >/dev/null 2>&1; then
  echo "terminal-browser is not installed: brew install terminal-browser" >&2
  exit 1
fi
# The browsers of this installation only (terminal-browser keeps them under XDG_RUNTIME_DIR, set by env.sh).
key="$(terminal-browser ls --all --json 2>/dev/null | node -e '
  let text = "";
  process.stdin.on("data", (chunk) => { text += chunk; }).on("end", () => {
    try { process.stdout.write(JSON.parse(text).browsers[0]?.key ?? ""); } catch { /* none */ }
  });' || true)"
if [ -n "$key" ]; then
  terminal-browser new-tab --browser "$key" "$page" >/dev/null
else
  # None yet: the console reads the page here when it starts the browser.
  printf '%s\n' "$page" >"$HERDR_APP_HOME/console-browser-page"
fi
"$app" do console.browser >/dev/null
echo "Shown in the console's browser: $page"
