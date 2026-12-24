#!/bin/bash
# Runs `node --test` with the options and files given, with git cut off from the
# machine: no global or system config (a signing key, a hook path, an identity
# that would only pass on the developer's own machine), and a fixed test
# identity so commits in throwaway repositories always have an author.
set -e

export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test
export GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test
export GIT_COMMITTER_EMAIL=test@example.com

# Every folder a test makes with mkdtemp(tmpdir()) lands in one folder of this
# run, removed on exit whatever the result (a failing test, a signal): nothing a
# suite creates stays in /tmp. A caller's own TMPDIR is only the parent.
RUN_TMP="$(mktemp -d)"
trap 'rm -r -f "$RUN_TMP"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
export TMPDIR="$RUN_TMP"

# The slowest tests, on request: FORGE_SLOW_TESTS=<seconds> lists, after the run,
# the tests that took that long or more (file, name, duration), on stdout, and
# appends the same lines to the file FORGE_SLOW_TESTS_FILE when it is set. Without
# it nothing below runs: the output and the exit code are node's own.
if [ -n "${FORGE_SLOW_TESTS:-}" ]; then
  HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  SLOW="$RUN_TMP/slow-tests.tsv"
  export FORGE_SLOW_TESTS_ROOT="$(cd "$HERE/../.." && pwd)"
  export FORGE_SLOW_TESTS_MS="$(awk -v s="$FORGE_SLOW_TESTS" 'BEGIN { printf "%d", s * 1000 }')"
  # The usual reporter stays on stdout; the slow-test one writes to its own file.
  code=0
  node --test --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter="$HERE/slow-tests-reporter.mjs" --test-reporter-destination="$SLOW" "$@" || code=$?
  if [ -s "$SLOW" ]; then
    echo "slow tests (>= ${FORGE_SLOW_TESTS}s): file<TAB>name<TAB>ms"
    sort -t "$(printf '\t')" -k3,3nr "$SLOW"
    if [ -n "${FORGE_SLOW_TESTS_FILE:-}" ]; then cat "$SLOW" >> "$FORGE_SLOW_TESTS_FILE"; fi
  fi
  exit "$code"
fi

# Not exec: the trap has to run after node.
node --test "$@"
