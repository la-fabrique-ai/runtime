#!/bin/bash
# Tests du hook pre-bash.sh.
# Simule Claude Code : envoie {"tool_input":{"command":...}} sur stdin
# et vérifie allow (exit 0) vs block (exit 2).
# Prérequis : jq. Lancer : bash tests/test-pre-bash.sh
# (le hook n'utilise que grep -E POSIX : fonctionne avec BSD grep comme GNU grep)
set -e

HOOK_REAL="$(cd "$(dirname "$0")/.." && pwd)/pre-bash.sh"
# Le hook sous test est une copie dont la marque d'un conteneur forge (/etc/forge/instance,
# à root) pointe vers un fichier absent : la suite tourne de même dans un exécuteur, où la
# vraie marque existe et ferait sortir le hook sans rien juger. Les deux constantes sont
# les seules lignes réécrites ; le test de la marque plus bas relit celles du vrai hook.
HOOK_DIR=$(mktemp -d)
mark_copy() { # <copie> <fichier marque> <uid attendu>
  sed -e "s#^FORGE_INSTANCE_MARK=.*#FORGE_INSTANCE_MARK=$2#" -e "s#^FORGE_INSTANCE_MARK_UID=.*#FORGE_INSTANCE_MARK_UID=$3#" "$HOOK_REAL" > "$1"
}
mark_copy "$HOOK_DIR/pre-bash.sh" "$HOOK_DIR/absent/instance" 0
HOOK="$HOOK_DIR/pre-bash.sh"
PASS=0
FAIL=0

# Le mode vient toujours d'un fichier de la suite, jamais du marqueur de la
# machine (~/.claude/forge-mode, /home/aiuser/.claude/forge-mode) : les
# résultats ne dépendent pas de l'endroit où la suite tourne (#178). Un cas
# sans mode dans ses arguments tourne en autonomous, comme en CI.
DEFAULT_MODE_FILE=$(mktemp)
printf 'autonomous' > "$DEFAULT_MODE_FILE"
# Un FORGE_MODE_FILE exporté par l'appelant ne décide pas des cas sans mode.
unset FORGE_MODE_FILE

run_hook() {
  printf '{"tool_input":{"command":%s}}' "$(jq -Rn --arg c "$1" '$c')" \
    | FORGE_MODE_FILE="${FORGE_MODE_FILE:-$DEFAULT_MODE_FILE}" bash "$HOOK" > /dev/null 2>&1
}

expect_allow() {
  local rc=0
  run_hook "$1" || rc=$?
  if [ "$rc" -eq 0 ]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    echo "FAIL (attendu ALLOW, rc=$rc): $1"
  fi
}

expect_block() {
  local rc=0
  run_hook "$1" || rc=$?
  if [ "$rc" -eq 2 ]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    echo "FAIL (attendu BLOCK, rc=$rc): $1"
  fi
}

MODE_FILE=$(mktemp)
# Le journal d'audit du hook va dans un fichier temporaire : jamais des
# centaines de fausses commandes dans le vrai ~/.claude/bash-audit.log.
FORGE_AUDIT_LOG=$(mktemp)
export FORGE_AUDIT_LOG
trap 'rm -f "$MODE_FILE" "$DEFAULT_MODE_FILE" "$FORGE_AUDIT_LOG"; rm -r "$HOOK_DIR"' EXIT

run_hook_as() {
  local mode="$1" cmd="$2"
  printf '%s' "$mode" > "$MODE_FILE"
  FORGE_MODE_FILE="$MODE_FILE" run_hook "$cmd"
}

expect_allow_as() {
  local mode="$1" cmd="$2" rc=0
  run_hook_as "$mode" "$cmd" || rc=$?
  if [ "$rc" -eq 0 ]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    echo "FAIL (attendu ALLOW mode=$mode, rc=$rc): $cmd"
  fi
}

expect_block_as() {
  local mode="$1" cmd="$2" rc=0
  run_hook_as "$mode" "$cmd" || rc=$?
  if [ "$rc" -eq 2 ]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    echo "FAIL (attendu BLOCK mode=$mode, rc=$rc): $cmd"
  fi
}

# --- fail-closed : un hook qui ne peut pas lire sa commande refuse tout ---
# Sans jq, la commande lue était vide et rien ne correspondait : tout passait
# (constaté le 2026-10-17 sur une image v2 sans jq). FORGE_JQ simule un jq absent.
expect_block_raw() {
  local label="$1" input="$2" rc=0
  shift 2
  printf '%s' "$input" | env FORGE_MODE_FILE="$DEFAULT_MODE_FILE" "$@" bash "$HOOK" > /dev/null 2>&1 || rc=$?
  if [ "$rc" -eq 2 ]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    echo "FAIL (attendu BLOCK, rc=$rc): $label"
  fi
}
expect_block_raw 'jq absent, commande anodine' '{"tool_input":{"command":"ls"}}' FORGE_JQ=/nonexistent/jq
expect_block_raw 'entrée JSON illisible' 'not json at all'

# --- git push : seule forme autorisée = git push [-u] origin agent/* ---
expect_allow 'git push origin agent/test-project'
expect_allow 'git push -u origin agent/test-project'
expect_allow 'cd /workspace && git push -u origin agent/foo'

expect_block 'git push'
expect_block 'git push origin main'
expect_block 'git push upstream agent/test-project'
expect_block 'git push -f origin agent/test-project'
expect_block 'git push --force origin agent/test-project'
expect_block 'git push --force-with-lease origin agent/test-project'
expect_block 'git push origin agent/test-project --force'
expect_block 'git push origin --delete agent/test-project'
expect_block 'git push -d origin agent/test-project'
expect_block 'git push origin :agent/test-project'
expect_block 'git push origin main:agent/test-project'
expect_block 'git push origin agent/test-project main'
# Un push autorisé ne doit pas masquer un push interdit dans la même commande
expect_block 'git push origin agent/test-project && git push origin main'
expect_block 'git push origin main && git push origin agent/test-project'
expect_block 'git push origin agent/test-project; git push origin main'
expect_block "$(printf 'git push origin agent/foo\ngit push origin main')"
# Les options globales de git ne doivent pas contourner la politique
expect_block 'git -C /workspace push origin main'
expect_block 'git -C /workspace push --force origin agent/test-project'
expect_block 'git --git-dir=/workspace/.git push origin main'
expect_block 'git -c user.email=x@y push origin main'
expect_block 'git -C /workspace push origin agent/test-project'
# Fail-closed assumé : redirection en fin de push autorisé (tr coupe sur &)
expect_block 'git push origin agent/test-project 2>&1'
# Séparateur collé au mot-clé : ne doit pas esquiver le déclencheur
expect_block 'git push;true'
# Pas de faux positif sur un message de commit contenant "push"
expect_allow 'git commit -m "docs: explain push policy"'

# --- gh : créer/mettre à jour des PRs oui, merger/API brute/repo non ---
expect_allow 'gh pr create --base main --title "feat: x" --body "..."'
expect_allow 'gh pr view 42'
expect_allow 'gh auth status'

expect_block 'gh pr merge 42'
expect_block 'gh api user'
expect_block 'gh repo delete foo/bar'
expect_block 'cd /workspace && gh pr merge 42'
# Le flag --repo intercalé ne doit pas contourner le blocage du merge
expect_block 'gh pr --repo=owner/repo merge 42'
expect_block 'gh pr --repo owner/repo merge 42'
# Pas d'alias/extension pour renommer des commandes bloquées, pas de lecture du token
expect_block 'gh alias set pm "pr merge"'
expect_block 'gh extension install owner/gh-ext'
expect_block 'gh auth token'
expect_block 'gh auth token|cat'
# Pas de faux positif sur un titre de PR contenant "merge"
expect_allow 'gh pr create --title "fix: merge conflict" --body "x"'

# --- commandes ordinaires : toujours autorisées ---
expect_allow 'git status'

# --- git merge : seule forme autorisée = "git merge [--no-edit] origin/main" ---
expect_allow 'git merge origin/main'
expect_allow 'git merge --no-edit origin/main'
# origin/next : la branche longue de la v2 est retirée depuis sa sortie sur main
expect_block 'git merge origin/next'
expect_block 'git merge --no-edit origin/next'
expect_block 'git merge origin/next-feature'
expect_block 'git merge main'
# Une fusion interdite ne se cache pas derrière la fusion permise : le hook juge chaque segment.
expect_block 'git merge origin/main && git merge feature'
expect_block 'git merge -X theirs origin/main'
expect_block 'git merge origin/main && git push origin main'
expect_block 'git merge origin/main; git checkout main'

# --- régression : blocages existants toujours actifs ---
expect_block 'git checkout main'
expect_block 'git rebase main'
expect_block 'sudo apt install foo'
expect_block 'rm -rf /workspace'

# --- supervised mode: no credential exists and origin is a read-only mirror,
# so git and gh are not policed (spec DX 5, decision 9); the rest still is ---
expect_allow_as supervised 'git push origin agent/test-project'
expect_allow_as supervised 'git push origin main'
expect_allow_as supervised 'git push origin --delete agent/x'
expect_allow_as supervised 'gh pr view 42'
expect_allow_as supervised 'git checkout main'
expect_allow_as supervised 'git merge agent/other'
expect_allow_as supervised 'git fetch origin && git rebase origin/main'
expect_block_as supervised 'git config core.hooksPath /tmp'
expect_block_as supervised 'git status && rm -rf /workspace'
expect_block_as supervised 'git rebase origin/main; sudo ls'

# --- sudo : accordé dans une VM d'exécuteur seulement (lieu vm ET supervised) ---
PLACE_FILE=$(mktemp)
trap 'rm -f "$MODE_FILE" "$DEFAULT_MODE_FILE" "$FORGE_AUDIT_LOG" "$PLACE_FILE"; rm -r "$HOOK_DIR"' EXIT
expect_place() { # allow|block <lieu> <mode> <commande>
  local want="$1" rc=0
  printf '%s' "$2" > "$PLACE_FILE"
  FORGE_PLACE_FILE="$PLACE_FILE" run_hook_as "$3" "$4" || rc=$?
  if { [ "$want" = allow ] && [ "$rc" -eq 0 ]; } || { [ "$want" = block ] && [ "$rc" -eq 2 ]; }; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1)); echo "FAIL (attendu $want, rc=$rc, lieu $2, mode $3): $4"
  fi
}
expect_place allow vm supervised 'sudo apt-get install -y foo'
expect_place block container supervised 'sudo ls'
expect_place block '' supervised 'sudo ls'
expect_place block vm autonomous 'sudo ls'
expect_place block vm supervised 'git status && rm -rf /workspace'
expect_place block vm supervised 'docker run -v /etc:/x img'

# --- any other marker keeps every git rule ---
expect_block_as unknown-mode 'git rebase origin/main'
expect_block_as '' 'git checkout main'

# --- ordinary commands stay allowed in supervised mode too ---
expect_allow_as supervised 'git status'

# --- outside a container, the audit log goes to the user's ~/.claude ---
# Only holds on a machine without /workspace (the Mac, CI). The mode is
# pinned to a fixture path that does not exist (autonomous), not the machine's.
if [ ! -d /workspace ]; then
  AUDIT_HOME=$(mktemp -d)
  # Without the harness's FORGE_AUDIT_LOG: the fallback is what is tested.
  (unset FORGE_AUDIT_LOG; HOME="$AUDIT_HOME" FORGE_MODE_FILE="$MODE_FILE.none" run_hook 'git status') || true
  if [ -s "$AUDIT_HOME/.claude/bash-audit.log" ]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1))
    echo "FAIL: no audit log under \$HOME/.claude"
  fi
  rm -r "$AUDIT_HOME"
fi

# --- missing marker file defaults to autonomous (existing containers,
# provisioned before this feature, keep working unmodified) ---
rc=0
FORGE_MODE_FILE="$MODE_FILE.does-not-exist" run_hook 'git push origin agent/test-project' || rc=$?
if [ "$rc" -eq 0 ]; then
  PASS=$((PASS + 1))
else
  FAIL=$((FAIL + 1))
  echo "FAIL (attendu ALLOW, missing marker file should default to autonomous, rc=$rc)"
fi

# --- docker : défense en profondeur en plus du confinement par namespaces
# (nesting non-privilégié — voir docs/superpowers/specs/2026-07-17-agent-docker-support-design.md) ---
expect_block 'docker run --privileged ubuntu'
expect_allow 'docker run ubuntu'
expect_allow 'docker compose up -d'

expect_block 'docker run --pid=host ubuntu'
expect_block 'docker run --pid host ubuntu'
expect_block 'docker run --network=host ubuntu'
expect_block 'docker run --net=host ubuntu'
expect_allow 'docker run --network=mybridge ubuntu'
expect_allow 'git commit -m "docs: mention --network=host in README"'
expect_allow 'docker run --network=hostnet-custom ubuntu'

expect_block 'docker run -v /etc:/etc ubuntu'
expect_block 'docker run -v /home/aiuser:/data ubuntu'
expect_block 'docker run -v /:/host ubuntu'
expect_block 'docker run --mount type=bind,source=/etc,target=/etc ubuntu'
expect_allow 'docker run -v /workspace/data:/data mongo'
expect_allow 'docker run -v mongodata:/data/db mongo'
expect_allow 'docker run --mount type=bind,source=/workspace/data,target=/data mongo'
expect_allow 'docker run -v /workspace/project/etc:/data ubuntu'
expect_block 'docker run --mount type=bind,source=/,target=/host ubuntu'

# Non-docker -v/--volume usage must not be false-blocked by the bind-mount guardrail
expect_allow 'cp -v /etc/hosts /workspace/hosts.bak'

# Ces blocages valent aussi en mode supervised (aucune credential en jeu)
expect_block_as supervised 'docker run --privileged ubuntu'
expect_allow_as supervised 'docker compose up -d'

# --- marque d'un conteneur ou d'une VM forge (T-77.4, règle 1) : le hook y sort 0
# sans rien juger ; la marque est un fichier de l'hôte, à root, que l'agent ne peut
# pas écrire. Sans elle, ou si elle est douteuse, les règles s'appliquent comme avant.
# Les constantes du vrai hook : ce que l'hôte pose (agent-files.ts) doit être ce qu'il lit.
if grep -qx 'FORGE_INSTANCE_MARK=/etc/forge/instance' "$HOOK_REAL" && grep -qx 'FORGE_INSTANCE_MARK_UID=0' "$HOOK_REAL"; then
  PASS=$((PASS + 1))
else
  FAIL=$((FAIL + 1)); echo "FAIL: la marque du hook n'est pas /etc/forge/instance, à root"
fi
# Le propriétaire « root » de la suite est l'utilisateur courant (une suite sans root).
ME=$(id -u)
MK="$HOOK_DIR/mark"; mkdir -p "$MK"
marked_case() { # <allow|block> <commande> [uid attendu par la copie]
  local want="$1" cmd="$2" uid="${3:-$ME}" rc=0 want_rc=2
  [ "$want" = allow ] && want_rc=0
  mark_copy "$HOOK_DIR/marked.sh" "$MK/etc-forge/instance" "$uid"
  printf '{"tool_input":{"command":%s}}' "$(jq -Rn --arg c "$cmd" '$c')" \
    | FORGE_MODE_FILE="$DEFAULT_MODE_FILE" bash "$HOOK_DIR/marked.sh" > /dev/null 2>&1 || rc=$?
  if [ "$rc" -eq "$want_rc" ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); echo "FAIL (attendu $want, rc=$rc): $cmd"; fi
}
fresh_mark() {
  rm -r "$MK/etc-forge" 2> /dev/null || true
  mkdir -p "$MK/etc-forge"; chmod 755 "$MK/etc-forge"
  : > "$MK/etc-forge/instance"; chmod 644 "$MK/etc-forge/instance"
}
fresh_mark
# Avec la marque : ce que origin/main refuse passe, et rien n'est journalisé.
for cmd in 'rm -rf /home/aiuser/x' 'rm -rf /' 'git push origin main' 'sudo ls'; do
  expect_block "$cmd"
  : > "$FORGE_AUDIT_LOG"
  marked_case allow "$cmd"
  if [ ! -s "$FORGE_AUDIT_LOG" ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); echo "FAIL: le hook marqué a journalisé: $cmd"; fi
done
# docker run --rm passe avec et sans la marque.
expect_allow 'docker run --rm ubuntu true'
expect_allow 'docker compose run --rm app true'
marked_case allow 'docker run --rm ubuntu true'
# Une marque douteuse ne vaut rien : propriétaire autre, écriture ouverte, lien, répertoire.
marked_case block 'rm -rf /home/aiuser/x' $((ME + 1))
chmod 664 "$MK/etc-forge/instance"; marked_case block 'rm -rf /home/aiuser/x'
chmod 644 "$MK/etc-forge/instance"; chmod 757 "$MK/etc-forge"; marked_case block 'rm -rf /home/aiuser/x'
chmod 755 "$MK/etc-forge"; marked_case allow 'rm -rf /home/aiuser/x'
rm "$MK/etc-forge/instance"; : > "$MK/real"; ln -s "$MK/real" "$MK/etc-forge/instance"; marked_case block 'rm -rf /home/aiuser/x'
rm "$MK/etc-forge/instance"; mkdir "$MK/etc-forge/instance"; marked_case block 'rm -rf /home/aiuser/x'
rmdir "$MK/etc-forge/instance"; marked_case block 'rm -rf /home/aiuser/x'
fresh_mark; mv "$MK/etc-forge" "$MK/real-dir"; ln -s "$MK/real-dir" "$MK/etc-forge"; marked_case block 'rm -rf /home/aiuser/x'
rm "$MK/etc-forge"

echo ""
echo "PASS: $PASS  FAIL: $FAIL"
[ "$FAIL" -eq 0 ]
