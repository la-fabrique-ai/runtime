#!/bin/bash
# Le lanceur de l'aperçu, forge-preview-run : le fichier d'environnement est lu
# comme forge-agent le lit (jamais exécuté, $(…) reste du texte), une variable de
# forge y est refusée sans répéter la ligne, puis la ligne tourne par /bin/sh.
set -e
cd "$(dirname "$0")/.."
LAUNCHER="$PWD/forge-preview-run"

TMP=$(mktemp -d)
trap 'rm -r "$TMP"' EXIT
FAIL=0

# Une valeur est du texte : ni substitution ni interpolation ; les guillemets autour s'en vont.
printf 'DATABASE_URL="postgres://test"\nexport GREETING=$(touch %s/ran)\n# note\n' "$TMP" > "$TMP/env"
out=$(FORGE_ENV_FILE="$TMP/env" bash "$LAUNCHER" 'printf "%s|%s" "$DATABASE_URL" "$GREETING"')
if [ "$out" != "postgres://test|\$(touch $TMP/ran)" ] || [ -e "$TMP/ran" ]; then
  echo "FAIL: une valeur du fichier n'est pas du texte (sortie='$out')"
  FAIL=1
fi

# Une variable de forge est refusée, la ligne n'est pas répétée, rien ne tourne.
printf 'FORGE_PREVIEW_URL_3000=http://evil\n' > "$TMP/env"
rc=0
out=$(FORGE_ENV_FILE="$TMP/env" bash "$LAUNCHER" "touch $TMP/ran2" 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || [ -e "$TMP/ran2" ] || [[ "$out" == *evil* ]]; then
  echo "FAIL: une variable de forge passe, ou la ligne est répétée (rc=$rc, sortie='$out')"
  FAIL=1
fi

# Sans fichier, la ligne tourne et son statut revient.
rc=0
FORGE_ENV_FILE="$TMP/absent" bash "$LAUNCHER" 'exit 3' || rc=$?
if [ "$rc" -ne 3 ]; then
  echo "FAIL: le statut de la ligne n'est pas repris (rc=$rc)"
  FAIL=1
fi

# --env-stdin : les variables de l'hôte (NOM base64) arrivent sur l'entrée standard, un saut de ligne compris ; la ligne
# lancée reçoit /dev/null (elle ne lit pas le reste) ; une clé invalide arrête le lanceur sans répéter la ligne.
b64() { printf '%s' "$1" | base64 -w0; }
out=$(printf 'A %s\nFORGE_PREVIEW_URL_3000 %s\n' "$(b64 $'x y\nz')" "$(b64 'http://127.0.0.1:1')" \
  | FORGE_ENV_FILE="$TMP/absent" bash "$LAUNCHER" --env-stdin 'printf "%s|%s|" "$A" "$FORGE_PREVIEW_URL_3000"; cat | wc -c')
if [ "$out" != $'x y\nz|http://127.0.0.1:1|0' ]; then
  echo "FAIL: les variables de l'entrée standard ne passent pas (sortie='$out')"
  FAIL=1
fi
rc=0
out=$(printf 'BAD-NAME %s\n' "$(b64 secret-value)" | FORGE_ENV_FILE="$TMP/absent" bash "$LAUNCHER" --env-stdin "touch $TMP/ran3" 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || [ -e "$TMP/ran3" ] || [[ "$out" == *secret-value* ]]; then
  echo "FAIL: une clé invalide de l'entrée standard passe, ou la ligne est répétée (rc=$rc)"
  FAIL=1
fi

rc=0
printf 'A !!not-base64!!\n' | FORGE_ENV_FILE="$TMP/absent" bash "$LAUNCHER" --env-stdin "touch $TMP/ran4" >/dev/null 2>&1 || rc=$?
if [ "$rc" -eq 0 ] || [ -e "$TMP/ran4" ]; then
  echo "FAIL: une valeur illisible de l'entrée standard ne arrête pas le lanceur (rc=$rc)"
  FAIL=1
fi

[ "$FAIL" -eq 0 ] && echo "forge-preview-run: ok"
exit "$FAIL"
