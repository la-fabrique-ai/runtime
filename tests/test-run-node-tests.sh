#!/bin/bash
# tests/lib/run-node-tests.sh: git in a test never reads the machine's own
# configuration. A hostile HOME (signing required, a signer that fails) must not
# break a test that commits, under the wrapper; it does under plain node --test.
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

# A home whose git config requires signing with a signer that always fails.
mkdir -p "$TMP/home"
# It names a user, so that only the signing can make a commit fail.
cat > "$TMP/home/.gitconfig" <<'CFG'
[user]
	name = x
	email = x@example.com
[commit]
	gpgsign = true
[gpg]
	program = /usr/bin/false
CFG

# A one-test file that commits in a throwaway repository.
mkdir -p "$TMP/t"
cat > "$TMP/t/commit.test.ts" <<'TS'
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a commit in a throwaway repository", () => {
  const dir = mkdtempSync(join(tmpdir(), "run-node-tests-"));
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "commit", "-q", "--allow-empty", "-m", "x"]);
});
TS

# The caller's git variables are cleared so only the hostile HOME decides.
run() {
  (cd "$TMP/t" && env -u GIT_CONFIG_GLOBAL -u GIT_CONFIG_NOSYSTEM \
    -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL \
    HOME="$TMP/home" XDG_CONFIG_HOME="$TMP/none" "$@" >/dev/null 2>&1)
}

code=0
run bash "$WRAPPER" commit.test.ts || code=$?
check "the wrapper shields the test from the machine's git config" [ "$code" -eq 0 ]

code=0
run node --test commit.test.ts || code=$?
check "the same test fails under plain node --test (the config is hostile)" [ "$code" -ne 0 ]

# What a suite creates in its temp folder is gone afterwards, even when a test
# fails: the leftover folders of the tests filled the executors' /tmp.
mkdir -p "$TMP/leak" "$TMP/leak-parent"
cat > "$TMP/leak/leak.test.ts" <<'TS'
import { test } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("leaves a folder and fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-leak-"));
  writeFileSync(join(dir, "seen"), "");
  writeFileSync(process.env.LEAK_LOG as string, dir);
  throw new Error("fails on purpose");
});
TS
code=0
(cd "$TMP/leak" && LEAK_LOG="$TMP/leak.log" TMPDIR="$TMP/leak-parent" bash "$WRAPPER" leak.test.ts >/dev/null 2>&1) || code=$?
check "the test did run and fail" [ "$code" -ne 0 ]
check "its folder was made under the run's own temp folder" \
  bash -c '[ -s "$1" ] && case "$(cat "$1")" in "$2"/*) true;; *) false;; esac' _ "$TMP/leak.log" "$TMP/leak-parent"
check "no folder is left after a failing suite" [ -z "$(ls -A "$TMP/leak-parent")" ]

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
