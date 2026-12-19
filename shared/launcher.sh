#!/bin/bash
# Le lanceur des programmes de forge (plan des sous-projets, tâche 3a.2) : `forge` et `forge-host` sont
# des liens vers ce fichier, qui lance le programme du nom du dernier lien, `<nom>.ts` à côté de lui.
#
# Le type-stripping de Node se déclenche sur l'extension .ts : un fichier nommé `forge` ne serait pas
# traité. Il n'existe qu'à partir de Node 24 : sans ce garde-fou, l'opérateur sur une version plus
# ancienne reçoit une SyntaxError brute sur les annotations de type, au lieu d'un message qui dit quoi
# faire.
#
# Le Node exécuté : celui embarqué à la racine (node/bin/node, posé par forge init dans un
# checkout), qui prime sur celui du PATH ; s'il y est mais n'est pas exécutable ou ne tourne pas,
# on refuse, sans repli sur le PATH. Sinon, celui du PATH.
set -e

# Un NODE_COMPILE_CACHE de l'environnement n'est jamais repris : il serait un dossier que le contrôle plus bas
# n'a pas vu. On le retire avant le premier appel de node (version, contrôle des dépendances), qui le
# lirait et y écrirait sinon.
unset NODE_COMPILE_CACHE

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
root="$(cd "$(dirname "$next")/.." && pwd)"

# Le Node embarqué à la racine (node/bin/node) prime sur celui du PATH. S'il y est mais n'est pas
# exécutable, ou ne tourne pas, refus : jamais de repli silencieux sur le PATH, et le message dit de
# retirer le dossier node/ (forge init le repose).
if [ -e "$root/node/bin/node" ]; then
  node_bin="$root/node/bin/node"
  embedded=1
  if [ ! -x "$node_bin" ]; then
    echo "$name: the embedded node $node_bin is not executable: remove the node/ folder (forge init poses it again)" >&2
    exit 1
  fi
else
  node_bin="$(command -v node 2>/dev/null)" || { echo "$name requires Node 24+ (node not found)" >&2; exit 1; }
  embedded=0
fi
version="$("$node_bin" -v 2>/dev/null)" || {
  if [ "$embedded" = 1 ]; then
    echo "$name: the embedded node $node_bin does not run: remove the node/ folder (forge init poses it again)" >&2
  else
    echo "$name requires Node 24+ ($node_bin does not run)" >&2
  fi
  exit 1
}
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
case "$name" in
  forge-relay) projects="" ;;
  forge) projects="shared workstation" ;;
  *) projects="shared" ;;
esac
# shellcheck disable=SC2086 # la liste des projets, un mot chacun
if [ -n "$projects" ] && ! "$node_bin" -e '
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
# Le contrôle est positif : le dossier et chacun de ses parents jusqu'à la racine doivent se lire par stat,
# appartenir à l'utilisateur ou à root, et n'être écrits ni par le groupe ni par les autres (sauf un parent
# à bit collant que root possède, comme /tmp ;
# le bit collant se lit par `test -k`, car le %Lp de stat BSD le perd). Tout ce qui ne se prouve pas sûr ne coûte que le cache : le
# programme tourne sans. Un NODE_COMPILE_CACHE de l'environnement n'est jamais repris tel quel : il serait
# un dossier que ce contrôle n'a pas vu.
cache_dir_safe() {
  local start dir info owner mode
  # le chemin réel : un lien dans la chaîne ne cache pas les parents de sa cible
  start="$(cd -P -- "$1" 2>/dev/null && pwd -P)" || return 1
  dir="$start"
  while :; do
    # stat GNU d'abord (sous BSD/macOS, -c est refusé), puis la forme BSD
    info="$(stat -c '%u %a' -- "$dir" 2>/dev/null || stat -f '%u %Lp' -- "$dir" 2>/dev/null)" || return 1
    owner="${info% *}"
    mode="${info#* }"
    case "$owner" in '' | *[!0-9]*) return 1 ;; esac
    case "$mode" in '' | *[!0-7]*) return 1 ;; esac
    [ "$owner" = "$(id -u)" ] || [ "$owner" = "0" ] || return 1
    if [ $((8#$mode & 8#022)) -ne 0 ]; then
      # écrit par d'autres : seul un parent collant de root (/tmp) est admis
      [ "$dir" != "$start" ] && [ "$owner" = "0" ] && [ -k "$dir" ] || return 1
    fi
    [ "$dir" = "/" ] && return 0
    dir="$(dirname -- "$dir")"
  done
}
if [ "$name" = "forge-host" ]; then
  if [ -n "${HOME:-}" ]; then
    cache="${XDG_CACHE_HOME:-$HOME/.cache}/agent-forge/node-compile"
    case "$cache" in
      /*)
        if (umask 077 && mkdir -p "$cache") 2>/dev/null && [ -d "$cache" ] && [ ! -L "$cache" ] \
           && [ -w "$cache" ] && [ -O "$cache" ] && cache_dir_safe "$cache"; then
          export NODE_COMPILE_CACHE="$cache"
        fi
        ;;
    esac
  fi
fi
exec "$node_bin" "$dir/src/$name.ts" "$@"
