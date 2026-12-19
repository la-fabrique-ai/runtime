#!/bin/bash
# Claude Code pre-bash hook
# Bloque les commandes dangereuses avant exécution et journalise toutes les commandes.
# Input: JSON via stdin avec .tool_input.command
# Regex en ERE POSIX (grep -E) uniquement — jamais grep -P/\s : portable
# entre BSD grep (tests sur macOS) et GNU grep (containers Ubuntu).

# Fail-closed : un hook qui ne peut pas lire sa commande la refuse. Sans jq,
# COMMAND restait vide, aucune règle ne correspondait et tout passait (image v2
# sans jq, constaté le 2026-10-17). FORGE_JQ est overridable pour les tests.
JQ="${FORGE_JQ:-jq}"
if ! command -v "$JQ" > /dev/null 2>&1; then
  echo "BLOCKED: jq introuvable, le hook ne peut pas lire la commande (fail-closed)." >&2
  exit 2
fi
INPUT=$(cat)
if ! COMMAND=$(printf '%s' "$INPUT" | "$JQ" -r '.tool_input.command // empty' 2> /dev/null); then
  echo "BLOCKED: entrée du hook illisible (JSON invalide), commande refusée (fail-closed)." >&2
  exit 2
fi

# Journal d'audit. Container : persistant dans /workspace (survit à la
# suppression du container côté host). Hôte sans /workspace (machine du mainteneur) :
# ~/.claude. FORGE_AUDIT_LOG est overridable (tests).
if [ -n "$FORGE_AUDIT_LOG" ]; then
  AUDIT_LOG="$FORGE_AUDIT_LOG"
elif [ -d /workspace ]; then
  AUDIT_LOG="/workspace/.claude/bash-audit.log"
else
  AUDIT_LOG="$HOME/.claude/bash-audit.log"
fi
mkdir -p "$(dirname "$AUDIT_LOG")" 2>/dev/null
printf '%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$COMMAND" >> "$AUDIT_LOG" 2>/dev/null

block() {
  printf '%s\tBLOCKED\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$COMMAND" >> "$AUDIT_LOG" 2>/dev/null
  echo "BLOCKED: $1" >&2
  exit 2
}

# Mode : "autonomous" (défaut) ou "supervised" (container forge). Un marqueur
# absent, vide ou inconnu (un ancien "contributor" compris) garde toutes les
# règles, comme autonomous. Le fichier marqueur est écrit une fois (forge
# start) ; FORGE_MODE_FILE est overridable pour les tests. Sans override :
# le chemin container s'il existe, sinon ~/.claude/forge-mode.
if [ -z "$FORGE_MODE_FILE" ]; then
  if [ -f /home/aiuser/.claude/forge-mode ]; then
    FORGE_MODE_FILE="/home/aiuser/.claude/forge-mode"
  else
    FORGE_MODE_FILE="$HOME/.claude/forge-mode"
  fi
fi
FORGE_MODE=$(cat "$FORGE_MODE_FILE" 2>/dev/null || echo autonomous)

# Lieu : "vm" dans une VM d'exécuteur, écrit par forge à sa création, à côté du
# marqueur de mode (FORGE_PLACE_FILE overridable pour les tests). La VM est
# l'isolation (noyau à part) : le passage root y est accordé par l'humain
# (T-25.3). Le test porte sur "vm" ET "supervised" exactement : un marqueur
# absent, vide ou inconnu garde la règle, comme dans un container.
FORGE_PLACE_FILE="${FORGE_PLACE_FILE:-$(dirname "$FORGE_MODE_FILE")/forge-place}"
FORGE_PLACE=$(cat "$FORGE_PLACE_FILE" 2>/dev/null || echo container)

# Règles git et gh (push, gh, checkout main, merge, rebase) : appliquées dans
# tous les modes sauf supervised. Dans un container supervisé, aucune
# credential n'existe et origin est un miroir en lecture seule : ces règles ne
# protègent rien, le contrôle est aux sorties (seules les branches agent/*
# sortent, forge ship les rejoue et les signe ; spec DX 5, décision 9). Le test
# porte sur "supervised" exactement : un marqueur absent, vide ou inconnu garde
# toutes les règles.
POLICE_GIT=1
if [ "$FORGE_MODE" = "supervised" ]; then
  POLICE_GIT=0
fi
if [ "$POLICE_GIT" = 1 ]; then

# Politique git push : default-deny.
# Seule forme autorisée : git push [-u] origin agent/<branche>
# (éventuellement comme segment d'une chaîne && ou ;).
# Le déclencheur tolère les options globales de git (-C, -c, --git-dir…)
# pour qu'elles ne contournent pas la politique ; la forme autorisée, elle,
# reste stricte (fail-closed : git -C … push est toujours bloqué).
# La vraie frontière est la branch protection sur main côté GitHub ; ce hook
# est de la défense en profondeur — un filtre regex ne peut pas tout attraper
# (variables, scripts intermédiaires, appels API via curl) et ne prétend pas le faire.
GIT_PUSH_RE='git[[:space:]]+(-[^[:space:]]+([[:space:]]+[^-][^[:space:]]*)?[[:space:]]+)*push([[:space:];&|]|$)'
if echo "$COMMAND" | grep -qE "$GIT_PUSH_RE"; then
  # Force push interdit (préserve l'historique de la branche agent)
  if echo "$COMMAND" | grep -qE 'git[[:space:]]+push[^;&|]*[[:space:]](-[A-Za-z]*f[A-Za-z]*|--force(-with-lease)?(=[^[:space:]]+)?)([[:space:]]|$)'; then
    block "git push --force non autorisé."
  fi
  # Suppression de branche distante interdite (--delete, -d, refspec :ref)
  if echo "$COMMAND" | grep -qE 'git[[:space:]]+push[^;&|]*[[:space:]](--delete|-[A-Za-z]*d[A-Za-z]*)([[:space:]]|$)' \
     || echo "$COMMAND" | grep -qE 'git[[:space:]]+push[^;&|]*[[:space:]][^[:space:]]*:'; then
    block "Suppression de branche distante / refspec non autorisée."
  fi
  # Default-deny : tout push qui n'est pas exactement origin agent/* est bloqué.
  # La commande est découpée en segments (;, &, |, retours à la ligne) et
  # CHAQUE segment contenant "git push" doit être de la forme autorisée —
  # sinon un push interdit pourrait se cacher derrière un push autorisé
  # (ex: git push origin agent/x && git push origin main).
  while IFS= read -r SEGMENT; do
    if printf '%s\n' "$SEGMENT" | grep -qE "$GIT_PUSH_RE"; then
      if ! printf '%s\n' "$SEGMENT" | grep -qE '^[[:space:]]*git[[:space:]]+push[[:space:]]+(-u[[:space:]]+)?origin[[:space:]]+agent/[A-Za-z0-9._/-]+[[:space:]]*$'; then
        block "git push autorisé uniquement vers origin agent/*."
      fi
    fi
  done <<< "$(printf '%s\n' "$COMMAND" | tr ';&|' '\n\n\n')"
fi

# gh (mode autonomous) : l'agent crée et met à jour des PRs, ne merge jamais,
# ne parle jamais à l'API brute, ne touche ni aux repos, ni aux alias, ni aux
# extensions, et ne lit jamais le token.
if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])gh[[:space:]]+pr[[:space:]]+(-[^[:space:]]+([[:space:]]+[^-][^[:space:]]*)?[[:space:]]+)*merge([[:space:];&|]|$)'; then
  block "gh pr merge non autorisé. La PR est revue et mergée par un humain."
fi
if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])gh[[:space:]]+alias([[:space:]]|$)'; then
  block "gh alias non autorisé."
fi
if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])gh[[:space:]]+ext(ension)?s?([[:space:]]|$)'; then
  block "gh extension non autorisé."
fi
if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])gh[[:space:]]+auth[[:space:]]+token([[:space:];&|]|$)'; then
  block "gh auth token non autorisé."
fi
if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])gh[[:space:]]+api([[:space:]]|$)'; then
  block "gh api non autorisé."
fi
if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])gh[[:space:]]+repo([[:space:]]|$)'; then
  block "gh repo non autorisé."
fi

# Bloquer le passage sur main/master
if echo "$COMMAND" | grep -qE 'git[[:space:]]+(checkout|switch)[[:space:]]+(main|master)'; then
  block "Passage sur main/master non autorisé. Rester sur la branche agent/*."
fi

# Politique git merge : default-deny, sauf "git merge origin/main" (avec ou
# sans --no-edit), qui sert uniquement à rafraîchir une branche agent/* avec
# les derniers changements de main avant de pousser. (origin/next, la branche
# longue de la v2, est retirée depuis la sortie de la v2 sur main.) Jamais
# l'inverse (merger une branche/PR vers main — ça reste "Ouvrir une PR à la
# place"), jamais une autre branche/commit arbitraire. Même découpage par segment que
# la politique git push, pour qu'un merge interdit ne se cache pas derrière
# un merge autorisé dans une commande chaînée.
if echo "$COMMAND" | grep -qE 'git[[:space:]]+merge([[:space:]]|$)'; then
  while IFS= read -r SEGMENT; do
    if printf '%s\n' "$SEGMENT" | grep -qE 'git[[:space:]]+merge([[:space:]]|$)'; then
      if ! printf '%s\n' "$SEGMENT" | grep -qE '^[[:space:]]*git[[:space:]]+merge([[:space:]]+--no-edit)?[[:space:]]+origin/main[[:space:]]*$'; then
        block "git merge autorisé uniquement sous la forme 'git merge origin/main' (rafraîchir depuis main, jamais l'inverse)."
      fi
    fi
  done <<< "$(printf '%s\n' "$COMMAND" | tr ';&|' '\n\n\n')"
fi

# Bloquer git rebase
if echo "$COMMAND" | grep -qE 'git[[:space:]]+rebase([[:space:]]|$)'; then
  block "git rebase non autorisé."
fi

fi # POLICE_GIT

# Bloquer le détournement des git hooks via git config
# Empêche: git config --global core.hooksPath /tmp
if echo "$COMMAND" | grep -qE 'git[[:space:]]+config.*core\.(hooksPath|fsmonitor|sshCommand)'; then
  block "Modification de core.hooksPath/fsmonitor/sshCommand non autorisée."
fi

# Suppression récursive forcée (rm -rf, -fr, -r -f, --recursive --force) : refusée,
# sauf quand chaque cible est strictement sous /tmp (le dossier temporaire de la
# mission, /tmp/forge-mission/<mission>, y est) ou sous le clone du dépôt
# (/workspace/<dépôt>), et jamais /tmp ni le clone eux-mêmes (T-77.4). Un exécuteur
# n'a rien à protéger hors de ces endroits, mais sans cette porte il ne peut pas
# vider ses propres dossiers. Règle de doute : tout ce que le hook ne sait pas
# vérifier est refusé (variable, substitution, guillemets, redirection, sous-shell,
# motif hors du dernier composant, chemin qui sort après `..` ou lien, programme
# autre que `rm` en tête de segment). Les autres règles ne changent pas.
# FORGE_TMP_ROOT et FORGE_WORKSPACE_ROOT ne sont surchargés que par les tests.
RM_TMP_ROOT="${FORGE_TMP_ROOT:-/tmp}"
RM_WORKSPACE_ROOT="${FORGE_WORKSPACE_ROOT:-/workspace}"
RM_CWD=$(printf '%s' "$INPUT" | "$JQ" -r '.cwd // empty' 2> /dev/null || true)

# realpath -m (GNU) : le chemin normalisé, ses liens résolus, même s'il n'existe
# pas. Sans lui (BSD), rien ne peut être vérifié : le hook refuse.
RM_REALPATH=""
for c in realpath grealpath; do
  if command -v "$c" > /dev/null 2>&1 && "$c" -m / > /dev/null 2>&1; then RM_REALPATH="$c"; break; fi
done

# Les endroits où la suppression passe (chemins résolus), calculés au premier besoin.
RM_ROOTS=()
rm_roots_init() {
  [ -n "$RM_REALPATH" ] || return 1
  local tmp ws top
  tmp=$("$RM_REALPATH" -m -- "$RM_TMP_ROOT") || return 1
  if [ "$tmp" != "/" ]; then RM_ROOTS+=("$tmp"); fi
  # Le clone : la racine git du dossier courant de la session, seulement si elle
  # est strictement sous l'espace de travail (jamais un dépôt posé ailleurs).
  if [ -n "$RM_CWD" ] && [ "${RM_CWD:0:1}" = "/" ] && ws=$("$RM_REALPATH" -m -- "$RM_WORKSPACE_ROOT"); then
    top=$(git -C "$RM_CWD" rev-parse --show-toplevel 2> /dev/null) || top=""
    if [ -n "$top" ] && top=$("$RM_REALPATH" -m -- "$top") && [ "$ws" != "/" ] && [[ "$top" == "$ws"/* ]]; then
      RM_ROOTS+=("$top")
    fi
  fi
  return 0
}

# Vrai si $1 (résolu) est strictement sous un des endroits ; avec $2=dir, égal ou
# sous l'un d'eux (le dossier d'un motif : /tmp/forge-* a /tmp pour dossier).
rm_in_roots() {
  local p="$1" mode="${2:-strict}" r
  for r in "${RM_ROOTS[@]}"; do
    if [[ "$p" == "$r"/* ]]; then return 0; fi
    if [ "$mode" = "dir" ] && [ "$p" = "$r" ]; then return 0; fi
  done
  return 1
}

# Une cible de rm. $2=1 : un chemin relatif est permis (le dossier courant est
# celui que le hook a lu : aucune commande avant n'a pu le changer).
rm_target_ok() {
  local t="$1" rel="$2" dir base
  [[ "$t" =~ ^[A-Za-z0-9._/+@:,*?-]+$ ]] || return 1
  if [ "${t:0:1}" != "/" ]; then
    [ "$rel" = 1 ] || return 1
    [ -n "$RM_CWD" ] && [ "${RM_CWD:0:1}" = "/" ] || return 1
    t="$RM_CWD/$t"
  fi
  while [ "${#t}" -gt 1 ] && [ "${t: -1}" = "/" ]; do t="${t%/}"; done
  base="${t##*/}"
  dir="${t%/*}"
  [ -n "$dir" ] || dir="/"
  [ -n "$base" ] && [ "$base" != "." ] && [ "$base" != ".." ] || return 1
  case "$dir" in *[*?]*) return 1 ;; esac
  case "$base" in
    *[*?]*)
      # Un motif : seulement dans le dernier composant, sous un dossier vérifié.
      dir=$("$RM_REALPATH" -m -- "$dir") || return 1
      rm_in_roots "$dir" dir
      ;;
    *)
      t=$("$RM_REALPATH" -m -- "$t") || return 1
      rm_in_roots "$t"
      ;;
  esac
}

rm_segment_ok() {
  local seg="$1" rel="$2" tok endopts=0 ntargets=0 tokens
  [[ "$seg" =~ ^[A-Za-z0-9._/+@:,*?[:space:]-]+$ ]] || return 1
  [ "${#RM_ROOTS[@]}" -gt 0 ] || return 1
  set -f
  IFS=$' \t' read -ra tokens <<< "$seg"
  set +f
  [ "${tokens[0]:-}" = "rm" ] || return 1
  for tok in "${tokens[@]:1}"; do
    [ -n "$tok" ] || continue
    if [ "$endopts" = 0 ] && [ "$tok" = "--" ]; then endopts=1; continue; fi
    if [ "$endopts" = 0 ] && [ "${tok:0:1}" = "-" ]; then
      [[ "$tok" =~ ^-[A-Za-z]+$ || "$tok" =~ ^--(recursive|force|verbose|dir|one-file-system|interactive=never)$ ]] || return 1
      continue
    fi
    rm_target_ok "$tok" "$rel" || return 1
    ntargets=$((ntargets + 1))
  done
  [ "$ntargets" -gt 0 ]
}

# Détection par ce que la commande fait, pas par son écriture : le segment est
# normalisé (guillemets et barres obliques inverses ôtés, continuation de ligne
# jointe) avant de chercher `rm` ; les drapeaux comptent aussi sous leurs
# abréviations de getopt (--r, --rec, --f, --fo). Un nom de commande que le hook
# ne lit pas (variable, substitution) avec de tels drapeaux est traité comme rm.
# Le segment n'est ensuite accepté que s'il passe rm_segment_ok, à la lettre.
RM_REC_RE='(^|[[:space:]])(-[A-Za-z]*[rR][A-Za-z]*|--r[a-z]*)([[:space:]]|$)'
RM_FORCE_RE='(^|[[:space:]])(-[A-Za-z]*f[A-Za-z]*|--f[a-z]*)([[:space:]]|$)'
RM_LEGACY_RE='rm[[:space:]]+.*(-[A-Za-z]*r[A-Za-z]*f|-[A-Za-z]*f[A-Za-z]*r)'
RM_SEG_INDEX=0
RM_INITED=0
RM_ACCEPTED=0
RM_OTHERS=()
# Un séparateur échappé (rm a\;b -rf x) coupe le segment sans couper la commande : la
# vieille règle, sur la commande entière, reste le filet. Elle ne s'apaise que si chaque segment passe.
RM_JOINED="${COMMAND//\\$'\n'/}"
RM_WHOLE_SUSPECT=0
if printf '%s\n' "$RM_JOINED" | grep -qE "$RM_LEGACY_RE" || { printf '%s\n' "$RM_JOINED" | grep -qE '(^|[^A-Za-z0-9_])rm([^A-Za-z0-9_]|$)' && printf '%s\n' "$RM_JOINED" | grep -qE -- '\\[;&|]'; }; then
  RM_WHOLE_SUSPECT=1
fi
# Un séparateur échappé (\| dans un motif de grep) ne sépare rien pour bash : il reste dans le
# mot. Le découpage le masque donc (\001) pour qu'un morceau de motif ne soit jamais lu comme
# un nom de commande. Le filet RM_WHOLE_SUSPECT ci-dessus couvre toujours un rm.
RM_SPLIT="$RM_JOINED"
for c in ';' '&' '|'; do RM_SPLIT="${RM_SPLIT//\\$c/$'\001'}"; done
while IFS= read -r SEGMENT; do
  case "$SEGMENT" in *[![:space:]]*) ;; *) continue ;; esac
  RM_SEG_INDEX=$((RM_SEG_INDEX + 1))
  NORM="${SEGMENT//[\\\'\"]/}"
  RM_TRIGGER=0
  # Le mot de commande : le premier qui n'est ni une affectation, ni un mot qui en lance un
  # autre, ni une accolade ou parenthèse de groupe. Un segment sans mot de commande
  # (`X=/tmp/dépôt`) ne lance rien. Une parenthèse collée (`(grep`) ouvre un sous-shell.
  FIRST=""
  set -f
  for w in $SEGMENT; do
    case "$w" in
      time | nice | env | exec | command | nohup | then | do | else | if | '!' | '{' | '}' | '(' | ')') continue ;;
    esac
    [[ "$w" =~ ^[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9._/+@:,-]*$ ]] && continue
    while [ "${w:0:1}" = "(" ]; do w="${w:1}"; done
    [ -n "$w" ] || continue
    FIRST="$w"
    break
  done
  set +f
  # Un mot de commande n'est « illisible » que s'il peut se développer en autre chose
  # (variable, substitution, accolades, motif, ~) : une parenthèse ou un guillemet resté
  # d'un motif coupé par un séparateur échappé (grep "a\|b(" -r) ne lance rien. Une
  # affectation `x=$(cmd …)` a pour mot de commande celui de la substitution.
  FNORM="${FIRST//[\\\'\"]/}"
  FNORM="${FNORM#[A-Za-z_]*=\$(}"
  # Lisible : un mot simple (éventuellement suivi de parenthèses, reste d'un motif coupé),
  # ou le test `[` / `[[`. Tout le reste (redirection, `x=$(` sans mot collé, développement)
  # est illisible.
  RM_READABLE=0
  if [[ "$FNORM" =~ ^[A-Za-z0-9._/+@:,=-]+[\(\)]*$ || "$FNORM" =~ ^\[\[?$ ]]; then RM_READABLE=1; fi
  # Seuls des programmes qui ne lancent pas d'autre commande, et dont un -r ou un rm cité
  # n'est pas une suppression, relâchent le doute sur la présence du mot rm : grep et ses
  # cousins, echo, printf, et git pour ses sous-commandes de lecture ou de message.
  RM_INERT=0
  case "$FNORM" in
    grep | egrep | fgrep | rg | ag | echo | printf) RM_INERT=1 ;;
    git)
      GSUB=""
      set -f
      for w in ${SEGMENT#*git}; do case "$w" in -*) ;; *) GSUB="$w"; break ;; esac; done
      set +f
      case "$GSUB" in commit | log | show | diff | grep | tag | notes | add | status | branch) RM_INERT=1 ;; esac
      ;;
  esac
  # Une substitution ou un remplacement de processus (`$(…)`, accents graves, `<(…)`, `>(…)`)
  # lance ce qu'elle contient, quel que soit le mot de commande extérieur : plus d'inertie.
  if printf '%s\n' "$SEGMENT" | grep -qE '[$]\(|`|[<>]\('; then RM_INERT=0; fi
  if printf '%s\n' "$NORM" | grep -qE "$RM_LEGACY_RE"; then
    RM_TRIGGER=1
  elif [ "$RM_INERT" = 0 ] && printf '%s\n' "$NORM" | grep -qE '(^|[^A-Za-z0-9_])rm([^A-Za-z0-9_]|$)' \
       && { printf '%s\n' "$NORM" | grep -qE "$RM_REC_RE" || printf '%s\n' "$NORM" | grep -qE '[][${}()`]'; }; then
    # rm récursif (avec ou sans -f : sans question de Claude Code, c'est la même suppression),
    # ou rm dont un argument se développe après coup (accolades, variable, $'…', substitution,
    # crochets) : ses drapeaux ne se lisent pas, donc le doute joue.
    RM_TRIGGER=1
  elif [ -n "$FIRST" ]; then
    # Aucun `rm` lisible. Le nom de la commande peut pourtant s'écrire autrement
    # (variable, substitution, $'\x72m', accolades…) : si le mot de commande ne se lit
    # pas tel quel, ou si le segment porte un échappement $'…' / $"…", et qu'un drapeau
    # récursif y paraît (collé ou non à ${IFS}), le hook le vérifie comme un rm, et le
    # refuse puisqu'il ne commence pas par `rm`.
    if printf '%s\n' "$NORM" | grep -qE -- '-[A-Za-z]*[rR]|--r' \
       && { [ "$RM_READABLE" = 0 ] || printf '%s\n' "$SEGMENT" | grep -qE "[$][\"']"; }; then
      RM_TRIGGER=1
    fi
  fi
  if [ "$RM_TRIGGER" = 1 ]; then
    if [ "$RM_INITED" = 0 ]; then rm_roots_init || true; RM_INITED=1; fi
    REL=0
    if [ "$RM_SEG_INDEX" = 1 ]; then REL=1; fi
    if ! rm_segment_ok "$SEGMENT" "$REL"; then
      block "rm -rf non autorisé hors de /tmp et du clone (cible invérifiable, ou hors de ces endroits)."
    fi
    RM_ACCEPTED=1
  else
    RM_OTHERS+=("$SEGMENT")
  fi
done <<< "$(printf '%s\n' "$RM_SPLIT" | tr ';&|' '\n\n\n')"
# Les cibles sont résolues à la lecture de la commande, avant son exécution : un autre
# segment (ln -s / /tmp/l && rm ... /tmp/l/etc) peut changer ce qu'elles désignent.
# Dans une commande qui porte un rm accepté, tout autre segment doit donc être un mot
# connu pour ne rien créer ni déplacer (liste fermée, caractères simples) ; le doute refuse.
if [ "$RM_ACCEPTED" = 1 ]; then
  for SEGMENT in "${RM_OTHERS[@]}"; do
    case "$SEGMENT" in *[![:space:]]*) ;; *) continue ;; esac
    read -r W _ <<< "$SEGMENT"
    if ! [[ "$SEGMENT" =~ ^[A-Za-z0-9._/+@:,*?[:space:]-]+$ ]] \
       || ! [[ "$W" =~ ^(cd|echo|true|false|ls|pwd|cat|sleep|test)$ ]]; then
      block "rm -rf non autorisé : un autre segment de la commande peut changer ce que la cible désigne (lien, déplacement)."
    fi
  done
fi
# Un séparateur échappé dans une commande qui porte rm : trop ambigu pour le découpage, refusé.
if [ "$RM_WHOLE_SUSPECT" = 1 ] && printf '%s\n' "$RM_JOINED" | grep -qE -- '\\[;&|]'; then
  block "rm -rf non autorisé : séparateur échappé dans une commande qui porte rm."
fi

# Bloquer sudo, sauf dans une VM d'exécuteur (voir "Lieu" plus haut). Le reste
# des règles (suppression récursive, docker, curl, git) s'y applique comme ailleurs.
if [ "$FORGE_PLACE" != "vm" ] || [ "$FORGE_MODE" != "supervised" ]; then
  if echo "$COMMAND" | grep -qE '(^|[[:space:]])sudo([[:space:]]|$)'; then
    block "sudo non autorisé."
  fi
fi

# Bloquer l'upload de données via curl/wget vers des hosts non autorisés
# Whitelist : github.com, api.anthropic.com, raw.githubusercontent.com
if echo "$COMMAND" | grep -qE '(curl|wget).*(-d[[:space:]]|--data|--upload-file|--post-data|--post-file)'; then
  if ! echo "$COMMAND" | grep -qE '(github\.com|api\.anthropic\.com|raw\.githubusercontent\.com)'; then
    block "Upload curl/wget vers host non autorisé."
  fi
fi

# Docker : défense en profondeur en plus du confinement par namespaces
# (nesting non-privilégié — security.privileged reste "false", voir
# docs/superpowers/specs/2026-07-17-agent-docker-support-design.md). Ces
# règles ne sont pas la frontière réelle, qui vient du namespacing ; elles
# évitent juste que le conteneur Docker imbriqué brouille la frontière avec
# le conteneur agent lui-même.
if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])docker[[:space:]].*--privileged([[:space:]]|=|$)'; then
  block "docker run --privileged non autorisé."
fi

if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])docker[[:space:]].*(--pid|--network|--net)(=|[[:space:]]+)host([[:space:]]|$)'; then
  block "docker --pid=host / --network=host non autorisé."
fi

# Bind-mounts hors /workspace : /etc, /home (clé de signature, credentials
# Claude), /root, /var, /usr, /boot, /proc, /sys, ou la racine entière.
if echo "$COMMAND" | grep -qE '(^|[[:space:];&|])docker[[:space:]].*(-v|--volume|--mount)[[:space:]=]+[^/[:space:]]*:?/(etc|home|root|var|usr|boot|proc|sys)([:/,[:space:]]|$)' \
   || echo "$COMMAND" | grep -qE '(^|[[:space:];&|])docker[[:space:]].*(-v|--volume|--mount)[[:space:]=]+[^/[:space:]]*:?/([:/,[:space:]]|$)'; then
  block "Bind-mount Docker hors /workspace non autorisé."
fi

exit 0
