#!/bin/bash
# Tests du hook pre-bash.sh.
# Simule Claude Code : envoie {"tool_input":{"command":...}} sur stdin
# et vérifie allow (exit 0) vs block (exit 2).
# Prérequis : jq. Lancer : bash tests/test-pre-bash.sh
# (le hook n'utilise que grep -E POSIX : fonctionne avec BSD grep comme GNU grep)
set -e

HOOK="$(cd "$(dirname "$0")/.." && pwd)/pre-bash.sh"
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
trap 'rm -f "$MODE_FILE" "$DEFAULT_MODE_FILE" "$FORGE_AUDIT_LOG"' EXIT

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
trap 'rm -f "$MODE_FILE" "$DEFAULT_MODE_FILE" "$FORGE_AUDIT_LOG" "$PLACE_FILE"' EXIT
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


# --- suppression récursive forcée (T-77.4) : permise seulement strictement sous
# /tmp (dossier temporaire de la mission compris) et sous le clone ; refusée
# ailleurs et pour toute cible que le hook ne peut pas vérifier. Un cas par voie
# d'entrée (règle 1). /tmp et /workspace sont ceux d'un dossier jetable de la suite.
RM_SANDBOX=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -r "$RM_SANDBOX" 2>/dev/null; rm -f "$MODE_FILE" "$DEFAULT_MODE_FILE" "$FORGE_AUDIT_LOG" "$PLACE_FILE"' EXIT
export FORGE_TMP_ROOT="$RM_SANDBOX/tmp" FORGE_WORKSPACE_ROOT="$RM_SANDBOX/workspace"
mkdir -p "$FORGE_TMP_ROOT/forge-mission/T-1" "$FORGE_WORKSPACE_ROOT/clone/src" "$RM_SANDBOX/outside"
git -C "$FORGE_WORKSPACE_ROOT/clone" init -q
ln -s "$RM_SANDBOX/outside" "$FORGE_TMP_ROOT/link-out"
ln -s "$RM_SANDBOX/outside" "$FORGE_WORKSPACE_ROOT/clone/link-out"
T="$FORGE_TMP_ROOT"; C="$FORGE_WORKSPACE_ROOT/clone"
if realpath -m / > /dev/null 2>&1 || grealpath -m / > /dev/null 2>&1; then
  expect_allow_in() { # <cwd> <commande>
    local rc=0
    printf '{"cwd":%s,"tool_input":{"command":%s}}' "$(jq -Rn --arg c "$1" '$c')" "$(jq -Rn --arg c "$2" '$c')" \
      | FORGE_MODE_FILE="$DEFAULT_MODE_FILE" bash "$HOOK" > /dev/null 2>&1 || rc=$?
    if [ "$rc" -eq 0 ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); echo "FAIL (attendu ALLOW, rc=$rc, cwd $1): $2"; fi
  }
  expect_block_in() {
    local rc=0
    printf '{"cwd":%s,"tool_input":{"command":%s}}' "$(jq -Rn --arg c "$1" '$c')" "$(jq -Rn --arg c "$2" '$c')" \
      | FORGE_MODE_FILE="$DEFAULT_MODE_FILE" bash "$HOOK" > /dev/null 2>&1 || rc=$?
    if [ "$rc" -eq 2 ]; then PASS=$((PASS + 1)); else FAIL=$((FAIL + 1)); echo "FAIL (attendu BLOCK, rc=$rc, cwd $1): $2"; fi
  }
  # Permis : chaque forme, sous le dossier de la mission, sous /tmp, dans le clone.
  for form in '-rf' '-fr' '-r -f' '-f -r' '--recursive --force' '-rfv'; do
    expect_allow_in "$C" "rm $form $T/forge-mission/T-1/x"
    expect_allow_in "$C" "rm $form $T/forge-tick-abc"
    expect_allow_in "$C" "rm $form $C/src"
  done
  expect_allow_in "$C" "rm -rf $T/forge-tick-* $T/inv-*"
  expect_allow_in "$C" "rm -rf $C/src/*"
  expect_allow_in "$C" "rm -rf src"
  expect_allow_in "$C" "cd $T && rm -rf $T/forge-x"
  # Un lien créé dans la même commande : la cible se résout à l'exécution, pas à la lecture.
  expect_block_in "$C" "ln -s / $T/l && rm -rf $T/l/etc"
  expect_block_in "$C" "rm -rf $T/x; ln -s / $T/l; rm -rf $T/l/etc"
  expect_block_in "$C" "mv $RM_SANDBOX/outside $T/d && rm -rf $T/d/x"
  expect_block_in "$C" "git status && rm -rf $T/forge-x"
  expect_allow_in "$C" "echo a && rm -rf $T/forge-x && ls $T"
  # Refusé : hors de ces endroits, la racine, /tmp et le clone eux-mêmes.
  for form in '-rf' '-fr' '-r -f' '--recursive --force'; do
    expect_block_in "$C" "rm $form $RM_SANDBOX/outside"
    expect_block_in "$C" "rm $form /"
    expect_block_in "$C" "rm $form $T"
    expect_block_in "$C" "rm $form $C"
  done
  expect_block_in "$C" "rm -rf $T/"
  expect_block_in "$C" "rm -rf /home/aiuser/.claude"
  expect_block_in "$C" "rm -rf $T/ok $RM_SANDBOX/outside"
  # Cible invérifiable : variable, substitution, guillemets, redirection, sous-shell.
  expect_block_in "$C" 'rm -rf $HOME'
  expect_block_in "$C" "rm -rf $T/\$X"
  expect_block_in "$C" "rm -rf \$(echo $T/x)"
  expect_block_in "$C" "rm -rf \`echo $T/x\`"
  expect_block_in "$C" "rm -rf \"$T/x\""
  expect_block_in "$C" "rm -rf '$T/x'"
  expect_block_in "$C" "rm -rf $T/x > /dev/null"
  expect_block_in "$C" "(rm -rf $T/x)"
  expect_block_in "$C" "rm -rf ~"
  expect_block_in "$C" "rm -rf $T/{a,b}"
  # Un programme autre que rm en tête de segment.
  expect_block_in "$C" "xargs rm -rf $T/x"
  expect_block_in "$C" "/bin/rm -rf $T/x"
  expect_block_in "$C" "sh -c 'rm -rf $T/x'"
  expect_block_in "$C" "echo x | xargs rm -rf"
  # `..` qui sort, motif hors du dernier composant ou qui sort.
  expect_block_in "$C" "rm -rf $T/../outside"
  expect_block_in "$C" "rm -rf $T/forge-mission/../../outside"
  expect_block_in "$C" "rm -rf $T/*/x"
  expect_block_in "$C" "rm -rf $T/../*"
  expect_block_in "$C" "rm -rf $T/.."
  expect_block_in "$C" "rm -rf ../outside"
  expect_block_in "$C" "rm -rf ../*"
  # Détection contournée par l'écriture (revue de sécurité) : abréviations getopt,
  # nom entre guillemets ou avec barre oblique inverse, variable, continuation de ligne.
  expect_block_in "$C" "rm --r --f $RM_SANDBOX/outside"
  expect_block_in "$C" "rm --rec --fo $RM_SANDBOX/outside"
  expect_block_in "$C" "rm -R --f $RM_SANDBOX/outside"
  expect_block_in "$C" "rm -r --f $RM_SANDBOX/outside"
  expect_block_in "$C" "\"rm\" -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "'rm' -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "r\\m -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "a=rm; \$a -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "rm \\
-rf $RM_SANDBOX/outside"
  expect_block_in "$C" "rm -r -- --f $RM_SANDBOX/outside"
  expect_allow_in "$C" "rm --recursive --force $T/forge-x"
  # Drapeaux qui n'existent qu'après développement (revue de sécurité), et rm -r sans -f.
  expect_block_in "$C" "rm -{r,f} $RM_SANDBOX/outside"
  expect_block_in "$C" "rm {-r,-f} $RM_SANDBOX/outside"
  expect_block_in "$C" "rm \$'-r' \$'-f' $RM_SANDBOX/outside"
  expect_block_in "$C" "F=-rf; rm \$F $RM_SANDBOX/outside"
  expect_block_in "$C" "rm -r\${IFS}-f $RM_SANDBOX/outside"
  expect_block_in "$C" "rm \$(echo -r) \$(echo -f) $RM_SANDBOX/outside"
  expect_block_in "$C" "rm -[r] -[f] $RM_SANDBOX/outside"
  expect_block_in "$C" "rm -r $RM_SANDBOX/outside"
  expect_allow_in "$C" "rm -r $T/forge-x"
  # Continuation dans un mot, échappements $'…', ${IFS} collé aux drapeaux, nom caché (revue de sécurité).
  expect_block_in "$C" "r\\
m -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "rm -\\
rf $RM_SANDBOX/outside"
  expect_block_in "$C" "\$'\\x72m'\${IFS}-rf\${IFS}$RM_SANDBOX/outside"
  expect_block_in "$C" "\$'\\162m'\${IFS}-rf\${IFS}$RM_SANDBOX/outside"
  expect_block_in "$C" "\$'\\x72m' -r $RM_SANDBOX/outside"
  expect_block_in "$C" "\$(printf '\\x72m') -r $RM_SANDBOX/outside"
  expect_block_in "$C" "x=\$'\\x72m'; \$x -r $RM_SANDBOX/outside"
  expect_allow_in "$C" "grep -rn 'a\\.b' src"
  expect_allow_in "$C" "FOO=1 ls -r src"
  # Régression : un | échappé dans un motif de grep -r, une substitution, une affectation.
  expect_allow_in "$C" 'grep -n "a\|b(" host/src -r | head'
  expect_allow_in "$C" 'x=$(grep -r foo .)'
  # Un morceau de motif derrière un \| n'est pas un nom de commande, quoi qu'il contienne.
  expect_allow_in "$C" 'grep -n "a\|(b" host/src -r | head'
  expect_allow_in "$C" 'grep -n "a\|$x" host/src -r'
  expect_allow_in "$C" 'grep -n "a\|.*b" host/src -r'
  expect_block_in "$C" 'echo a\|b; $x -rf /etc'
  expect_allow_in "$C" 'FOO=1'
  expect_block_in "$C" "x=rm; y=\$(\$x -rf $RM_SANDBOX/outside)"
  expect_block_in "$C" "x=rm; >/tmp/o \$x -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "x=rm; ( \$x -rf $RM_SANDBOX/outside )"
  expect_block_in "$C" "x=rm; y=\$( \$x -rf $RM_SANDBOX/outside)"
  # Séparateur échappé, mot de commande derrière time/env/affectation (revue de sécurité).
  expect_block_in "$C" "rm a\\;b -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "rm a\\|b -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "x=rm; time \$x -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "x=rm; env \$x -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "x=rm; A=1 \${x} -rf $RM_SANDBOX/outside"
  # T-77.9 : seul un segment dont le mot de commande est rm (ou un mot qui peut en lancer un)
  # est jugé comme une suppression : test, sous-shell, groupe, affectation, grep, message de commit.
  expect_allow_in "$C" 'if [ -r file ]; then echo hi; fi'
  expect_allow_in "$C" '[ -r /etc/passwd ] && echo ok'
  expect_allow_in "$C" '(grep -rn foo src)'
  expect_allow_in "$C" '{ grep -r x .; }'
  expect_allow_in "$C" 'X=/tmp/my-repo'
  expect_allow_in "$C" 'git commit -m "fix: rm the stale file (T-77)"'
  expect_allow_in "$C" 'git commit -m "fix: rm the $x file [T-77]"'
  expect_allow_in "$C" 'grep -rn "rm " src'
  # ... et ce qui lance vraiment une suppression reste refusé.
  expect_block_in "$C" "(rm -rf $RM_SANDBOX/outside)"
  expect_block_in "$C" "{ rm -rf $RM_SANDBOX/outside; }"
  expect_block_in "$C" "[ -r f ] && rm -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "X=1 rm -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "git rm -rf $RM_SANDBOX/outside"
  expect_block_in "$C" "bash -c 'rm -rf \$HOME'"
  # Une substitution sous un mot inerte lance quand même ce qu'elle contient.
  expect_block_in "$C" "echo \$(rm -r $RM_SANDBOX/outside)"
  expect_block_in "$C" "echo \`rm -r $RM_SANDBOX/outside\`"
  expect_block_in "$C" "git commit -m \"\$(rm -r $RM_SANDBOX/outside)\""
  expect_block_in "$C" "grep -r x <(rm -r $RM_SANDBOX/outside)"
  expect_block_in "$C" "echo hi >(rm --recursive $RM_SANDBOX/outside)"
  expect_allow_in "$C" "FOO=1 ls -r src"
  # Un lien qui sort.
  expect_block_in "$C" "rm -rf $T/link-out"
  expect_block_in "$C" "rm -rf $T/link-out/x"
  expect_block_in "$C" "rm -rf $C/link-out"
  # Un chemin relatif après une commande qui peut changer le dossier courant.
  expect_block_in "$C" "cd $RM_SANDBOX/outside && rm -rf src"
  # Sans dossier courant dans un clone sous /workspace : pas de clone, relatif refusé.
  expect_block_in "$RM_SANDBOX/outside" "rm -rf src"
  expect_block_in "$RM_SANDBOX/outside" "rm -rf $C/src"
  # Un dépôt posé hors de l'espace de travail n'est pas « le clone ».
  git -C "$RM_SANDBOX/outside" init -q
  expect_block_in "$RM_SANDBOX/outside" "rm -rf $RM_SANDBOX/outside/x"
else
  echo "SKIP: realpath -m (GNU) absent, les cas de rm -rf permis ne tournent pas ici (le hook refuse alors tout)"
  expect_block "rm -rf $FORGE_TMP_ROOT/x"
fi
unset FORGE_TMP_ROOT FORGE_WORKSPACE_ROOT

echo ""
echo "PASS: $PASS  FAIL: $FAIL"
[ "$FAIL" -eq 0 ]
