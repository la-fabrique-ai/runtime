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
    echo "$(basename "$link"): run forge, forge-host or forge-relay, links to this launcher" >&2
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
# module introuvable. Une release les porte (le contrôleur les ajoute). Node résout chaque dépendance
# que déclare un projet dont le programme exécute le code, depuis ce projet : sous
# shared/node_modules dans un checkout (pnpm isolé), sous node_modules à la racine dans une release
# (node-linker=hoisted). forge-host exécute shared, qui déclare zod ; forge exécute aussi
# workstation, qui déclare @clack/prompts (ses questions) ; forge-relay n'exécute que contributor,
# qui ne déclare rien (plan des sous-projets, étape 5 ; plan de la petite CLI, tâche 1).
root="$(cd "$(dirname "$next")/.." && pwd)"
case "$name" in
  forge-relay) projects="" ;;
  forge) projects="shared workstation" ;;
  *) projects="shared" ;;
esac
# shellcheck disable=SC2086 # la liste des projets, un mot chacun
if [ -n "$projects" ] && ! node -e '
  const { createRequire } = require("node:module");
  const { readFileSync } = require("node:fs");
  const [root, ...projects] = process.argv.slice(1);
  for (const project of projects) {
    const manifest = `${root}/${project}/package.json`;
    const resolve = createRequire(manifest).resolve;
    for (const name of Object.keys(JSON.parse(readFileSync(manifest, "utf8")).dependencies ?? {})) resolve(name);
  }' "$root" $projects 2>/dev/null; then
  echo "forge needs its dependencies: run 'pnpm install' in $root" >&2
  exit 1
fi
# Chemin d'invocation stable pour herdr (il le tape dans ses onglets), contrairement au chemin résolu,
# qui change à chaque release.
export FORGE_INVOKED_AS="${BASH_SOURCE[0]}"
# forge-host, lancé par SSH à chaque demande d'un écran, garde le code compilé de ses modules (le cache de
# compilation de Node) : le deuxième appel ne recompile pas. Le dossier est celui de l'utilisateur qui lance,
# en 0700, jamais un dossier partagé ; Node ne reprend une entrée que si le contenu du source est le même.
# Un dossier qu'on ne peut pas créer, qu'un autre possède ou que d'autres peuvent écrire ne coûte que le cache : le programme tourne sans.
if [ "$name" = "forge-host" ] && [ -z "${NODE_COMPILE_CACHE:-}" ] && [ -n "${HOME:-}" ]; then
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/agent-forge/node-compile"
  if (umask 077 && mkdir -p "$cache") 2>/dev/null && [ -d "$cache" ] && [ -w "$cache" ] && [ -O "$cache" ] \
     && [ -z "$(find "$cache" -maxdepth 0 -perm /022 2>/dev/null)" ]; then
    export NODE_COMPILE_CACHE="$cache"
  fi
fi
exec node "$dir/src/$name.ts" "$@"
