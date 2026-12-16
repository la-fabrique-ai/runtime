#!/bin/bash
# Le relais forge-pipe : un port mal écrit est refusé sans connexion ; un bon
# port reçoit l'entrée et rend la réponse du service, sur 127.0.0.1.
set -e
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
trap 'rm -r "$TMP"' EXIT
# Hors du dépôt (son package.json dit module) : dans le container, le script est du CommonJS.
cp forge-pipe "$TMP/forge-pipe"
FAIL=0

for bad in 22 03000 70000 "3000;id" ""; do
  rc=0
  "$TMP/forge-pipe" "$bad" </dev/null >/dev/null 2>&1 || rc=$?
  if [ "$rc" -ne 2 ]; then echo "FAIL: le port '$bad' n'est pas refusé (rc=$rc)"; FAIL=1; fi
done

out=$(node -e '
const net = require("node:net"), { spawn } = require("node:child_process");
const srv = net.createServer((s) => s.on("data", (d) => s.end("echo:" + d))).listen(0, "127.0.0.1", () => {
  const c = spawn(process.argv[1], [String(srv.address().port)]);
  let out = ""; c.stdout.on("data", (d) => { out += d; });
  c.on("close", (code) => { process.stdout.write(out + "|" + code); srv.close(); });
  c.stdin.end("hi");
});' "$TMP/forge-pipe")
if [ "$out" != "echo:hi|0" ]; then echo "FAIL: le relais (sortie='$out')"; FAIL=1; fi

[ "$FAIL" -eq 0 ] && echo "forge-pipe: ok"
exit "$FAIL"
