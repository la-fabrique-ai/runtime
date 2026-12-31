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

# The user's own folders (HOME, XDG_*, FORGE_*) are cut off too: see isolate-env.sh.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=isolate-env.sh
. "$HERE/isolate-env.sh"

# Every run is timed per test, by a reporter that writes to a file of its own (the usual
# reporter stays on stdout, so the screen is what node prints by itself):
#  - the duration budget: a test at or over FORGE_TEST_BUDGET seconds (default below)
#    that tests/lib/test-budget-exceptions.tsv does not name fails the run, with its
#    name and duration, even if node passed. The check runs after the whole run rather
#    than node's own --test-timeout, which cuts one test without a duration and hides
#    the others that are over.
#  - the slowest tests, on request: FORGE_SLOW_TESTS=<seconds> lists, after the run, the
#    tests that took that long or more (file, name, duration), on stdout, and appends the
#    same lines to the file FORGE_SLOW_TESTS_FILE when it is set.
BUDGET="${FORGE_TEST_BUDGET:-90}"
EXCEPTIONS="${FORGE_TEST_BUDGET_EXCEPTIONS:-$HERE/test-budget-exceptions.tsv}"
TIMES="$RUN_TMP/test-times.tsv"
export FORGE_SLOW_TESTS_ROOT="$(cd "$HERE/../.." && pwd)"
export FORGE_TEST_BUDGET_MS="$(awk -v s="$BUDGET" 'BEGIN { printf "%d", s * 1000 }')"
if [ -n "${FORGE_SLOW_TESTS:-}" ]; then
  export FORGE_SLOW_TESTS_MS="$(awk -v s="$FORGE_SLOW_TESTS" 'BEGIN { printf "%d", s * 1000 }')"
fi
# Not exec: the trap has to run after node.
code=0
: > "$TIMES"
node --test --import="$HERE/real-dirs-guard.mjs" --test-reporter=spec --test-reporter-destination=stdout \
  --test-reporter="$HERE/slow-tests-reporter.mjs" --test-reporter-destination="$TIMES" "$@" || code=$?

if [ -n "${FORGE_SLOW_TESTS:-}" ]; then
  SLOW="$RUN_TMP/slow-tests.tsv"
  awk -F '\t' -v min="$FORGE_SLOW_TESTS_MS" '$3 >= min' "$TIMES" > "$SLOW"
  if [ -s "$SLOW" ]; then
    echo "slow tests (>= ${FORGE_SLOW_TESTS}s): file<TAB>name<TAB>ms"
    sort -t "$(printf '\t')" -k3,3nr "$SLOW"
    if [ -n "${FORGE_SLOW_TESTS_FILE:-}" ]; then cat "$SLOW" >> "$FORGE_SLOW_TESTS_FILE"; fi
  fi
fi

# The guard: a test that wrote under the real folders anyway fails the suite.
leaks="$(isolate_env_leaks | head -n 10)"
if [ -n "$leaks" ]; then
  echo "FAIL: a test wrote under the machine's real folders (first files):" >&2
  echo "$leaks" >&2
  if [ "$code" -eq 0 ]; then code=1; fi
fi

budget_code=0
node "$HERE/budget-check.mjs" "$TIMES" "$FORGE_TEST_BUDGET_MS" "$EXCEPTIONS" || budget_code=$?
if [ "$code" -eq 0 ]; then code=$budget_code; fi
exit "$code"
