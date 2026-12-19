#!/bin/sh
# Shows a page in the browser of the console that is open: the app being built
# (an address, or a port of this machine) or an HTML mockup (the path of its
# file). The console starts its browser if there is none, else opens the page
# in a new tab of it, then shows the browser's page.
set -eu
if [ $# -ne 1 ] || [ -z "$1" ]; then
  echo "Usage: browse.sh <address | port | HTML file>" >&2
  exit 2
fi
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
page="$1"
# A name that starts with a dash is a path, never an option.
case "$page" in -*) page="./$page" ;; esac
if [ -f "$page" ]; then
  # A file is named by its full path: the browser starts from another folder.
  page="$(cd "$(dirname -- "$page")" && pwd)/$(basename -- "$page")"
else
  # A bare port is this machine's.
  case "$page" in *[!0-9]*) ;; *) page="localhost:$page" ;; esac
fi
. "$install/env.sh"
if [ ! -S "$HERDR_APP_HOME/herdr-app.sock" ]; then
  echo "The console is not open: start it with workstation/console/launch.sh." >&2
  exit 1
fi
# The console owns its browsers: it alone knows which one takes the page. Each
# request is a file of its own, whole from its first moment (written beside,
# then moved in), named so that the oldest is read first.
asked="$HERDR_APP_HOME/console-browser-pages"
mkdir -p "$asked"
request="$(date +%s)-$$"
printf '%s\n' "$page" >"$asked/.$request"
mv "$asked/.$request" "$asked/$request"
if ! "$app" do console.browser >/dev/null; then
  rm -f "$asked/$request"
  echo "The console did not take the request." >&2
  exit 1
fi
echo "Asked in the console's browser: $page"
