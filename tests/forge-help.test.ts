// L'aide montre les commandes de la machine où l'on est (décision 71) : le vrai
// binaire, sur chaque côté.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const ENTRY = resolve("cli/forge.ts");

function forge(args: string[], side: "host" | "laptop") {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("HERDR_")));
  return spawnSync("node", [ENTRY, ...args], { encoding: "utf8", input: "", env: { ...env, FORGE_SIDE: side } });
}
// A command line of the help: two spaces, the command.
const lists = (text: string, cmd: string) => new RegExp(`^ {2}${cmd}\\b`, "m").test(text);

test("on the human's machine the help lists the laptop's commands only", () => {
  for (const args of [[], ["--help"]]) {
    const r = forge(args, "laptop");
    assert.equal(r.status, 0);
    for (const cmd of ["install", "update", "ship", "fetch", "remove", "destroy", "team up"]) assert.ok(lists(r.stdout, cmd), cmd);
    for (const cmd of ["setup", "api serve", "team converge", "upload-pack", "open"]) assert.ok(!lists(r.stdout, cmd), cmd);
    // The commands written for a screen are listed by forge help internal (step 3 of forge rpc).
    for (const cmd of ["prepare", "ticket new", "tell", "request-change", "approve", "pilot send", "pilot messages"]) assert.ok(!lists(r.stdout, cmd), cmd);
    for (const cmd of ["tickets", "ticket", "answer", "retry", "cancel", "agents", "pilot"]) assert.ok(lists(r.stdout, cmd), cmd);
    assert.match(r.stdout, /^forge help host: the commands the host runs$/m);
    // A blank line only before a section's title: no gap left where a command was removed.
    assert.doesNotMatch(r.stdout, /\n\n {2}/);
  }
});

test("on the host the help lists what a human runs there, not what forge calls", () => {
  const r = forge([], "host");
  assert.equal(r.status, 0);
  for (const cmd of ["setup", "team converge", "image build", "list"]) assert.ok(lists(r.stdout, cmd), cmd);
  for (const cmd of ["api serve", "install", "hc-exec"]) assert.ok(!lists(r.stdout, cmd), cmd);
  assert.match(r.stdout, /^forge help internal: the commands forge itself calls$/m);
});

test("forge help internal and forge help host, on either side", () => {
  for (const side of ["laptop", "host"] as const) {
    const internal = forge(["help", "internal"], side);
    assert.equal(internal.status, 0);
    assert.ok(lists(internal.stdout, "api serve"), side);
    // The replaced forge team verbs are gone; the commands written for a screen are here.
    assert.ok(!lists(internal.stdout, "team tickets-read"), side);
    for (const cmd of ["prepare", "ticket new", "tell", "approve", "pilot send", "pilot messages"]) assert.ok(lists(internal.stdout, cmd), `${side}: ${cmd}`);
    assert.ok(!lists(internal.stdout, "setup"), side);
    const host = forge(["help", "host"], side);
    assert.equal(host.status, 0);
    assert.ok(lists(host.stdout, "setup"), side);
  }
});

test("a host command typed on the human's machine says where it runs and what does it from here", () => {
  const r = forge(["setup"], "laptop");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Error: forge setup runs on the host \(.*forge install.*\)$/m);
});

// #240, lot 2 : forge hosts, --yes de forge cancel, --json de forge fetch.
test("forge hosts is a laptop command; --yes goes with cancel and preview only; fetch --json needs a ticket", () => {
  assert.ok(lists(forge([], "laptop").stdout, "hosts"));
  const yes = forge(["tickets", "--yes"], "laptop");
  assert.equal(yes.status, 1);
  assert.match(yes.stderr, /^Error: --yes only goes with cancel and preview: forge cancel <ticket> --yes, forge preview <ticket> --yes$/m);
  const fetch = forge(["fetch", "--json"], "laptop");
  assert.equal(fetch.status, 1);
  // With --json, the diagnostic line (#240, lot 3).
  assert.deepEqual(JSON.parse(fetch.stderr.trim().split("\n").at(-1)!).error,
    { code: "usage", message: "forge fetch --json needs a ticket: forge fetch <ticket> --json" });
});

// Step 3 of forge rpc: with --json, a command on the protocol answers a wrong command line with a line of
// the protocol too, on stdout, and nothing on stderr; one that is not on the protocol keeps its diagnostic.
test("with --json, a command on the protocol refuses its command line by a protocol line, code usage", () => {
  const cancel = forge(["cancel", "T-3", "--json"], "laptop");
  assert.equal(cancel.status, 1);
  assert.deepEqual(JSON.parse(cancel.stdout), { v: 1, ok: false, error: { code: "usage", message: "forge cancel --json needs --yes: forge cancel <ticket> --yes --json" } });
  assert.equal(cancel.stderr, "");
  const fetch = forge(["fetch", "--json"], "laptop");
  assert.equal(JSON.parse(fetch.stderr.trim().split("\n").at(-1)!).version, 1);
});
