#!/bin/bash
# tests/lib/run-node-tests.sh: no test writes in the machine's real folders. A test that
# sets FORGE_HOME to its own folder used to write in XDG_CONFIG_HOME instead, because
# both programs read the XDG variable first (T-265): the CI defines it. Here the
# variables point to witness folders, and the paths of the workstation and of the host
# (two copies of the formula) must leave them empty.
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

W="$TMP/witness"
mkdir -p "$W"/{config,data,state,cache,runtime,home,mirrors,workspaces}

mkdir -p "$TMP/t"
cat > "$TMP/t/writers.test.ts" <<TS
import { test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as workstation from "$ROOT/workstation/src/services/install/paths.ts";
import * as host from "$ROOT/host/src/services/config/paths.ts";

// What a test of the workstation does: its own FORGE_HOME, then a write by the formula.
for (const [name, paths] of [["workstation", workstation], ["host", host]] as const) {
  test(name + " config written under the test's own FORGE_HOME", () => {
    const home = mkdtempSync(join(tmpdir(), "forge-home-"));
    process.env.FORGE_HOME = home;
    const file = paths.configPath();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "{}");
    if (!file.startsWith(home)) throw new Error("config path outside FORGE_HOME: " + file);
  });
}
TS

run() {
  (cd "$TMP/t" && env HOME="$W/home" XDG_CONFIG_HOME="$W/config" XDG_DATA_HOME="$W/data" \
    XDG_STATE_HOME="$W/state" XDG_CACHE_HOME="$W/cache" XDG_RUNTIME_DIR="$W/runtime" \
    FORGE_MIRRORS="$W/mirrors" FORGE_WORKSPACES="$W/workspaces" "$@" >/dev/null 2>&1)
}

code=0
run bash "$WRAPPER" writers.test.ts || code=$?
check "the tests ran and passed" [ "$code" -eq 0 ]
check "no witness folder received a file" [ -z "$(find "$W" -type f)" ]

# The guard: a test that writes under the real folder anyway fails the suite. The real
# folder is the one XDG_CONFIG_HOME named before the cut; the test reaches it by a path.
cat > "$TMP/t/leak.test.ts" <<'TS'
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
test("writes in the real folder", () => {
  mkdirSync(process.env.REAL_DIR as string, { recursive: true });
  writeFileSync(process.env.REAL_DIR + "/x", "");
});
TS
code=0
out="$(cd "$TMP/t" && REAL_DIR="$W/config/agent-forge" XDG_CONFIG_HOME="$W/config" bash "$WRAPPER" leak.test.ts 2>&1)" || code=$?
check "a test that writes in a real folder fails the suite" [ "$code" -ne 0 ]
# The guard module refuses the write in the test itself: the failure carries its name.
check "the failure names the test and the folder" \
  bash -c 'printf "%s" "$1" | grep -F "writes in the real folder" | grep -q . && printf "%s" "$1" | grep -F "real folder of the machine" | grep -q .' _ "$out"
check "nothing was written in the real folder" [ -z "$(find "$W/config" -type f)" ]

echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
