// L'aide montre les commandes de la machine où l'on est (décision 71) : le vrai
// programme de chaque côté, forge sur la machine de l'humain, forge-host sur l'hôte (décision 4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ENTRY = { laptop: resolve("workstation/src/forge.ts"), host: resolve("host/src/forge-host.ts") };

function forge(args: string[], side: "host" | "laptop") {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("HERDR_")));
  return spawnSync("node", [ENTRY[side], ...args], { encoding: "utf8", input: "", env });
}

// forge alone (plan de la petite CLI, tâche 5): at a terminal, the loop; without one, the short help. The
// terminal is script's pseudo-terminal (util-linux); the loop is seen by the error of its first step, the
// choice of the host, which reaches no host.
const SCRIPT = spawnSync("script", ["--version"], { encoding: "utf8" });
const PTY = SCRIPT.status === 0 && /util-linux/.test(SCRIPT.stdout);
function atTerminal(args: string[]) {
  const home = mkdtempSync(join(tmpdir(), "forge-tty-"));
  try {
    const line = [process.execPath, ENTRY.laptop, ...args].map((a) => `'${a}'`).join(" ");
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("HERDR_") && !k.startsWith("XDG_"))), FORGE_HOME: home };
    return spawnSync("script", ["-qec", line, "/dev/null"], { encoding: "utf8", input: "", env });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("forge alone runs the loop at a terminal, --host too", { skip: !PTY && "no util-linux script" }, () => {
  assert.match(atTerminal([]).stdout, /no forge host yet: run forge install/);
  assert.match(atTerminal(["--host", "forge-nope"]).stdout, /unknown host forge-nope/);
});

test("forge alone without a terminal prints the short help and exits 0", () => {
  const r = forge([], "laptop");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /forge help all/);
});

// The sentences of the wrong machine: one test per program.
test("forge, a host command: where it runs, and what does it from here", () => {
  const list = forge(["list"], "laptop");
  assert.equal(list.status, 1);
  assert.match(list.stderr, /forge list runs on the host/);
  const pack = forge(["upload-pack"], "laptop");
  assert.equal(pack.status, 1);
  assert.match(pack.stderr, /forge upload-pack runs on the host/);
});

test("forge-host, a command of the human's machine: it runs on the laptop", () => {
  const r = forge(["install"], "host");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /forge install runs on your laptop/);
});

// #240, lot 3: with --json, the diagnostic line.
test("fetch --json without a ticket: the diagnostic line, code usage", () => {
  const fetch = forge(["fetch", "--json"], "laptop");
  assert.equal(fetch.status, 1);
  assert.equal(JSON.parse(fetch.stderr.trim().split("\n").at(-1)!).error.code, "usage");
});

// Step 3 of forge rpc: with --json, a command on the protocol answers a wrong command line with a line of
// the protocol too, on stdout, and nothing on stderr; one that is not on the protocol keeps its diagnostic.
test("with --json, a command on the protocol refuses its command line by a protocol line, code usage", () => {
  const tickets = forge(["tickets", "--json", "--yes"], "laptop");
  assert.equal(tickets.status, 1);
  const line = JSON.parse(tickets.stdout);
  assert.deepEqual([line.v, line.ok, line.error.code], [1, false, "usage"]);
  assert.equal(tickets.stderr, "");
  const fetch = forge(["fetch", "--json"], "laptop");
  assert.equal(JSON.parse(fetch.stderr.trim().split("\n").at(-1)!).version, 1);
});

// Plan des sous-projets, tâche 5b.4 : a plain host's release has no contributor/. forge-host loads the relay
// command only when it is typed, and says where it runs. A copy of host/ and shared/, zod beside them.
test("on a host without contributor/, forge relay says it runs on the contributor's dev VM", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-host-release-"));
  try {
    for (const p of ["host/src", "shared/src"]) cpSync(resolve(p), join(dir, p), { recursive: true });
    cpSync(resolve("shared/package.json"), join(dir, "shared/package.json"));
    const zod = dirname(createRequire(resolve("shared/package.json")).resolve("zod/package.json"));
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(zod, join(dir, "node_modules", "zod"));
    const r = spawnSync("node", [join(dir, "host/src/forge-host.ts"), "relay", "read", "1"], { encoding: "utf8", input: "" });
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /forge relay runs on the contributor's dev VM/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
