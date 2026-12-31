#!/bin/bash
# tests/lib/run-bash-tests.sh: a bash test script writes nowhere on the machine's real
# folders (T-265, same cut as run-node-tests.sh, one shared file). The variables point to
# witness folders; a script that writes by its XDG variable or by HOME must leave them
# empty, and a script that writes under the real agent-forge folder fails the run.
set -e

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUNNER="$ROOT/tests/lib/run-bash-tests.sh"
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
mkdir -p "$W"/{config,data,state,cache,runtime,home}

# What a script of the family does when it trusts its XDG variable or HOME.
cat > "$TMP/writer.sh" <<'SH'
#!/bin/bash
for d in "${XDG_CONFIG_HOME:-$HOME/.config}" "${XDG_DATA_HOME:-$HOME/.local/share}" "$HOME"; do
  mkdir -p "$d/agent-forge" && : > "$d/agent-forge/x"
done
SH
cat > "$TMP/failing.sh" <<'SH'
#!/bin/bash
exit 3
SH
cat > "$TMP/ok.sh" <<'SH'
#!/bin/bash
exit 0
SH

run() {
  env HOME="$W/home" XDG_CONFIG_HOME="$W/config" XDG_DATA_HOME="$W/data" \
    XDG_STATE_HOME="$W/state" XDG_CACHE_HOME="$W/cache" XDG_RUNTIME_DIR="$W/runtime" \
    bash "$RUNNER" "$@" >/dev/null 2>&1
}

code=0
run "$TMP/writer.sh" || code=$?
check "the script ran and passed" [ "$code" -eq 0 ]
check "no witness folder received a file" [ -z "$(find "$W" -type f)" ]

code=0
run "$TMP/failing.sh" "$TMP/ok.sh" || code=$?
check "a failing script fails the run, the next one still runs" [ "$code" -ne 0 ]

# The guard: a script that reaches the real folder by a path fails the run.
cat > "$TMP/leak.sh" <<SH
#!/bin/bash
mkdir -p "$W/config/agent-forge" && : > "$W/config/agent-forge/y"
SH
code=0
run "$TMP/leak.sh" || code=$?
check "a script that writes in a real folder fails the run" [ "$code" -ne 0 ]

echo "run-bash-tests: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
