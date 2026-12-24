#!/bin/bash
# Runs the test families given (unit, contract, bash) over every project of the
# workspace and the root, and goes to the end whatever fails: a red project never
# hides the ones after it. Each step is one project's script, or one root file.
# The last lines name the steps that failed; the exit code is non-zero if any did.
# Usage: bash tests/lib/run-family.sh unit [contract] [bash]
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

FAILED=()

# FORGE_SLOW_TESTS=<seconds> asks every node --test of the run (tests/lib/run-node-tests.sh)
# for its slow tests; this script gathers them in one list at the end. Unset, nothing changes.
if [ -n "${FORGE_SLOW_TESTS:-}" ]; then
  if [ -z "${FORGE_SLOW_TESTS_FILE:-}" ]; then
    FORGE_SLOW_TESTS_FILE="$(mktemp)"
    trap 'rm -f "$FORGE_SLOW_TESTS_FILE"' EXIT
    export FORGE_SLOW_TESTS_FILE
  fi
fi

# step <label> <command...>: runs the command, records the label if it fails.
step() {
  local label="$1"
  shift
  echo "==> $label"
  if ! "$@" </dev/null; then
    FAILED+=("$label")
  fi
}

# The projects are the ones pnpm-workspace.yaml lists (lines "  - <dir>").
mapfile -t PROJECTS < <(sed -n 's/^  - //p' pnpm-workspace.yaml)

for family in "$@"; do
  case "$family" in
    unit | contract | bash) ;;
    *) echo "unknown test family: $family" >&2; exit 2 ;;
  esac

  for project in "${PROJECTS[@]}"; do
    # A project without this script has nothing to run in this family.
    if grep -q "\"test:$family\"" "$project/package.json"; then
      step "$family: $project" pnpm --dir "$project" run "test:$family"
    fi
  done

  case "$family" in
    unit)
      step "unit: tests/*.test.ts" bash tests/lib/run-node-tests.sh tests/*.test.ts ;;
    contract)
      step "contract: tests/contract/*.test.ts" bash tests/lib/run-node-tests.sh tests/contract/*.test.ts ;;
    bash)
      for t in tests/test-*.sh containers/common/tests/test-*.sh; do
        step "bash: $t" bash "$t"
      done ;;
  esac
done

if [ -n "${FORGE_SLOW_TESTS:-}" ] && [ -s "$FORGE_SLOW_TESTS_FILE" ]; then
  echo
  echo "SLOW TESTS (>= ${FORGE_SLOW_TESTS}s), slowest first: file<TAB>name<TAB>ms"
  sort -t "$(printf '\t')" -k3,3nr "$FORGE_SLOW_TESTS_FILE"
fi

if [ "${#FAILED[@]}" -gt 0 ]; then
  echo
  echo "FAILED (${#FAILED[@]}):"
  printf '  - %s\n' "${FAILED[@]}"
  exit 1
fi
echo
echo "all test steps passed"
