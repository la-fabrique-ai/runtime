#!/bin/sh
# The preparation script of this project's executors (docs/executors.md, "The preparation script").
# Sent by a human with `forge project prepare send .runtime/prepare`; forge never reads it from the repository.
# Played as root in each executor when it is created, before any secret and before any agent.
#
# What it installs, so that the capture of the console works (workstation/console/shot.sh):
#   1. xvfb: the virtual display (an apt package, about 30 MB with its dependencies);
#   2. Herdr App, at a fixed version, checked against its SHA-256, under /opt/herdr-app,
#      with a link /usr/local/bin/herdr-app (in the PATH of every account).
#
# What it initialises, so that the test of the host's installation works (host/ansible/tests/vm-test.sh,
# which launches one nested VM):
#   3. the executor's own Incus, when the image carries one: a storage pool, a bridge on a range Incus
#      picks itself among the free ones, and the agent's account in the incus-admin group. Nothing of
#      the forge is installed in the executor: the playbook only ever runs inside the nested VM.
#      An agent that initialised this by hand cut its executor's network (26 December 2026): the
#      step checks that the machine still goes out by the same way, and undoes itself when it does not.
#
# What it does not do, on purpose:
#   - it does not run the vendor's installer (curl | sh): it takes the archive itself, at an address
#     and a fingerprint written here; the installer takes "the latest version" and can run a second
#     installer with no fingerprint;
#   - it does not install herdr-core: the executors' image carries it already;
#   - it reads and runs nothing under /workspace (clones written by agents can be there).
#
# A new version: change VERSION and the two fingerprints (https://releases.herdr.dev/app/latest.json
# gives them), then send the folder again. The executors are redone.
# The fingerprints protect against bytes that change after they were written here, not against the person
# or the agent who wrote them: whoever reviews a change of VERSION, of a fingerprint or of the address
# reads the fingerprints again from the vendor, on their own, before merging it.
set -eu

VERSION="0.1.21"
SHA256_X86_64="bcd5055b2309268cdd9e7fa4b6ddfa3e3abc5c6ffb133dcbe61cea44a4a51d35"
SHA256_AARCH64="cf5f607729cbd2a67142ceeadfb0806cef07c7367e4e87dc3800e53efb8bbfa2"

DEST="/opt/herdr-app"
LINK="/usr/local/bin/herdr-app"

# Preconditions: root, and the programs the script needs.
[ "$(id -u)" = 0 ] || { echo "prepare: must run as root" >&2; exit 1; }
for program in apt-get curl tar sha256sum; do
  command -v "$program" >/dev/null 2>&1 || { echo "prepare: $program is missing" >&2; exit 1; }
done

case "$(uname -m)" in
  x86_64 | amd64) arch="x86_64"; want="$SHA256_X86_64" ;;
  arm64 | aarch64) arch="aarch64"; want="$SHA256_AARCH64" ;;
  *) echo "prepare: no Herdr App for $(uname -m)" >&2; exit 1 ;;
esac

# 1. The virtual display. No question asked (the script's input is closed).
echo "prepare: installing xvfb"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q --no-install-recommends xvfb xauth
command -v xvfb-run >/dev/null 2>&1 || { echo "prepare: xvfb-run is absent after the install" >&2; exit 1; }

# 2. Herdr App: the archive of the fixed version, refused when its fingerprint is not the one written here.
url="https://releases.herdr.dev/app/${VERSION}/herdr-app-linux-${arch}.tar.gz"
tmp="$(mktemp -d)"
trap 'rm -r -f "$tmp"' EXIT

echo "prepare: downloading Herdr App ${VERSION} (${arch})"
# HTTPS only, redirects included, and a bound on the size (300 MiB).
curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 --max-time 300 --max-filesize 314572800 \
  -o "$tmp/app.tar.gz" "$url"
got="$(sha256sum "$tmp/app.tar.gz" | cut -d' ' -f1)"
if [ "$got" != "$want" ]; then
  echo "prepare: unexpected fingerprint for $url" >&2
  echo "prepare: expected $want" >&2
  echo "prepare: received $got" >&2
  exit 1
fi

# The archive holds a folder herdr-app/ with the program herdr-app. Nothing is kept of its owner
# or of its special rights: everything belongs to root, readable by all.
mkdir "$tmp/out"
tar -xzf "$tmp/app.tar.gz" -C "$tmp/out" --no-same-owner --no-same-permissions
# A link in place of the folder or of the program would make the steps below act elsewhere: refused.
if [ -L "$tmp/out/herdr-app" ] || [ ! -d "$tmp/out/herdr-app" ] || [ -L "$tmp/out/herdr-app/herdr-app" ]; then
  echo "prepare: the archive does not have the expected shape (herdr-app/ is not a plain folder)" >&2; exit 1
fi
[ -f "$tmp/out/herdr-app/herdr-app" ] || { echo "prepare: the archive does not have the expected shape (herdr-app/herdr-app)" >&2; exit 1; }

# The place is root's own (/opt): a previous install of this script is replaced whole.
rm -r -f "$DEST"
mv "$tmp/out/herdr-app" "$DEST"
chown -R root:root "$DEST"
chmod -R u=rwX,go=rX "$DEST"
chmod 755 "$DEST/herdr-app"
ln -sfn "$DEST/herdr-app" "$LINK"

# 3. The executor's own Incus, for the nested VM of host/ansible/tests/vm-test.sh.
# Skipped when the image has no Incus or no KVM (a container executor): the script is not what installs them.
AGENT_USER="aiuser"
if ! command -v incus >/dev/null 2>&1 || [ ! -e /dev/kvm ]; then
  echo "prepare: Incus not initialised (no incus or no /dev/kvm here)"
elif [ -n "$(timeout 60 incus storage list -f csv </dev/null 2>/dev/null)" ]; then
  echo "prepare: Incus already initialised, left as it is"
else
  command -v ip >/dev/null 2>&1 || { echo "prepare: ip is missing" >&2; exit 1; }
  # The way out before the change: the default route (its gateway and its interface).
  route_before="$(ip -4 route show default)"
  [ -n "$route_before" ] || { echo "prepare: no default route before Incus is initialised" >&2; exit 1; }
  gateway="$(printf '%s\n' "$route_before" | sed -n 's/^default via \([0-9.]*\) .*/\1/p' | head -n 1)"
  [ -n "$gateway" ] || { echo "prepare: the default route names no gateway" >&2; exit 1; }
  # The interface the gateway is reached by ("lo" would mean the machine holds the gateway's address itself).
  way_to() { ip -4 route get "$1" | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -n 1; }
  via_before="$(way_to "$gateway")"
  echo "prepare: initialising Incus"
  # An Incus that does not answer or refuses the settings does not put the executor out of service
  # (the other missions do not need it): it is said, and the check of the way out below still runs.
  incus_ready=1
  timeout 120 incus admin waitready --timeout 90 </dev/null || incus_ready=0
  # No address is written here: "auto" lets Incus take a range that nothing on the machine uses.
  # No IPv6, a plain folder as storage: the nested VM is thrown away with its test.
  [ "$incus_ready" = 0 ] || timeout 120 incus admin init --preseed <<'PRESEED' || incus_ready=0
networks:
  - name: incusbr0
    type: bridge
    config:
      ipv4.address: auto
      ipv4.nat: "true"
      ipv6.address: none
storage_pools:
  - name: default
    driver: dir
profiles:
  - name: default
    devices:
      root:
        path: /
        pool: default
        type: disk
      eth0:
        name: eth0
        network: incusbr0
        type: nic
PRESEED
  # A cut client does not stop the daemon: wait until it rests before reading what it did.
  timeout 120 incus admin waitready --timeout 90 </dev/null || true
  # The machine must still go out the way it did: same default route, the gateway reached through
  # the same interface as before (not the new bridge, and not "lo": a bridge holding the gateway's
  # own address answers in its place, which is what cut an executor on 26 December 2026), and the
  # gateway's address held by no interface of the machine. Otherwise the bridge is removed and the
  # preparation fails: an executor without its way out loses every mission.
  route_after="$(ip -4 route show default)"
  via_after="$(way_to "$gateway")"
  if [ "$route_after" != "$route_before" ] || [ "$via_after" != "$via_before" ] || [ "$via_after" = "lo" ] \
    || ip -4 -o addr show | grep -q " inet $gateway/"; then
    timeout 60 incus profile device remove default eth0 </dev/null >/dev/null 2>&1 || true
    timeout 60 incus network delete incusbr0 </dev/null >/dev/null 2>&1 || true
    echo "prepare: Incus's bridge changed the way out of the machine; it was removed" >&2
    exit 1
  fi
  if [ "$incus_ready" = 0 ]; then
    echo "prepare: Incus could not be initialised; the executor is served without it"
  else
    # The agent's account reaches Incus by its group (it is already root in a VM executor: this
    # gives it nothing more). A session opened by the host does not log in, so it may not hold the
    # group: the agent runs its command under it, `sg incus-admin -c '<command>'`.
    if id "$AGENT_USER" >/dev/null 2>&1 && getent group incus-admin >/dev/null 2>&1; then
      usermod -aG incus-admin "$AGENT_USER" || echo "prepare: $AGENT_USER could not be added to incus-admin"
    fi
    echo "prepare: Incus initialised, bridge incusbr0 on $(timeout 20 incus network get incusbr0 ipv4.address </dev/null)"
    echo "prepare: run Incus as $AGENT_USER with: sg incus-admin -c '<command>'"
  fi
fi

# What an executor's report can quote.
echo "prepare: xvfb $(dpkg-query -W -f='${Version}' xvfb)"
echo "prepare: Herdr App ${VERSION} under ${DEST}, link ${LINK}"
echo "prepare: done"
