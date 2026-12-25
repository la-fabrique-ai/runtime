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

# What an executor's report can quote.
echo "prepare: xvfb $(dpkg-query -W -f='${Version}' xvfb)"
echo "prepare: Herdr App ${VERSION} under ${DEST}, link ${LINK}"
echo "prepare: done"
