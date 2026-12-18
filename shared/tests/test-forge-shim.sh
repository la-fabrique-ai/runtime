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

# A fragment of a program's output: the shortest that tells this refusal from the launcher's others.
assert_in() {
  case "$2" in
    *"$3"*) PASS=$((PASS + 1)) ;;
    *) FAIL=$((FAIL + 1)); echo "FAIL ($1): expected '$3' in '$2'" ;;
  esac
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
assert_contains 'export FORGE_INVOKED_AS="${BASH_SOURCE[0]}"'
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
assert_in "a checkout without clack" "$out" "pnpm install"
assert_eq "forge-host without clack" "$("$tmp/usr/forge" list)" "forge-host list"
clack_at "$tmp/repo/workstation"
# Without its dependencies, the launcher says what to run.
rm -r "$tmp/repo/node_modules"
out="$("$tmp/repo/cli/forge" 2>&1 || true)"
assert_in "a checkout without zod" "$out" "pnpm install"
# The relay's chain, as its release lays it out (no node_modules): /usr/local/bin/forge-relay →
# contributor/forge-relay → launcher.sh runs contributor/src/forge-relay.ts. contributor declares no
# dependency: nothing to check.
mkdir -p "$tmp/repo/contributor/src"
ln -s ../shared/launcher.sh "$tmp/repo/contributor/forge-relay"
echo 'console.log("forge-relay", process.argv.slice(2).join(" "));' > "$tmp/repo/contributor/src/forge-relay.ts"
ln -s "$tmp/repo/contributor/forge-relay" "$tmp/usr/forge-relay"
assert_eq "the relay runs without zod" "$("$tmp/usr/forge-relay" serve)" "forge-relay serve"
assert_eq "contributor/forge-relay is a link to the launcher" "$(readlink "$ROOT/contributor/forge-relay")" "../shared/launcher.sh"

# A checkout carries its own Node at its root (node/bin/node, posed by forge init): the launcher
# runs it before the PATH's node.
zod_at "$tmp/repo"
real_node="$(command -v node)"
mkdir -p "$tmp/repo/node/bin"
printf '#!/bin/sh\nexec "%s" "$@"\n' "$real_node" > "$tmp/repo/node/bin/node"
chmod +x "$tmp/repo/node/bin/node"
# A PATH whose node refuses to run: only the embedded one can serve.
mkdir -p "$tmp/fakebin"
printf '#!/bin/sh\necho "PATH node used" >&2\nexit 1\n' > "$tmp/fakebin/node"
chmod +x "$tmp/fakebin/node"
assert_eq "the embedded node wins over the PATH's" "$(env PATH="$tmp/fakebin:$PATH" "$tmp/usr/forge" list)" "forge-host list"
# An embedded node that exists but does not run: refusal, no fallback to the PATH's node (which works here).
mkdir -p "$tmp/realbin"
ln -s "$real_node" "$tmp/realbin/node"
printf '#!/bin/sh\nexit 1\n' > "$tmp/repo/node/bin/node"
chmod +x "$tmp/repo/node/bin/node"
out="$(env PATH="$tmp/realbin:$PATH" "$tmp/usr/forge" list 2>&1)" && code=0 || code=$?
assert_eq "an embedded node that does not run is refused, exit 1" "$code" "1"
assert_in "the refusal names the embedded node" "$out" "does not run"
assert_in "the refusal says to remove node/" "$out" "remove the node/ folder"
# An embedded node that exists but is not executable: refusal too, no silent fallback to the PATH's node.
printf '#!/bin/sh\nexit 1\n' > "$tmp/repo/node/bin/node"
chmod -x "$tmp/repo/node/bin/node"
out="$(env PATH="$tmp/realbin:$PATH" "$tmp/usr/forge" list 2>&1)" && code=0 || code=$?
assert_eq "an embedded node that is not executable is refused, exit 1" "$code" "1"
assert_in "the refusal names the embedded node" "$out" "not executable"
chmod +x "$tmp/repo/node/bin/node"
# Without the embedded node and with no node on the PATH, the launcher says so.
rm -r "$tmp/repo/node"
mkdir -p "$tmp/minbin"
for t in readlink basename dirname; do ln -s "$(command -v "$t")" "$tmp/minbin/$t"; done
out="$(env PATH="$tmp/minbin" "$tmp/usr/forge" list 2>&1 || true)"
assert_in "no node anywhere" "$out" "node not found"

# The compile cache of forge-host (rule 1: a directory it must not trust). The program prints the cache it got.
zod_at "$tmp/repo"
echo 'console.log(process.env.NODE_COMPILE_CACHE ?? "none");' > "$tmp/repo/host/src/forge-host.ts"
cache_home="$tmp/cachehome"
mkdir -p "$cache_home"
chmod 755 "$cache_home" "$tmp"
run_host() { env -u NODE_COMPILE_CACHE HOME="$tmp/nohome" XDG_CACHE_HOME="$cache_home" "$tmp/usr/forge" list; }
assert_eq "forge-host gets a private compile cache" "$(run_host)" "$cache_home/agent-forge/node-compile"
assert_eq "the cache is not readable by others" "$(stat -c %a "$cache_home/agent-forge/node-compile" 2>/dev/null || stat -f %Lp "$cache_home/agent-forge/node-compile")" "700"
chmod 777 "$cache_home/agent-forge/node-compile"
assert_eq "a cache others can write is not used" "$(run_host)" "none"
chmod 700 "$cache_home/agent-forge/node-compile"
chmod 500 "$cache_home/agent-forge/node-compile"
[ "$(id -u)" = "0" ] || assert_eq "a cache that cannot be written is not used" "$(run_host)" "none"
chmod 700 "$cache_home/agent-forge/node-compile"
# macOS: stat has no -c, and its %Lp drops the sticky bit. A stand-in with that behaviour: the cache under /tmp
# (a parent root owns, sticky) must give the same result as on Linux.
mkdir -p "$tmp/bsdbin"
cat > "$tmp/bsdbin/stat" <<'STUB'
#!/bin/bash
[ "$1" = "-f" ] || exit 1
/usr/bin/stat -c '%u %a' -- "$4" | awk '{ print $1, substr($2, length($2) - 2) }'
STUB
chmod +x "$tmp/bsdbin/stat"
# the stand-in needs a GNU stat behind it; on macOS the real BSD stat already is the case
if stat -c %a / >/dev/null 2>&1; then
  assert_eq "a cache under a sticky parent root owns is used with a BSD stat" "$(PATH="$tmp/bsdbin:$PATH" run_host)" "$cache_home/agent-forge/node-compile"
  chmod 777 "$cache_home/agent-forge/node-compile"
  assert_eq "a cache others can write is not used with a BSD stat" "$(PATH="$tmp/bsdbin:$PATH" run_host)" "none"
  chmod 700 "$cache_home/agent-forge/node-compile"
fi
printf x > "$tmp/notadir"
assert_eq "a cache that cannot be made is not used, the program runs" "$(env -u NODE_COMPILE_CACHE XDG_CACHE_HOME="$tmp/notadir" "$tmp/usr/forge" list)" "none"
# Fail closed: a parent others can write, an environment value, a relative base, a symlinked cache.
chmod 777 "$cache_home"
assert_eq "a cache under a parent others can write is not used" "$(run_host)" "none"
chmod 755 "$cache_home"
assert_eq "a cache from the environment is not taken as is" "$(NODE_COMPILE_CACHE=/tmp/elsewhere HOME="$tmp/nohome" XDG_CACHE_HOME="$tmp/notadir" "$tmp/usr/forge" list)" "none"
# the dependency check runs node before the cache is chosen: it must not see the environment's cache either
evil="$tmp/evilcache"
(NODE_COMPILE_CACHE="$evil" HOME="$tmp/nohome" XDG_CACHE_HOME="$tmp/notadir" "$tmp/usr/forge" list >/dev/null)
assert_eq "an environment cache is not created by the dependency check" "$([ -e "$evil" ] && echo created || echo absent)" "absent"
assert_eq "a relative cache base is not used" "$(cd "$tmp" && env -u NODE_COMPILE_CACHE XDG_CACHE_HOME=cachehome "$tmp/usr/forge" list)" "none"
mkdir -p "$tmp/elsewhere"
mv "$cache_home/agent-forge/node-compile" "$tmp/oldcache"
ln -s "$tmp/elsewhere" "$cache_home/agent-forge/node-compile"
assert_eq "a symlinked cache is not used" "$(run_host)" "none"
rm "$cache_home/agent-forge/node-compile"
assert_eq "forge does not get one" "$(echo 'console.log(process.env.NODE_COMPILE_CACHE ?? "none");' > "$tmp/repo/workstation/src/forge.ts"; env -u NODE_COMPILE_CACHE XDG_CACHE_HOME="$cache_home" "$tmp/bin/forge" tickets)" "none"

echo ""
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
