#!/bin/sh
# Checks the console's modules with Herdr App itself: installs the screen and the bar of this clone into a
# throwaway home (marked with .mission-control, never your own HERDR_APP_HOME) and runs
# `herdr-app check <mod folder>` on each mod. It loads each module once, without a window: a broken import
# or a throw at load fails; the layout and the later states are not checked (see CLAUDE.md of this folder).
#
#   sh workstation/console/check-module.sh [screen folder]      (or: pnpm run check:module)
#
# Exit code: 0 when every module passed, and also 0 when herdr-app is absent (the first line then says
# "non lancée : herdr-app est absent": nothing was checked, and nothing says ok); 1 when a check or the
# install failed (the cause of Herdr App is printed). HERDR_APP_BIN names another herdr-app program.
# Not part of `pnpm test`: the automatic tests never depend on the app.
set -eu
bin="${HERDR_APP_BIN:-herdr-app}"
if ! command -v "$bin" >/dev/null 2>&1; then
  echo "non lancée : herdr-app est absent"
  exit 0
fi
here="$(cd "$(dirname "$0")" && pwd)"
home="$(mktemp -d)"
trap 'rm -rf "$home"' EXIT INT TERM
: > "$home/.mission-control"
# stripTypeScriptTypes is experimental in Node 24: its warning says nothing here.
if ! HERDR_APP_HOME="$home" NODE_NO_WARNINGS=1 node "$here/install.ts" ${1:+"$1"} >/dev/null; then
  echo "échec : l'installation de l'écran dans le dossier jetable a échoué" >&2
  exit 1
fi
failed=0
for mod in "$home"/mods/*/; do
  name="$(basename "$mod")"
  # Herdr App runs the module's init(): the home is the throwaway one, never the person's.
  if out="$(HERDR_APP_HOME="$home" "$bin" check "$mod" 2>&1 </dev/null)"; then
    echo "$name : chargé sans erreur par herdr-app check"
  else
    echo "échec : $name" >&2
    echo "$out" >&2
    failed=1
  fi
done
exit "$failed"
