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
// A command line of the help: two spaces, the command.
const lists = (text: string, cmd: string) => new RegExp(`^ {2}${cmd}\\b`, "m").test(text);

test("on the human's machine the short help fits on one screen; forge help all lists every command", () => {
  for (const args of [[], ["--help"]]) {
    const r = forge(args, "laptop");
    assert.equal(r.status, 0);
    assert.ok(r.stdout.trimEnd().split("\n").length <= 20, r.stdout);
    for (const cmd of ["forge", "init", "start", "install", "update", "project", "tickets", "ticket", "briefs", "pilot", "fetch", "ship", "comments", "hosts"]) {
      assert.ok(lists(r.stdout, cmd), cmd);
    }
    for (const cmd of ["setup", "api serve", "team converge", "remove", "answer"]) assert.ok(!lists(r.stdout, cmd), cmd);
    assert.match(r.stdout, /^forge help all: every command$/m);
  }
  const all = forge(["help", "all"], "laptop");
  assert.equal(all.status, 0);
  for (const cmd of ["install", "update", "ship", "fetch", "remove", "destroy", "team up", "team assign", "tickets", "ticket", "agents", "pilot"]) {
    assert.ok(lists(all.stdout, cmd), cmd);
  }
  for (const cmd of ["setup", "api serve", "team converge", "upload-pack", "open"]) assert.ok(!lists(all.stdout, cmd), cmd);
  // The commands written for a screen are listed by forge help internal (step 3 of forge rpc).
  for (const cmd of ["prepare", "ticket new", "tell", "request-change", "approve", "pilot send", "pilot messages"]) assert.ok(!lists(all.stdout, cmd), cmd);
  assert.match(all.stdout, /^forge help host: the commands the host runs$/m);
  // A blank line only before a section's title: no gap left where a command was removed.
  assert.doesNotMatch(all.stdout, /\n\n {2}/);
});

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

test("forge alone without a terminal prints the short help and exits 0; forge help laptop names all", () => {
  const r = forge([], "laptop");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^forge help all: every command$/m);
  const laptop = forge(["help", "laptop"], "laptop");
  assert.notEqual(laptop.status, 0);
  assert.match(laptop.stderr, /forge help takes all, host or internal/);
});

test("on the host the help lists what a human runs there, not what forge calls", () => {
  const r = forge([], "host");
  assert.equal(r.status, 0);
  for (const cmd of ["setup", "team converge", "image build", "list"]) assert.ok(lists(r.stdout, cmd), cmd);
  for (const cmd of ["api serve", "install", "hc-exec"]) assert.ok(!lists(r.stdout, cmd), cmd);
  assert.match(r.stdout, /^forge help internal: the commands forge itself calls$/m);
});

// Decision 4: each program lists its own commands; asked for the other machine's, one line that says
// where they are.
test("each program's help names the other machine's in one line", () => {
  const laptop = forge(["help", "host"], "laptop");
  assert.equal(laptop.status, 0);
  assert.equal(laptop.stdout, "The host's commands: ssh <host> forge-host help\n");
  const host = forge(["help", "laptop"], "host");
  assert.equal(host.status, 0);
  assert.equal(host.stdout, "The computer's commands: forge help, in the agent-forge checkout\n");
  assert.equal(forge(["help", "host"], "host").stdout, forge([], "host").stdout);
});

test("forge help internal lists the commands forge itself calls on that machine", () => {
  const laptop = forge(["help", "internal"], "laptop");
  assert.equal(laptop.status, 0);
  for (const cmd of ["hc-via", "call", "team summary"]) assert.ok(lists(laptop.stdout, cmd), `laptop: ${cmd}`);
  // The gestures of a screen are gone (plan de la petite CLI, tâche 6): entries of the loop, or forge call.
  for (const cmd of ["prepare", "ticket new", "tell", "approve", "pilot send", "pilot messages"]) assert.ok(!lists(laptop.stdout, cmd), `laptop: ${cmd}`);
  for (const cmd of ["api serve", "hc-exec", "image commit", "setup"]) assert.ok(!lists(laptop.stdout, cmd), `laptop: ${cmd}`);
  const host = forge(["help", "internal"], "host");
  assert.equal(host.status, 0);
  for (const cmd of ["api serve", "notify", "upload-pack", "hc-exec", "image commit", "completion repos", "team for-repo", "relay publish"]) assert.ok(lists(host.stdout, cmd), `host: ${cmd}`);
  // The replaced forge team verbs are gone.
  for (const cmd of ["team tickets-read", "prepare", "pilot send", "setup"]) assert.ok(!lists(host.stdout, cmd), `host: ${cmd}`);
});

// The sentences of the wrong machine: one test per program.
test("forge, a host command: where it runs, and what does it from here", () => {
  const list = forge(["list"], "laptop");
  assert.equal(list.status, 1);
  assert.match(list.stderr, /^Error: forge list runs on the host \(nothing does it from here: ssh <host> forge-host list\)$/m);
  const pack = forge(["upload-pack"], "laptop");
  assert.equal(pack.status, 1);
  assert.match(pack.stderr, /^Error: forge upload-pack runs on the host \(forge fetch calls it from here\)$/m);
});

test("forge-host, a command of the human's machine: it runs on the laptop", () => {
  const r = forge(["install"], "host");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Error: forge install runs on your laptop, in the agent-forge checkout\.$/m);
});

// start, resume, finish et attach, du modèle d'avant les projets, n'ont plus de commande : aucun message
// ne les nomme comme s'ils existaient sur l'hôte (`start` est revenu, sur la machine de l'humain).
test("the commands of the pre-project model are unknown to both programs", () => {
  for (const side of ["laptop", "host"] as const) {
    for (const cmd of ["resume", "finish", "attach"]) {
      const r = forge([cmd], side);
      assert.equal(r.status, 1);
      assert.match(r.stderr, new RegExp(`^Error: unknown command '${cmd}'`, "m"), `${side}: ${cmd}`);
    }
  }
});

test("a host command typed on the human's machine says where it runs and what does it from here", () => {
  const r = forge(["setup"], "laptop");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Error: forge setup runs on the host \(.*forge install.*\)$/m);
});

// #240, lot 2 : forge hosts, --yes de forge preview, --json de forge fetch.
test("forge hosts is a laptop command; --yes goes with preview only; fetch --json needs a ticket", () => {
  assert.ok(lists(forge([], "laptop").stdout, "hosts"));
  const yes = forge(["tickets", "--yes"], "laptop");
  assert.equal(yes.status, 1);
  assert.match(yes.stderr, /^Error: --yes only goes with preview: forge preview <ticket> --yes$/m);
  const fetch = forge(["fetch", "--json"], "laptop");
  assert.equal(fetch.status, 1);
  // With --json, the diagnostic line (#240, lot 3).
  assert.deepEqual(JSON.parse(fetch.stderr.trim().split("\n").at(-1)!).error,
    { code: "usage", message: "forge fetch --json needs a ticket: forge fetch <ticket> --json" });
});

// Step 3 of forge rpc: with --json, a command on the protocol answers a wrong command line with a line of
// the protocol too, on stdout, and nothing on stderr; one that is not on the protocol keeps its diagnostic.
test("with --json, a command on the protocol refuses its command line by a protocol line, code usage", () => {
  const tickets = forge(["tickets", "--json", "--yes"], "laptop");
  assert.equal(tickets.status, 1);
  assert.deepEqual(JSON.parse(tickets.stdout), { v: 1, ok: false, error: { code: "usage", message: "--yes only goes with preview: forge preview <ticket> --yes" } });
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
