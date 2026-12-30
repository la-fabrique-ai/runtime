#!/bin/bash
# Le lanceur forge-agent donne à sa session le proxy de la machine (T-250) : il le lit dans le fichier que
# forge écrit en root, quel que soit l'environnement du programme qui le lance (un core hc relancé par le
# système au démarrage de la machine n'a pas celui de l'instance). Protège : une session reçoit le proxy
# sans l'avoir hérité ; un fichier de l'agent (.env du rôle) ne le change pas ; sortie ouverte (fichier
# absent) : aucune variable ; fichier inutilisable : le lanceur s'arrête sans lancer l'agent ; le fichier
# est du texte, jamais exécuté, et ne pose que la liste fermée.
set -e
umask 022
cd "$(dirname "$0")/.."
LAUNCHER="$PWD/forge-agent"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
export FORGE_HOME_DIR="$TMP/home"
mkdir "$TMP/bin"
# Un faux claude : montre ce qu'il a reçu.
cat > "$TMP/bin/claude" <<'FAKE'
#!/bin/bash
echo "claude|$HTTPS_PROXY|$http_proxy|$NO_PROXY|$NODE_USE_ENV_PROXY|$MAVEN_ARGS|$OTHER|$CLAUDE_CODE_OAUTH_TOKEN"
FAKE
chmod +x "$TMP/bin/claude"
printf 'tok-123\n' > "$TMP/token"

# Ce que forge écrit (strict.ts, profileScript(instanceEnv(plan))), le propriétaire de test valant « root ».
GOOD="$TMP/proxy.sh"
cat > "$GOOD" <<'FILE'
export HTTP_PROXY='http://10.77.0.2:3128'
export HTTPS_PROXY='http://10.77.0.2:3128'
export http_proxy='http://10.77.0.2:3128'
export https_proxy='http://10.77.0.2:3128'
export NO_PROXY='localhost,127.0.0.1,::1'
export no_proxy='localhost,127.0.0.1,::1'
export NODE_USE_ENV_PROXY='1'
export MAVEN_ARGS='-gs /etc/forge/maven-settings.xml'
FILE
chmod 644 "$GOOD"
WANT='claude|http://10.77.0.2:3128|http://10.77.0.2:3128|localhost,127.0.0.1,::1|1|-gs /etc/forge/maven-settings.xml||tok-123'

FAIL=0
# Le lanceur d'une session, sans aucune variable de proxy héritée (le core que le système a lancé).
run() { # <fichier de proxy> [variables…]
  local file="$1"; shift
  env -i PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" FORGE_ENV_FILE="$TMP/noenv" \
    FORGE_PROXY_FILE="$file" FORGE_PROXY_OWNER_UID="$(id -u)" "$@" bash "$LAUNCHER" --forge-task agent-x-a 2>&1
}
check() { # <nom> <attendu> <obtenu>
  if [ "$2" != "$3" ]; then echo "FAIL: $1 (attendu='$2', obtenu='$3')"; FAIL=1; fi
}
refused() { # <nom> <fichier> : le lanceur s'arrête avant claude et le dit
  local rc=0 out
  out=$(run "$2") || rc=$?
  if [ "$rc" -eq 0 ] || printf '%s' "$out" | grep -q '^claude|' || ! printf '%s' "$out" | grep -q 'proxy'; then
    echo "FAIL: $1 : le lanceur doit s'arrêter sans claude (rc=$rc, sortie='$out')"; FAIL=1
  fi
}

check "une session sans proxy hérité le reçoit du fichier de root" "$WANT" "$(run "$GOOD")"

# Sortie ouverte : pas de fichier, aucune variable.
check "fichier absent : aucune variable" 'claude|||||||tok-123' "$(run "$TMP/absent")"

# Un .env du rôle qui poserait un proxy ne change pas celui de la session (le fichier de root passe en dernier).
printf 'HTTPS_PROXY=http://6.6.6.6:1\nhttp_proxy=http://6.6.6.6:1\nOTHER=kept\n' > "$TMP/env"
out=$(env -i PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" FORGE_ENV_FILE="$TMP/env" FORGE_PROXY_FILE="$GOOD" \
  FORGE_PROXY_OWNER_UID="$(id -u)" bash "$LAUNCHER" --forge-task agent-x-a 2>&1)
check "le .env du rôle ne change pas le proxy" "${WANT%||tok-123}|kept|tok-123" "$out"

# Une valeur est du texte : jamais exécutée ; hors de la liste, rien n'est exporté.
{ cat "$GOOD"; printf "export OTHER='x'\nexport PATH='/evil'\n"; } > "$TMP/extra.sh"
check "seules les variables de la liste sont posées" "$WANT" "$(run "$TMP/extra.sh")"
sed "s|http://10.77.0.2:3128|\$(touch $TMP/probe)|" "$GOOD" > "$TMP/subst.sh"
refused "une valeur \$(…) n'a pas la forme d'un proxy" "$TMP/subst.sh"
if [ -e "$TMP/probe" ]; then echo "FAIL: une valeur du fichier a été exécutée"; FAIL=1; fi

# Mal formé : le lanceur s'arrête.
sed "s|http://10.77.0.2:3128|http://proxy.example:3128|" "$GOOD" > "$TMP/host.sh"; refused "un nom de machine n'est pas une adresse IPv4" "$TMP/host.sh"
sed "s|:3128|:99999|" "$GOOD" > "$TMP/port.sh"; refused "un port hors de 65535" "$TMP/port.sh"
sed "s|NODE_USE_ENV_PROXY='1'|NODE_USE_ENV_PROXY='0'|" "$GOOD" > "$TMP/node.sh"; refused "NODE_USE_ENV_PROXY a une valeur fixe" "$TMP/node.sh"
sed "s|localhost,127.0.0.1,::1|localhost|" "$GOOD" > "$TMP/no.sh"; refused "NO_PROXY est la liste de boucle locale" "$TMP/no.sh"
printf 'not a line\n' > "$TMP/junk.sh"; refused "une ligne qui n'est pas export CLE='VALEUR'" "$TMP/junk.sh"
printf "export NO_PROXY='localhost,127.0.0.1,::1'\n" > "$TMP/noproxy.sh"; refused "un fichier sans HTTPS_PROXY" "$TMP/noproxy.sh"
: > "$TMP/empty.sh"; chmod 644 "$TMP/empty.sh"; refused "un fichier vide" "$TMP/empty.sh"

# Lien, répertoire, modifiable par d'autres, autre propriétaire.
ln -s "$GOOD" "$TMP/link.sh"; refused "un lien symbolique" "$TMP/link.sh"
mkdir "$TMP/dir.sh"; refused "ce qui n'est pas un fichier ordinaire" "$TMP/dir.sh"
cp "$GOOD" "$TMP/gw.sh"; chmod 664 "$TMP/gw.sh"; refused "un fichier modifiable par le groupe" "$TMP/gw.sh"
cp "$GOOD" "$TMP/ow.sh"; chmod 646 "$TMP/ow.sh"; refused "un fichier modifiable par tous" "$TMP/ow.sh"
rc=0
out=$(env -i PATH="$TMP/bin:$PATH" FORGE_TOKEN_FILE="$TMP/token" FORGE_ENV_FILE="$TMP/noenv" FORGE_PROXY_FILE="$GOOD" \
  FORGE_PROXY_OWNER_UID="$(( $(id -u) + 1 ))" bash "$LAUNCHER" --forge-task agent-x-a 2>&1) || rc=$?
if [ "$rc" -eq 0 ] || printf '%s' "$out" | grep -q '^claude|'; then echo "FAIL: un fichier qui n'est pas à root doit arrêter le lanceur"; FAIL=1; fi
if [ "$(id -u)" -ne 0 ]; then
  cp "$GOOD" "$TMP/unreadable.sh"; chmod 000 "$TMP/unreadable.sh"
  rc=0; out=$(run "$TMP/unreadable.sh") || rc=$?
  if [ "$rc" -eq 0 ] || printf '%s' "$out" | grep -q '^claude|'; then echo "FAIL: un fichier illisible doit arrêter le lanceur"; FAIL=1; fi
fi

if [ "$FAIL" -eq 0 ]; then echo "PASS: forge-agent proxy"; fi
exit "$FAIL"
