#!/bin/bash
# Le lanceur des programmes de forge (plan des sous-projets, tâche 3a.2) : `forge` et `forge-host` sont
# des liens vers ce fichier, qui lance le programme du nom du dernier lien, `<nom>.ts` à côté de lui.
#
# Le type-stripping de Node se déclenche sur l'extension .ts : un fichier nommé `forge` ne serait pas
# traité. Il n'existe qu'à partir de Node 24 : sans ce garde-fou, l'opérateur sur une version plus
# ancienne reçoit une SyntaxError brute sur les annotations de type, au lieu d'un message qui dit quoi
# faire.
set -e

# Le nom du programme : depuis le chemin invoqué, les liens suivis un à un (readlink, pas -f) jusqu'à
# celui qui mène au lanceur ; le nom de ce dernier lien est celui du programme. Ainsi
# /usr/local/bin/forge → …/cli/forge-host → launcher.sh lance forge-host, et ~/.local/bin/forge →
# …/cli/forge → launcher.sh lance forge.
link="${BASH_SOURCE[0]}"
while :; do
  if [ ! -L "$link" ]; then
    echo "$(basename "$link"): run forge or forge-host, links to this launcher" >&2
    exit 1
  fi
  target="$(readlink "$link")"
  case "$target" in
    /*) next="$target" ;;
    *) next="$(dirname "$link")/$target" ;;
  esac
  [ "$(basename "$next")" = "launcher.sh" ] && break
  link="$next"
done
name="$(basename "$link")"
dir="$(cd "$(dirname "$link")" && pwd)"

version="$(node -v 2>/dev/null)" || { echo "$name requires Node 24+ (node not found)" >&2; exit 1; }
major="${version#v}"
major="${major%%.*}"
if ! [ "$major" -ge 24 ] 2>/dev/null; then
  echo "$name requires Node 24+ (found $version)" >&2
  exit 1
fi
# forge a des dépendances (zod) : un checkout sans elles dit quoi lancer, au lieu d'une erreur de
# module introuvable. Une release les porte (le contrôleur les ajoute).
root="$(cd "$(dirname "$next")/.." && pwd)"
if [ ! -d "$root/node_modules/zod" ]; then
  echo "forge needs its dependencies: run 'pnpm install' in $root" >&2
  exit 1
fi
# Chemin d'invocation stable pour herdr (il le tape dans ses onglets), contrairement au chemin résolu,
# qui change à chaque release.
export FORGE_INVOKED_AS="${BASH_SOURCE[0]}"
exec node "$dir/src/$name.ts" "$@"
