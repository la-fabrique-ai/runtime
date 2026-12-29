#!/bin/sh
# A capture of the console's screen on sample data, taken with `herdr-app shot`, without a physical screen.
#   sh workstation/console/shot.sh console <state>... [--width 1440|960] [--out <folder>]
#   sh workstation/console/shot.sh console all [--width 1440|960] [--out <folder>]
# <state>: names of sample/states.ts (what shared.json can fix before the start: no click), or `all` for every one of them. Only those names are taken:
# never a path nor a command from an argument. --width: one of the two widths the screens must hold (1440 and 960); without it, both are taken.
# --out: the folder of the PNGs (created if missing; default: a new temporary one). One line per state and width on stdout: `prise <path>` or
# `non prise : <state> <width> : <why>`; the path is the last word of the line of a capture taken.
# It runs a test console of its own: a throwaway Herdr App home, the screen of this clone, the sample engine (sample/) and the sample tickets: no forge,
# no host, no token, and never your own HERDR_APP_HOME, HOME or console settings. The app's own terminal core is a separate one too (its own runtime folder).
# A program or display the machine lacks is said ("non prise", exit 2) before node is needed, so it holds without node on the PATH.
# The width is the one of the virtual screen (Xvfb, from the xvfb package; or the session's own when there is no xvfb-run). Herdr App opens a window of
# min(1280, width of the screen) x 820 and has no option to size it: at 1440 the window is 1280 px wide (the maintainer accepted it, T-231).
# The app reads its state at its start only: it is started once per state and width.
# Exit code: 0 every image taken; 2 one not taken because a program is absent; 1 one failed or a wrong argument. A state that fails does not stop the others.
set -eu
set -f # no globbing of the state names that are split below
case "$0" in */*) here="$(cd "${0%/*}" && pwd)" ;; *) here="$(pwd)" ;; esac
bin="${HERDR_APP_BIN:-herdr-app}"
WIDTHS="1440 960"
usage() { echo "usage: sh workstation/console/shot.sh console <state>... | all [--width 1440 | 960] [--out <folder>]   (states: sample/states.ts)" >&2; exit 1; }
[ "${1:-}" = console ] || usage
shift
width=""; out=""; states=""
while [ $# -gt 0 ]; do
  case "$1" in
    --width) [ $# -ge 2 ] || usage; width="$2"; shift 2 ;;
    --out) [ $# -ge 2 ] || usage; out="$2"; shift 2 ;;
    -*) usage ;;
    *) states="$states $1"; shift ;;
  esac
done
[ -n "$states" ] || usage
if [ -n "$width" ]; then
  case " $WIDTHS " in *" $width "*) ;; *) echo "largeur refusée : $width (permises : 1440 et 960)" >&2; exit 1 ;; esac
fi
widths="${width:-$WIDTHS}"
# Each result line is said for every state and width; a program that is absent says it for all of them, and exits 2.
absent() { for st in $states; do for w in $widths; do echo "non prise : $st $w : $1"; done; done; exit 2; }
# What the machine lacks: a capture not possible here is "non prise" (2), never an error of the tool.
lacking() {
  command -v "$bin" >/dev/null 2>&1 || absent "herdr-app est absent"
  if [ -z "${FORGE_SHOT_INSIDE:-}" ] && ! command -v xvfb-run >/dev/null 2>&1 && [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then absent "ni xvfb-run ni session graphique (DISPLAY, WAYLAND_DISPLAY)"; fi
}
# Without node the states cannot be read: the machine's lack is then said first (the names are those given); with node, a wrong name is an error first.
command -v node >/dev/null 2>&1 || lacking
# The states the tool knows: the names of sample/states.ts, one per line. A name given on the command line must be one of them.
known="$(node "$here/sample/install-sample.ts" --list)" || { echo "échec : la liste des états est illisible" >&2; exit 1; }
if [ "$states" = " all" ]; then states=" $(echo "$known" | tr '\n' ' ')"; fi
for st in $states; do
  echo "$known" | grep -Fqx -- "$st" || { echo "état inconnu : $st (permis : sample/states.ts, ou all)" >&2; exit 1; }
done
lacking
if [ -z "${FORGE_SHOT_INSIDE:-}" ]; then
  # One virtual display per width (a program of the xvfb package); an existing session is used only when there is none to start.
  out="${out:-$(mktemp -d)}"; mkdir -p "$out"
  worst=0
  for w in $widths; do
    code=0
    if command -v xvfb-run >/dev/null 2>&1; then
      FORGE_SHOT_INSIDE=1 xvfb-run -a -s "-screen 0 ${w}x900x24" sh "$0" console $states --width "$w" --out "$out" || code=$?
    else
      FORGE_SHOT_INSIDE=1 sh "$0" console $states --width "$w" --out "$out" || code=$?
    fi
    if [ "$code" -eq 1 ] || { [ "$code" -ne 0 ] && [ "$worst" -eq 0 ]; }; then worst="$code"; fi
  done
  exit "$worst"
fi

# One capture: its own throwaway installation, HOME and runtime folder (a short path: a socket lives in it), the app started for this state.
one() (
  state="$1"
  work="$(mktemp -d)"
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
  if ! run node "$here/sample/install-sample.ts" "$work/app" "$state" >/dev/null; then echo "non prise : $state $width : l'installation de la console d'essai a échoué"; exit 1; fi
  run "$bin" </dev/null >"$work/app.log" 2>&1 &
  # Ready: the window answers and the engine has answered the page's start reads (res- files in the home's engine folder).
  n=0
  until run "$bin" status >/dev/null 2>&1 && [ "$(ls "$work/app/engine" 2>/dev/null | grep -c '^res-')" -ge 3 ]; do
    n=$((n + 1)); [ "$n" -lt 60 ] || { echo "non prise : $state $width : la console d'essai n'est pas prête après 60 s"; exit 1; }
    sleep 1
  done
  sleep 3 # the screen draws what the reads gave
  if ! run "$bin" shot "$out/console-$state-$width.png" >/dev/null; then echo "non prise : $state $width : herdr-app shot a échoué"; exit 1; fi
  echo "prise $out/console-$state-$width.png"
)

code=0
for st in $states; do
  one "$st" || code=1
done
exit "$code"
