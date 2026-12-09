#!/bin/bash
# Structural tests of the launcher (shared/launcher.sh, plan des sous-projets, tâche 3a.2): `forge` and
# `forge-host` are links to it, and it runs the program named by the last link. tests/e2e.test.ts runs
# the real entries.
# Run: bash tests/test-forge-shim.sh
set -e

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LAUNCHER="$ROOT/shared/launcher.sh"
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
assert_contains 'exec node "$dir/src/$name.ts" "$@"'
assert_contains 'export FORGE_INVOKED_AS="${BASH_SOURCE[0]}"'
assert_contains 'requires Node 24+'
# forge has runtime dependencies (zod): a checkout without them says what to run.
assert_contains "forge needs its dependencies: run 'pnpm install' in"
# CLAUDE.md's bash strict mode: every command of the launcher is guarded for it.
assert_contains 'set -e'
assert_eq "cli/forge is a link to the launcher" "$(readlink "$ROOT/cli/forge")" "../workstation/forge"

# A throwaway checkout: the launcher, a link per program, a program that prints its name.
tmp="$(mktemp -d)"
trap 'rm -r "$tmp"' EXIT
mkdir -p "$tmp/repo/cli" "$tmp/repo/shared" "$tmp/repo/workstation/src" "$tmp/repo/host/src" "$tmp/bin" "$tmp/usr"
# shared declares zod, as its package.json does. A stand-in package, where pnpm puts it in a checkout
# (pnpm's isolated layout: under shared/node_modules).
echo '{"dependencies": {"zod": "4.6.7"}}' > "$tmp/repo/shared/package.json"
zod_at() {
  mkdir -p "$1/node_modules/zod"
  echo '{"name": "zod", "main": "index.js"}' > "$1/node_modules/zod/package.json"
  echo 'module.exports = {};' > "$1/node_modules/zod/index.js"
}
zod_at "$tmp/repo/shared"
# workstation declares @clack/prompts (forge's questions): a stand-in under workstation/node_modules.
echo '{"dependencies": {"@clack/prompts": "1.9.0"}}' > "$tmp/repo/workstation/package.json"
clack_at() {
  mkdir -p "$1/node_modules/@clack/prompts"
  echo '{"name": "@clack/prompts", "main": "index.js"}' > "$1/node_modules/@clack/prompts/package.json"
  echo 'module.exports = {};' > "$1/node_modules/@clack/prompts/index.js"
}
clack_at "$tmp/repo/workstation"
cp "$LAUNCHER" "$tmp/repo/shared/launcher.sh"
for pp in workstation/forge host/forge-host; do
  p="${pp#*/}"
  ln -s ../shared/launcher.sh "$tmp/repo/$pp"
  echo "console.log(\"$p\", process.argv.slice(2).join(\" \"));" > "$tmp/repo/${pp%/*}/src/$p.ts"
done
ln -s ../workstation/forge "$tmp/repo/cli/forge"

# The host's chain: /usr/local/bin/forge → host/forge-host → launcher.sh runs forge-host.ts.
ln -s "$tmp/repo/host/forge-host" "$tmp/usr/forge"
assert_eq "the host's forge runs forge-host" "$("$tmp/usr/forge" list)" "forge-host list"
# The workstation's chain, through two links: ~/.local/bin/forge → a link → cli/forge → launcher.sh.
ln -s "$tmp/repo/cli/forge" "$tmp/bin/forge-link"
ln -s forge-link "$tmp/bin/forge"
assert_eq "the workstation's forge runs forge.ts" "$("$tmp/bin/forge" tickets)" "forge tickets"
# A release: pnpm install --prod --config.node-linker=hoisted puts zod under the root's node_modules.
rm -r "$tmp/repo/shared/node_modules"
zod_at "$tmp/repo"
assert_eq "a release, zod at the root" "$("$tmp/usr/forge" list)" "forge-host list"
# forge also needs the workstation's dependencies; forge-host does not (a host has no workstation/).
rm -r "$tmp/repo/workstation/node_modules"
out="$("$tmp/repo/cli/forge" 2>&1 || true)"
assert_eq "a checkout without clack" "$out" "forge needs its dependencies: run 'pnpm install' in $tmp/repo"
assert_eq "forge-host without clack" "$("$tmp/usr/forge" list)" "forge-host list"
clack_at "$tmp/repo/workstation"
# Without its dependencies, the launcher says what to run.
rm -r "$tmp/repo/node_modules"
out="$("$tmp/repo/cli/forge" 2>&1 || true)"
assert_eq "a checkout without zod" "$out" "forge needs its dependencies: run 'pnpm install' in $tmp/repo"
# The relay's chain, as its release lays it out (no node_modules): /usr/local/bin/forge-relay →
# contributor/forge-relay → launcher.sh runs contributor/src/forge-relay.ts. contributor declares no
# dependency: nothing to check.
mkdir -p "$tmp/repo/contributor/src"
ln -s ../shared/launcher.sh "$tmp/repo/contributor/forge-relay"
echo 'console.log("forge-relay", process.argv.slice(2).join(" "));' > "$tmp/repo/contributor/src/forge-relay.ts"
ln -s "$tmp/repo/contributor/forge-relay" "$tmp/usr/forge-relay"
assert_eq "the relay runs without zod" "$("$tmp/usr/forge-relay" serve)" "forge-relay serve"
assert_eq "contributor/forge-relay is a link to the launcher" "$(readlink "$ROOT/contributor/forge-relay")" "../shared/launcher.sh"

echo ""
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
