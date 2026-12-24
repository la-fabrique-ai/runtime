#!/bin/bash
# tests/lib/run-family.sh --project: a CI job runs one project (or the root) alone.
# Each project's tests must still run in exactly one job: a project named runs only
# itself, "root" runs only the root's steps, no --project runs everything, and an
# unknown project is refused rather than running nothing.
set -e

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
PASS=0
FAIL=0

check() {
  local what="$1"
  shift
  if "$@"; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); echo "FAIL: $what"; fi
}

# A tiny workspace: two projects with a unit script, a root with no test files.
mkdir -p "$TMP/tests/lib" "$TMP/alpha" "$TMP/beta" "$TMP/bin"
cp "$ROOT/tests/lib/run-family.sh" "$TMP/tests/lib/"
printf 'packages:\n  - alpha\n  - beta\n' > "$TMP/pnpm-workspace.yaml"
for p in alpha beta; do echo '{"scripts":{"test:unit":"x"}}' > "$TMP/$p/package.json"; done
# The root's steps: a fake runner that only says it ran.
printf '#!/bin/bash\necho "root-runner $*"\n' > "$TMP/tests/lib/run-node-tests.sh"
# A fake pnpm that says which project it ran.
printf '#!/bin/bash\necho "pnpm-ran $2"\n' > "$TMP/bin/pnpm"
chmod +x "$TMP/bin/pnpm"
export PATH="$TMP/bin:$PATH"

run() { (cd "$TMP" && bash tests/lib/run-family.sh "$@" 2>&1); }

out="$(run --project alpha unit)"
check "a named project runs alone" bash -c '[[ "$1" == *"pnpm-ran alpha"* && "$1" != *beta* && "$1" != *root-runner* ]]' _ "$out"

out="$(run --project root unit)"
check "root runs only the root's steps" bash -c '[[ "$1" == *root-runner* && "$1" != *pnpm-ran* ]]' _ "$out"

out="$(run unit)"
check "no --project runs everything" bash -c '[[ "$1" == *"pnpm-ran alpha"* && "$1" == *"pnpm-ran beta"* && "$1" == *root-runner* ]]' _ "$out"

check "an unknown project is refused" bash -c '! (cd "$1" && bash tests/lib/run-family.sh --project nope unit) >/dev/null 2>&1' _ "$TMP"

echo "run-family: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
