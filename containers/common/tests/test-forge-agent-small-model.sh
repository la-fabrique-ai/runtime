#!/bin/bash
# Le petit modèle des sous-agents du kit (T-121) : forge-agent l'écrit après la ligne
# `# forge:small-model` des fichiers de sous-agents de l'outil, au départ de la session
# (haiku sous claude sans réglage, rien sous opencode et codex), et refuse un nom hors forme.
set -e
cd "$(dirname "$0")/.."
LAUNCHER="$PWD/forge-agent"
TMP=$(mktemp -d)
trap 'rm -r "$TMP"' EXIT
export FORGE_HOME_DIR="$TMP/home"
mkdir -p "$TMP/bin" "$TMP/codex" "$FORGE_HOME_DIR/.claude/agents" "$FORGE_HOME_DIR/.config/opencode/agents" "$FORGE_HOME_DIR/.codex/agents"
for t in claude codex opencode; do printf '#!/bin/bash\nexit 0\n' > "$TMP/bin/$t"; chmod +x "$TMP/bin/$t"; done
printf 'tok\n' > "$TMP/token"
printf '{}' > "$TMP/codex/auth.json"
FAIL=0
fail() { echo "FAIL: $1"; FAIL=1; }
run() { PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" CODEX_HOME="$TMP/codex" XDG_DATA_HOME="$TMP/data" bash "$LAUNCHER" --forge-task agent-x-a "$@" > /dev/null 2>&1; }
reset() {
  printf -- '---\nname: scout\n# forge:small-model\nmodel: haiku\n---\nBody.\n' > "$FORGE_HOME_DIR/.claude/agents/scout.md"
  printf -- '---\ndescription: "d"\nmode: subagent\n# forge:small-model\n---\nBody.\n' > "$FORGE_HOME_DIR/.config/opencode/agents/scout.md"
  printf 'name = "scout"\n# forge:small-model\n\n[features]\nshell_tool = false\n' > "$FORGE_HOME_DIR/.codex/agents/scout.toml"
  printf -- '---\nname: other\nmodel: opus\n---\n' > "$FORGE_HOME_DIR/.claude/agents/other.md"
}
reset
# Claude Code : le réglage remplace haiku ; sans réglage, haiku revient ; un sous-agent sans marque n'est pas touché.
run --forge-agent claude --forge-small-model claude-haiku-5-5
grep -qx 'model: claude-haiku-5-5' "$FORGE_HOME_DIR/.claude/agents/scout.md" || fail "claude : le petit modèle réglé"
[ "$(grep -c '^model:' "$FORGE_HOME_DIR/.claude/agents/scout.md")" = 1 ] || fail "claude : une seule ligne de modèle"
grep -qx 'model: opus' "$FORGE_HOME_DIR/.claude/agents/other.md" || fail "claude : un sous-agent sans marque est intact"
run --forge-agent claude
grep -qx 'model: haiku' "$FORGE_HOME_DIR/.claude/agents/scout.md" || fail "claude : sans réglage, haiku"
# OpenCode : un fournisseur/modèle, ou rien ; Codex : model entre guillemets, au niveau haut, avant [features].
run --forge-agent opencode --forge-small-model anthropic/claude-haiku-5-5
grep -qx 'model: anthropic/claude-haiku-5-5' "$FORGE_HOME_DIR/.config/opencode/agents/scout.md" || fail "opencode : le petit modèle réglé"
run --forge-agent opencode
grep -q '^model' "$FORGE_HOME_DIR/.config/opencode/agents/scout.md" && fail "opencode : sans réglage, pas de modèle"
run --forge-agent codex --forge-small-model gpt-6.2-mini
[ "$(sed -n 3p "$FORGE_HOME_DIR/.codex/agents/scout.toml")" = 'model = "gpt-6.2-mini"' ] || fail "codex : le petit modèle réglé, avant [features]"
run --forge-agent codex
grep -q '^model' "$FORGE_HOME_DIR/.codex/agents/scout.toml" && fail "codex : sans réglage, pas de modèle"
# Un nom hors forme est refusé avant d'écrire quoi que ce soit.
reset
for bad in 'a b' $'a\nmodel: x' '-x' 'a"b'; do
  rc=0; run --forge-agent claude --forge-small-model "$bad" || rc=$?
  [ "$rc" -ne 0 ] || fail "un nom hors forme est refusé ($bad)"
done
rc=0; run --forge-agent opencode --forge-small-model claude-haiku-5-5 || rc=$?
[ "$rc" -ne 0 ] || fail "un petit modèle d'OpenCode sans fournisseur est refusé"
grep -qx 'model: haiku' "$FORGE_HOME_DIR/.claude/agents/scout.md" || fail "un refus n'écrit rien"
if [ "$FAIL" -eq 0 ]; then echo "PASS: forge-agent small model"; fi
exit "$FAIL"
