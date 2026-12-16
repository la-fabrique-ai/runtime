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

[ "$FAIL" -eq 0 ] && echo "forge-preview-run: ok"
exit "$FAIL"
