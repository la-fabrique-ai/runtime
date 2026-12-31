#!/bin/bash
# Runs the bash test scripts given, one after the other, each with the user's
# folders cut off from the machine (tests/lib/isolate-env.sh, the same file
# run-node-tests.sh reads): no script reads or writes the real configuration.
# Each script gets its own run folder, removed when it ends. Goes to the end
# whatever fails; the exit code is non-zero if any script did.
# Usage: bash tests/lib/run-bash-tests.sh <script.sh>...
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
rc=0
for t in "$@"; do
  # A subshell: the cut, the folder and the trap are the script's alone.
  (
    RUN_TMP="$(mktemp -d)"
    trap 'rm -r -f "$RUN_TMP"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    # shellcheck source=isolate-env.sh
    . "$HERE/isolate-env.sh"
    bash "$t" </dev/null
    code=$?
    # The guard, as in run-node-tests.sh.
    leaks="$(isolate_env_leaks | head -n 10)"
    if [ -n "$leaks" ]; then
      echo "FAIL: $t wrote under the machine's real folders (first files):" >&2
      echo "$leaks" >&2
      [ "$code" -eq 0 ] && code=1
    fi
    exit "$code"
  ) || rc=1
done
exit "$rc"
