#!/bin/bash
# tests/lib/run-node-tests.sh: the duration budget. A test that takes FORGE_TEST_BUDGET
# seconds or more fails the run, with its name and its duration, unless a line of the
# exceptions file (file, name with "*" for any text, reason) names it. A run in which
# nothing goes over keeps node's own output and exit code.
set -e

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WRAPPER="$ROOT/tests/lib/run-node-tests.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
PASS=0
FAIL=0

check() {
  local what="$1"
  shift
  if "$@"; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); echo "FAIL: $what"; fi
}

mkdir -p "$TMP/t"
# A test that lasts 1.2 s (over a 1 s budget), one that does not, one slow failure.
cat > "$TMP/t/some.test.ts" <<'TS'
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

test("the slow one, 40 seeds", async () => { await wait(1200); });
test("the quick one", () => {});
TS

# The caller's own settings must not reach the run.
run() {
  (cd "$TMP/t" && env -u FORGE_SLOW_TESTS -u FORGE_SLOW_TESTS_FILE -u FORGE_TEST_BUDGET \
    -u FORGE_TEST_BUDGET_EXCEPTIONS "$@" </dev/null 2>"$TMP/err")
}
printf '' > "$TMP/none.tsv"
# Files are named from the repository root; the test's folder is outside it, hence this path.
SOME="$(realpath --relative-to="$ROOT" "$TMP/t/some.test.ts")"

# Over the budget: the run fails, the slow test is named with its duration, the quick one is not.
code=0
run env FORGE_TEST_BUDGET=1 FORGE_TEST_BUDGET_EXCEPTIONS="$TMP/none.tsv" bash "$WRAPPER" some.test.ts >/dev/null || code=$?
check "a test over the budget fails the run although node passes" [ "$code" -eq 1 ]
check "the failure names the test and its duration in seconds" grep -Eq 'the slow one, 40 seeds: 1\.[0-9] s' "$TMP/err"
check "the quick test is not named" bash -c '! grep -q "the quick one" "$1"' _ "$TMP/err"

# An exception (file, name with a star, reason) lets it pass, and the output is node's.
printf '# a comment\n%s\tthe slow one, * seeds\tthe wait is the thing under test\n' "$SOME" > "$TMP/ok.tsv"
code=0
out="$(run env FORGE_TEST_BUDGET=1 FORGE_TEST_BUDGET_EXCEPTIONS="$TMP/ok.tsv" bash "$WRAPPER" some.test.ts)" || code=$?
check "an exception lets the test pass" [ "$code" -eq 0 ]
check "and the run is silent on stderr" [ ! -s "$TMP/err" ]
check "and the usual report is on stdout" bash -c 'printf "%s\n" "$1" | grep -q "the quick one"' _ "$out"

# An exception for another file, or another name, does not cover it.
printf 'other.test.ts\tthe slow one, * seeds\tr\n' > "$TMP/file.tsv"
code=0
run env FORGE_TEST_BUDGET=1 FORGE_TEST_BUDGET_EXCEPTIONS="$TMP/file.tsv" bash "$WRAPPER" some.test.ts >/dev/null || code=$?
check "an exception of another file does not cover the test" [ "$code" -eq 1 ]
printf '%s\tthe slow one\tr\n' "$SOME" > "$TMP/name.tsv"
code=0
run env FORGE_TEST_BUDGET=1 FORGE_TEST_BUDGET_EXCEPTIONS="$TMP/name.tsv" bash "$WRAPPER" some.test.ts >/dev/null || code=$?
check "an exception of another name does not cover the test" [ "$code" -eq 1 ]

# An exception without its reason is refused, and the run fails.
printf '%s\tthe slow one, * seeds\n' "$SOME" > "$TMP/noreason.tsv"
code=0
run env FORGE_TEST_BUDGET=1 FORGE_TEST_BUDGET_EXCEPTIONS="$TMP/noreason.tsv" bash "$WRAPPER" some.test.ts >/dev/null || code=$?
check "an exception without a reason fails the run" [ "$code" -ne 0 ]

# Under the budget: node's exit code, and nothing on stderr.
code=0
run env FORGE_TEST_BUDGET=30 bash "$WRAPPER" some.test.ts >/dev/null || code=$?
check "under the budget the run passes" [ "$code" -eq 0 ]
check "and prints nothing on stderr" [ ! -s "$TMP/err" ]

# A failing test fails as node does, with or without the budget in play.
cat > "$TMP/t/broken.test.ts" <<'TS'
import { test } from "node:test";
test("fails", () => { throw new Error("on purpose"); });
TS
code=0
run env FORGE_TEST_BUDGET=30 bash "$WRAPPER" broken.test.ts >/dev/null || code=$?
check "a failing test still fails the run as node does" [ "$code" -eq 1 ]

# The repository's own exceptions file is well formed: three fields on every line.
code=0
node "$ROOT/tests/lib/budget-check.mjs" /dev/null 1 "$ROOT/tests/lib/test-budget-exceptions.tsv" || code=$?
check "the repository's exceptions file is well formed" [ "$code" -eq 0 ]

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
