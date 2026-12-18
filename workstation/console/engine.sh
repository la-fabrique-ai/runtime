#!/bin/sh
# Runs the engine for the screen (docs/reading.md).
#   engine.sh <action> <json>   one action: one reply line, then it exits (the fallback, and the tests)
#   engine.sh serve <dir>       starts the engine that stays open, detached, and returns at once; the screen
#                               then talks to it through files in <dir> (engine/spool.ts). A live engine
#                               holding <dir> is left alone, so starting twice is harmless.
set -e
here="$(dirname "$0")"
if [ "${1:-}" = serve ]; then
  dir="$2"
  mkdir -p "$dir"
  chmod 700 "$dir"
  # No input, no output kept open: `exec` waits for the pipes to close, not for the child. nohup so that a hang-up
  # of Herdr's terminal cannot stop it (the trial of T-54.1 showed a plain child survives, this costs nothing).
  nohup node "$here/engine/cli.ts" serve "$dir" </dev/null >>"$dir/engine.log" 2>&1 &
  echo ok
  exit 0
fi
exec node "$here/engine/cli.ts" "$@"
