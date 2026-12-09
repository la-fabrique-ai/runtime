#!/bin/bash
# Structural tests of the launcher (cli/launcher.sh, plan des sous-projets, tâche 3a.2): `forge` and
# `forge-host` are links to it, and it runs the program named by the last link. tests/e2e.test.ts runs
# the real entries.
# Run: bash tests/test-forge-shim.sh
set -e

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LAUNCHER="$ROOT/cli/launcher.sh"
PASS=0
FAIL=0

assert_contains() {
  if grep -qF -- "$1" "$LAUNCHER"; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    echo "FAIL (expected in $LAUNCHER): $1"
  fi
}

assert_eq() {
  if [ "$2" = "$3" ]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    echo "FAIL ($1): expected '$3', got '$2'"
  fi
}

bash -n "$LAUNCHER"
assert_contains 'exec node "$dir/$name.ts" "$@"'
assert_contains 'export FORGE_INVOKED_AS="${BASH_SOURCE[0]}"'
assert_contains 'requires Node 24+'
# forge has runtime dependencies (zod): a checkout without them says what to run.
assert_contains "forge needs its dependencies: run 'pnpm install' in"
# CLAUDE.md's bash strict mode: every command of the launcher is guarded for it.
assert_contains 'set -e'
assert_eq "cli/forge is a link to the launcher" "$(readlink "$ROOT/cli/forge")" "launcher.sh"

# A throwaway checkout: the launcher, a link per program, a program that prints its name.
tmp="$(mktemp -d)"
trap 'rm -r "$tmp"' EXIT
mkdir -p "$tmp/repo/cli" "$tmp/repo/node_modules/zod" "$tmp/bin" "$tmp/usr"
cp "$LAUNCHER" "$tmp/repo/cli/launcher.sh"
for p in forge forge-host; do
  ln -s launcher.sh "$tmp/repo/cli/$p"
  echo "console.log(\"$p\", process.argv.slice(2).join(\" \"));" > "$tmp/repo/cli/$p.ts"
done

# The host's chain: /usr/local/bin/forge → cli/forge-host → launcher.sh runs forge-host.ts.
ln -s "$tmp/repo/cli/forge-host" "$tmp/usr/forge"
assert_eq "the host's forge runs forge-host" "$("$tmp/usr/forge" list)" "forge-host list"
# The workstation's chain, through two links: ~/.local/bin/forge → a link → cli/forge → launcher.sh.
ln -s "$tmp/repo/cli/forge" "$tmp/bin/forge-link"
ln -s forge-link "$tmp/bin/forge"
assert_eq "the workstation's forge runs forge.ts" "$("$tmp/bin/forge" tickets)" "forge tickets"
# Without its dependencies, the launcher says what to run.
rmdir "$tmp/repo/node_modules/zod"
out="$("$tmp/repo/cli/forge" 2>&1 || true)"
assert_eq "a checkout without zod" "$out" "forge needs its dependencies: run 'pnpm install' in $tmp/repo"

echo ""
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
