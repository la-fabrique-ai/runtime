#!/bin/bash
# tests/lib/run-node-tests.sh: FORGE_SLOW_TESTS=<seconds> lists, after the run, the tests of
# that duration or more, one line each: file, name, duration in ms (tab-separated). Without
# the variable the run is what it always was: no list, and node's own exit code.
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
# One test that waits 1.1 s, one that does not, in a suite (a suite is not listed).
cat > "$TMP/t/some.test.ts" <<'TS'
import { describe, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

describe("a suite", () => {
  test("the slow one", async () => { await wait(1100); });
  test("the quick one", () => {});
});
TS
cat > "$TMP/t/broken.test.ts" <<'TS'
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";

test("a slow failure", async () => { await wait(1100); throw new Error("fails on purpose"); });
TS

# The caller's own request (`FORGE_SLOW_TESTS=1 pnpm test`) must not reach the runs that are not asking.
run() { (cd "$TMP/t" && env -u FORGE_SLOW_TESTS -u FORGE_SLOW_TESTS_FILE "$@" </dev/null 2>/dev/null); }

# Asked for: the slow test is listed with its file and its duration, the quick one and the suite are not.
code=0
asked="$(run env FORGE_SLOW_TESTS=1 FORGE_SLOW_TESTS_FILE="$TMP/list.tsv" bash "$WRAPPER" some.test.ts)" || code=$?
check "a passing run asked for its slow tests exits 0" [ "$code" -eq 0 ]
line="$(printf '%s\n' "$asked" | grep -F "the slow one	" || true)"
check "the slow test is listed once" [ "$(printf '%s\n' "$asked" | grep -c "the slow one	")" -eq 1 ]
# The file is shown from the repository root: here, a folder outside it.
is_listed_line() {
  local f n ms
  IFS=$'\t' read -r f n ms <<< "$1"
  [[ "$f" == *some.test.ts && "$n" == "the slow one" && "$ms" =~ ^[0-9]+$ && "$ms" -ge 1000 ]]
}
check "the line is file, name, duration in ms, tab-separated" is_listed_line "$line"
check "the quick test and the suite are not listed" bash -c '! printf "%s\n" "$1" | grep -q -e "the quick one	" -e "a suite	"' _ "$asked"
check "the list is also appended to FORGE_SLOW_TESTS_FILE" bash -c 'grep -q "the slow one" "$1"' _ "$TMP/list.tsv"
check "the usual report is still printed" bash -c 'printf "%s\n" "$1" | grep -q "the quick one"' _ "$asked"

# A threshold above every test lists nothing.
none="$(run env FORGE_SLOW_TESTS=30 bash "$WRAPPER" some.test.ts)"
check "nothing at or above the threshold: no list" bash -c '! printf "%s\n" "$1" | grep -q "slow tests"' _ "$none"

# The failure keeps its exit code, and the failing test is listed.
code=0
failed="$(run env FORGE_SLOW_TESTS=1 bash "$WRAPPER" broken.test.ts)" || code=$?
check "a failing run asked for its slow tests still fails" [ "$code" -ne 0 ]
check "the slow failing test is listed" bash -c 'printf "%s\n" "$1" | grep -q "a slow failure	"' _ "$failed"

# Not asked for: no list, node's own exit code.
code=0
plain="$(run bash "$WRAPPER" some.test.ts)" || code=$?
check "a run not asked for its slow tests exits 0" [ "$code" -eq 0 ]
check "and prints no list" bash -c '! printf "%s\n" "$1" | grep -q "slow tests"' _ "$plain"
code=0
run bash "$WRAPPER" broken.test.ts >/dev/null || code=$?
check "a failing run not asked for its slow tests fails as node does" [ "$code" -eq 1 ]

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
