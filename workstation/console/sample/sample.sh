#!/bin/sh
# The engine of the test console, in the shape engine.sh has (the screen runs it the same way):
#   sample.sh serve <dir>       starts the sample engine detached and returns at once
#   sample.sh <action> <json>   one action, one reply line
# It answers from the sample tickets and refuses every write (sample/sample-engine.ts).
set -e
here="$(dirname "$0")"
if [ "${1:-}" = serve ]; then
  dir="$2"
  mkdir -p "$dir"
  chmod 700 "$dir"
  nohup node "$here/sample-engine.ts" serve "$dir" </dev/null >>"$dir/engine.log" 2>&1 &
  echo ok
  exit 0
fi
exec node "$here/sample-engine.ts" "$@"
