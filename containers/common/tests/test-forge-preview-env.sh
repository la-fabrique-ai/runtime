#!/bin/bash
# forge-preview-env : l'emplacement d'un fichier d'environnement reste sous la racine du clone. Un cas par voie
# d'entrée : `..`, chemin absolu, `.git` (toute casse), lien dans un dossier du chemin, lien en fichier,
# dossier à la place du fichier ; un fichier déjà là est remplacé et dit.
set -e
cd "$(dirname "$0")/.."
WRITER="$PWD/forge-preview-env"

TMP=$(mktemp -d)
trap 'rm -r "$TMP"' EXIT
FAIL=0
ROOT="$TMP/clone"
mkdir -p "$ROOT/.git" "$TMP/outside"
echo keep > "$ROOT/.git/config"

refused() {
  local why="$1" path="$2"
  if printf 'SECRET=1\n' | bash "$WRITER" "$ROOT" "$path" >/dev/null 2>"$TMP/err"; then
    echo "FAIL: $why: accepté ($path)"; FAIL=1
  elif grep -q SECRET "$TMP/err"; then
    echo "FAIL: $why: le contenu est dans le message"; FAIL=1
  fi
}

refused "chemin qui sort" "../x/.env"
refused "chemin qui sort au milieu" "a/../../x"
refused "chemin absolu" "/etc/passwd"
refused "segment vide" "a//.env"
refused ".git" ".git/config"
refused ".git en majuscules" ".GIT/hooks/pre-commit"
refused ".git dans un sous-dossier" "apps/.git"
refused "point" "./.env"
refused "vide" ""

ln -s "$TMP/outside" "$ROOT/linked"
refused "dossier lien" "linked/.env"
ln -s ".git" "$ROOT/gitlink"
refused "dossier lien vers .git" "gitlink/config"
ln -s "$TMP/outside/target" "$ROOT/.env"
refused "fichier lien" ".env"
mkdir "$ROOT/adir"
refused "dossier à la place du fichier" "adir"
echo x > "$ROOT/afile"
refused "fichier à la place d'un dossier" "afile/.env"
if [ -e "$TMP/outside/target" ] || [ "$(cat "$ROOT/.git/config")" != keep ]; then
  echo "FAIL: une écriture est sortie du clone ou a touché .git"; FAIL=1
fi

# Nominal : dossiers créés, mode 600, contenu exact ; un second passage remplace et le dit.
out=$(printf 'A=1\n' | bash "$WRITER" "$ROOT" "apps/api/.env.local")
[ -z "$out" ] && [ "$(cat "$ROOT/apps/api/.env.local")" = "A=1" ] && [ "$(stat -c %a "$ROOT/apps/api/.env.local")" = 600 ] \
  || { echo "FAIL: écriture nominale (sortie='$out')"; FAIL=1; }
out=$(printf 'A=2\n' | bash "$WRITER" "$ROOT" "apps/api/.env.local")
[ "$out" = replaced ] && [ "$(cat "$ROOT/apps/api/.env.local")" = "A=2" ] || { echo "FAIL: remplacement non dit (sortie='$out')"; FAIL=1; }
ls -A "$ROOT/apps/api" | grep -q 'forge-env' && { echo "FAIL: un temporaire reste"; FAIL=1; }

[ "$FAIL" -eq 0 ] && echo "forge-preview-env: ok"
exit "$FAIL"
