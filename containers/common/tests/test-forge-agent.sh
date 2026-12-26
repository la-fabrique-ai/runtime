#!/bin/bash
# Le lanceur forge-agent : le token va à claude et à lui seul, le marqueur de la
# tâche n'est pas transmis, le statut de claude est repris, et sans token le
# lanceur refuse sans jamais afficher de valeur.
set -e
cd "$(dirname "$0")/.."
LAUNCHER="$PWD/forge-agent"

TMP=$(mktemp -d)
trap 'rm -r "$TMP"' EXIT
# Le lanceur écrit le petit modèle dans les sous-agents de ce dossier, jamais ceux du vrai home.
export FORGE_HOME_DIR="$TMP/home"
mkdir "$TMP/bin"
# Un faux claude : montre ce qu'il a reçu, sort en 7.
cat > "$TMP/bin/claude" <<'FAKE'
#!/bin/bash
echo "$CLAUDE_CODE_OAUTH_TOKEN|$*"
exit 7
FAKE
chmod +x "$TMP/bin/claude"
printf 'tok-123\n' > "$TMP/token"

FAIL=0
rc=0
out=$(PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" bash "$LAUNCHER" --forge-task agent-x-a --permission-mode auto) || rc=$?
if [ "$out" != "tok-123|--permission-mode auto" ] || [ "$rc" -ne 7 ]; then
  echo "FAIL: token, arguments ou statut (sortie='$out', rc=$rc)"
  FAIL=1
fi

# L'instruction d'une tâche arrive en fichier : dernier argument de claude, rien
# si le fichier est vide.
printf 'Fais X' > "$TMP/instr"
: > "$TMP/empty"
out=$(PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" bash "$LAUNCHER" --forge-task agent-x-a --instruction-file "$TMP/instr" --permission-mode auto) || true
if [ "$out" != "tok-123|--permission-mode auto Fais X" ]; then
  echo "FAIL: l'instruction doit être le dernier argument (sortie='$out')"
  FAIL=1
fi
out=$(PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" bash "$LAUNCHER" --forge-task agent-x-a --instruction-file "$TMP/empty" --permission-mode auto) || true
if [ "$out" != "tok-123|--permission-mode auto" ]; then
  echo "FAIL: un fichier d'instruction vide ne passe rien (sortie='$out')"
  FAIL=1
fi

rc=0
out=$(PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/absent" bash "$LAUNCHER" --forge-task agent-x-a 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || ! printf '%s' "$out" | grep -q 'forge add claude' || printf '%s' "$out" | grep -q 'tok-123'; then
  echo "FAIL: sans token, le lanceur doit refuser en nommant forge add claude (rc=$rc)"
  FAIL=1
fi

# T-77.4, règle 1 (frontière) : la variable qui coupe les questions de Claude Code n'est posée
# que pour une session marquée --forge-executor ; sans le marqueur, même une valeur héritée
# de l'environnement (le Pilote) n'arrive pas à claude.
mkdir "$TMP/bin6"
cat > "$TMP/bin6/claude" <<'FAKE'
#!/bin/bash
echo "[${CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS-unset}]"
FAKE
chmod +x "$TMP/bin6/claude"
out=$(PATH="$TMP/bin6:$PATH" FORGE_TOKEN_FILE="$TMP/token" bash "$LAUNCHER" --forge-task agent-x-a --forge-executor --permission-mode bypassPermissions) || true
if [ "$out" != "[1]" ]; then echo "FAIL: une session d'exécuteur reçoit la variable (sortie='$out')"; FAIL=1; fi
out=$(PATH="$TMP/bin6:$PATH" FORGE_TOKEN_FILE="$TMP/token" CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS=1 bash "$LAUNCHER" --forge-task agent-x-session --permission-mode bypassPermissions) || true
if [ "$out" != "[unset]" ]; then echo "FAIL: le Pilote ne reçoit jamais la variable (sortie='$out')"; FAIL=1; fi

# Codex, choisi par l'hôte : le modèle, l'effort et le mode de permission
# traduits en options de codex, l'instruction en dernier, aucun token Claude
# exporté ; sans connexion Codex, un refus qui nomme forge add codex. Un
# modèle qui ressemble à une option est refusé.
mkdir "$TMP/bin4" "$TMP/codex"
cat > "$TMP/bin4/codex" <<'FAKE'
#!/bin/bash
echo "$CLAUDE_CODE_OAUTH_TOKEN|$*"
FAKE
chmod +x "$TMP/bin4/codex"
printf '{}' > "$TMP/codex/auth.json"
out=$(PATH="$TMP/bin4:$PATH" CODEX_HOME="$TMP/codex" bash "$LAUNCHER" --forge-task agent-x-a --instruction-file "$TMP/instr" \
  --forge-agent codex --forge-model gpt-6.2-sol --forge-effort high --permission-mode bypassPermissions) || true
if [ "$out" != '|--model gpt-6.2-sol -c model_reasoning_effort="high" --dangerously-bypass-approvals-and-sandbox Fais X' ]; then
  echo "FAIL: codex reçoit modèle, effort, options et instruction, sans token Claude (sortie='$out')"
  FAIL=1
fi
out=$(PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" bash "$LAUNCHER" --forge-task agent-x-a --forge-agent claude --forge-model 'claude-opus-5-5[1m]' --forge-effort max --permission-mode auto) || true
if [ "$out" != "tok-123|--model claude-opus-5-5[1m] --effort max --permission-mode auto" ]; then
  echo "FAIL: claude reçoit son modèle et son effort (sortie='$out')"
  FAIL=1
fi
rc=0
out=$(PATH="$TMP/bin4:$PATH" CODEX_HOME="$TMP/absent" bash "$LAUNCHER" --forge-task agent-x-a --forge-agent codex 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || ! printf '%s' "$out" | grep -q 'forge add codex'; then
  echo "FAIL: sans connexion Codex, le lanceur doit refuser en nommant forge add codex (rc=$rc)"
  FAIL=1
fi
# OpenCode : une mission tourne en `opencode run`, sa variante et --auto ;
# le Pilote à l'écran, son instruction en --prompt et son effort dans la
# config ; sans connexion OpenCode, il tourne quand même (ses modèles gratuits).
mkdir "$TMP/bin5" "$TMP/data" "$TMP/data/opencode"
cat > "$TMP/bin5/opencode" <<'FAKE'
#!/bin/bash
echo "$CLAUDE_CODE_OAUTH_TOKEN|$OPENCODE_CONFIG_CONTENT|$*"
FAKE
chmod +x "$TMP/bin5/opencode"
printf '{}' > "$TMP/data/opencode/auth.json"
out=$(PATH="$TMP/bin5:$PATH" XDG_DATA_HOME="$TMP/data" bash "$LAUNCHER" --forge-task agent-x-a --instruction-file "$TMP/instr" \
  --forge-agent opencode --forge-model anthropic/claude-sonnet-5-5 --forge-effort high --forge-mission --permission-mode bypassPermissions) || true
if [ "$out" != '||run --model anthropic/claude-sonnet-5-5 --variant high --auto Fais X' ]; then
  echo "FAIL: une mission opencode tourne en run, avec modèle, variante et --auto (sortie='$out')"
  FAIL=1
fi
out=$(PATH="$TMP/bin5:$PATH" XDG_DATA_HOME="$TMP/data" bash "$LAUNCHER" --forge-task agent-x-session --instruction-file "$TMP/instr" \
  --forge-agent opencode --forge-effort max --permission-mode auto) || true
if [ "$out" != '|{"agent":{"build":{"variant":"max"}}}|--prompt Fais X' ]; then
  echo "FAIL: le Pilote opencode a son écran, l'instruction en --prompt (sortie='$out')"
  FAIL=1
fi
out=$(PATH="$TMP/bin5:$PATH" XDG_DATA_HOME="$TMP/absent" bash "$LAUNCHER" --forge-task agent-x-a --instruction-file "$TMP/instr" \
  --forge-agent opencode --forge-model opencode/big-pickle --forge-mission --permission-mode bypassPermissions 2>&1) || true
if [ "$out" != '||run --model opencode/big-pickle --auto Fais X' ]; then
  echo "FAIL: sans connexion OpenCode, une mission tourne avec un modèle gratuit (sortie='$out')"
  FAIL=1
fi
rc=0
PATH="$TMP/bin5:$PATH" XDG_DATA_HOME="$TMP/data" bash "$LAUNCHER" --forge-agent opencode --forge-model claude-sonnet-5-5 > /dev/null 2>&1 || rc=$?
if [ "$rc" -eq 0 ]; then
  echo "FAIL: un modèle opencode sans fournisseur doit être refusé"
  FAIL=1
fi
rc=0
# Le faux claude sort en 7 : le refus se prouve par un claude jamais appelé (il afficherait le token).
out=$(PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" bash "$LAUNCHER" --forge-agent claude --forge-model --dangerous 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || printf '%s' "$out" | grep -q 'tok-123'; then
  echo "FAIL: un modèle qui commence par un tiret doit être refusé avant claude (rc=$rc)"
  FAIL=1
fi

# Le .env du rôle : une valeur est du texte, jamais exécutée ; claude la voit,
# et seul lui. Un faux claude qui montre deux variables.
mkdir "$TMP/bin3"
cat > "$TMP/bin3/claude" <<'FAKE'
#!/bin/bash
echo "X=$X|Y=$Y|Z=$Z"
FAKE
chmod +x "$TMP/bin3/claude"
printf '# note\n\nX=$(touch %s/probe)\nexport Y="ok"\nZ=`touch %s/probe2`\n' "$TMP" "$TMP" > "$TMP/env"
out=$(PATH="$TMP/bin3:$PATH" FORGE_TOKEN_FILE="$TMP/token" FORGE_ENV_FILE="$TMP/env" bash "$LAUNCHER" --forge-task agent-x-a) || true
if [ "$out" != "X=\$(touch $TMP/probe)|Y=ok|Z=\`touch $TMP/probe2\`" ] || [ -e "$TMP/probe" ] || [ -e "$TMP/probe2" ]; then
  echo "FAIL: une valeur du .env est du texte, jamais exécutée (sortie='$out')"
  FAIL=1
fi
# Une ligne mal formée arrête le lanceur avec son numéro, sans répéter la ligne.
printf 'A=1\nbad key=top-secret\n' > "$TMP/badenv"
rc=0
out=$(PATH="$TMP/bin3:$PATH" FORGE_TOKEN_FILE="$TMP/token" FORGE_ENV_FILE="$TMP/badenv" bash "$LAUNCHER" 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || ! printf '%s' "$out" | grep -q 'ligne 2' || printf '%s' "$out" | grep -q 'top-secret'; then
  echo "FAIL: un .env mal formé doit arrêter le lanceur en nommant la ligne (rc=$rc, sortie='$out')"
  FAIL=1
fi
# Une variable réservée à forge (FORGE_*, le token, PATH…) arrête le lanceur avant claude.
printf 'FORGE_TOKEN_FILE=/tmp/x\n' > "$TMP/reservedenv"
rc=0
out=$(PATH="$TMP/bin3:$PATH" FORGE_TOKEN_FILE="$TMP/token" FORGE_ENV_FILE="$TMP/reservedenv" bash "$LAUNCHER" 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || printf '%s' "$out" | grep -q 'X='; then
  echo "FAIL: une variable réservée du .env doit arrêter le lanceur avant claude (rc=$rc, sortie='$out')"
  FAIL=1
fi

# Un TERM reçu par le lanceur (forge stop vise son marqueur) atteint claude :
# sans cela claude resterait orphelin, la tâche passant pour arrêtée.
mkdir "$TMP/bin2"
cat > "$TMP/bin2/claude" <<'FAKE'
#!/bin/bash
echo $$ > "$FORGE_TEST_PID"
sleep 30 &
wait
FAKE
chmod +x "$TMP/bin2/claude"
PATH="$TMP/bin2:$PATH" FORGE_TOKEN_FILE="$TMP/token" FORGE_TEST_PID="$TMP/pid" bash "$LAUNCHER" --forge-task agent-x-a &
launcher=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$TMP/pid" ] && break; sleep 0.2; done
kill -TERM "$launcher"
wait "$launcher" 2> /dev/null || true
sleep 0.3
if kill -0 "$(cat "$TMP/pid")" 2> /dev/null; then
  echo "FAIL: claude tourne encore après un TERM envoyé au lanceur"
  kill -KILL "$(cat "$TMP/pid")" 2> /dev/null || true
  FAIL=1
fi

if [ "$FAIL" -eq 0 ]; then echo "PASS: forge-agent"; fi
exit "$FAIL"
