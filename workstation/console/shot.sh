#!/bin/sh
# A capture of the console's screen on sample data, taken with `herdr-app shot`, without a physical screen.
#   sh workstation/console/shot.sh console <state> [folder]     prints the path of the PNG on its last line
# <state>: one of sample/states.ts (what shared.json can fix before the start: no click). The folder is created
# if missing (default: a new temporary one). It runs a test console of its own: a throwaway Herdr App home, the screen
# of this clone, the sample engine (sample/) and the sample tickets: no forge, no host, no token, and never your own
# HERDR_APP_HOME, HOME or console settings. The app's own terminal core is a separate one too (its own runtime folder).
# Needs herdr-app, node, and a virtual display (Xvfb, from the xvfb package) or a session's DISPLAY/WAYLAND_DISPLAY.
# Exit code: 0 image taken; 2 not taken (a program is absent: the first line says "non prise : ..."); 1 it failed.
set -eu
screen="${1:-}"; state="${2:-}"
if [ "$screen" != console ] || [ -z "$state" ]; then
  echo "usage: sh workstation/console/shot.sh console <state> [folder]   (states: sample/states.ts)" >&2
  exit 1
fi
bin="${HERDR_APP_BIN:-herdr-app}"
if ! command -v "$bin" >/dev/null 2>&1; then echo "non prise : herdr-app est absent"; exit 2; fi
here="$(cd "$(dirname "$0")" && pwd)"
if [ -z "${FORGE_SHOT_INSIDE:-}" ]; then
  # A virtual display for the app (a program of the xvfb package); an existing session is used only when there is none to start.
  if command -v xvfb-run >/dev/null 2>&1; then
    FORGE_SHOT_INSIDE=1 exec xvfb-run -a -s "-screen 0 1440x900x24" sh "$0" "$@"
  elif [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    echo "non prise : ni xvfb-run ni session graphique (DISPLAY, WAYLAND_DISPLAY)"; exit 2
  fi
fi
out="${3:-$(mktemp -d)}"; mkdir -p "$out"
work="$(mktemp -d)"           # the throwaway installation, HOME and runtime folder: short path (a socket lives in it)
mkdir -m 700 "$work/run"; mkdir "$work/home" "$work/app"
: > "$work/app/.mission-control"
cleanup() {
  # What this test console started, found by the home it was given (the environment of a process names it).
  for p in /proc/[0-9]*; do
    [ -r "$p/environ" ] || continue
    if tr '\0' '\n' 2>/dev/null <"$p/environ" | grep -qx "HERDR_APP_HOME=$work/app"; then kill "${p#/proc/}" 2>/dev/null || true; fi
  done
  # The terminal core the app started for this home only: its runtime folder is ours.
  env -i PATH="$PATH" HOME="$work/home" XDG_RUNTIME_DIR="$work/run" hc server stop >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT INT TERM
# The environment of the test console is built from nothing: no token, no SSH agent, no HC_* of the executor's own core.
run() { env -i PATH="$PATH" HOME="$work/home" XDG_RUNTIME_DIR="$work/run" HERDR_APP_HOME="$work/app" \
  FORGE_CONSOLE_HOME="$work/home" MISSION_CONTROL_HOME="$work/home" NODE_NO_WARNINGS=1 \
  ${DISPLAY:+DISPLAY="$DISPLAY"} ${WAYLAND_DISPLAY:+WAYLAND_DISPLAY="$WAYLAND_DISPLAY"} ${XAUTHORITY:+XAUTHORITY="$XAUTHORITY"} "$@"; }
if ! run node "$here/sample/install-sample.ts" "$work/app" "$state" >/dev/null; then echo "échec : l'installation de la console d'essai a échoué" >&2; exit 1; fi
run "$bin" </dev/null >"$work/app.log" 2>&1 &
# Ready: the window answers and the engine has answered the page's start reads (res- files in the home's engine folder).
n=0
until run "$bin" status >/dev/null 2>&1 && [ "$(ls "$work/app/engine" 2>/dev/null | grep -c '^res-')" -ge 3 ]; do
  n=$((n + 1)); [ "$n" -lt 60 ] || { echo "échec : la console d'essai n'est pas prête après 60 s (journal de l'app : $work/app.log)" >&2; sed -n '1,20p' "$work/app.log" >&2; exit 1; }
  sleep 1
done
sleep 3 # the screen draws what the reads gave
if ! run "$bin" shot "$out/$screen-$state.png" >/dev/null; then echo "échec : herdr-app shot a échoué" >&2; exit 1; fi
echo "$out/$screen-$state.png"
