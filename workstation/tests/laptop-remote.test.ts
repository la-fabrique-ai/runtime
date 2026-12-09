import { test } from "node:test";
import assert from "node:assert/strict";
import { remoteAttach, remoteExec } from "../src/services/host/remote.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const host: LaptopHost = {
  name: "forge-acme", kind: "remote", address: "203.0.113.10", port: 22, user: "forge",
  admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [],
};

test("remoteExec sends each argument to ssh as one quoted word", async () => {
  const ctx = fakeContext({ rules: [{ match: "ssh", stdout: "ok\n" }] });
  const r = await remoteExec(ctx, host, ["git", "config", "--global", "user.name", "Al O'Neil Jr"]);
  assert.equal(r.stdout, "ok\n");
  assert.deepEqual(ctx.calls[0], [
    "ssh", "-o", "BatchMode=yes", "-o", "ForwardAgent=no", "forge-acme", "--",
    `'git' 'config' '--global' 'user.name' 'Al O'\\''Neil Jr'`,
  ]);
});

test("remoteExec returns a non-zero exit code instead of throwing", async () => {
  const ctx = fakeContext({ rules: [{ match: "ssh", code: 1 }] });
  assert.equal((await remoteExec(ctx, host, ["test", "-e", "x"])).code, 1);
});

test("remoteAttach asks for a tty only when told to", async () => {
  const ctx = fakeContext({ attachCode: 3 });
  assert.equal(await remoteAttach(ctx, host, ["forge", "setup"]), 3);
  assert.deepEqual(ctx.attachCalls[0].argv, ["ssh", "-o", "ForwardAgent=no", "forge-acme", "--", "'forge' 'setup'"]);
  await remoteAttach(ctx, host, ["claude", "auth", "login"], true);
  assert.deepEqual(ctx.attachCalls[1].argv, ["ssh", "-o", "ForwardAgent=no", "-t", "forge-acme", "--", "'claude' 'auth' 'login'"]);
});

test("remoteExec feeds input on stdin, never in argv", async () => {
  const ctx = fakeContext({ rules: [{ match: "ssh" }] });
  await remoteExec(ctx, host, ["cat"], "secret\n");
  assert.deepEqual(ctx.execOptions[0], { input: "secret\n" });
  assert.ok(!ctx.calls[0].some((a) => a.includes("secret")));
  await remoteExec(ctx, host, ["cat"]);
  assert.equal(ctx.execOptions[1], undefined);
});

// #233 : un hôte plus ancien répond à un verbe qu'il ne connaît pas par son
// usage entier ; la machine de dev le dit en une ligne, avec forge update.

const OLD_USAGE = "Error: Usage: forge team converge\n       forge team status [--json] [--quick]\n       forge team assign <executor> <subtask>\n";

// The reads and the gestures go through forge rpc (the protocol says host-outdated itself); the forge team
// verbs that remain (forge fetch, ship, comments…) keep this one line.
test("an older host's usage becomes one line naming forge update, for a forge team verb that remains", async () => {
  const h: LaptopHost = { name: "forge-acme", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
  const ctx = fakeContext({ rules: [{ match: "'forge-host' 'team'", code: 1, stderr: OLD_USAGE }] });
  const r = await remoteExec(ctx, h, ["forge-host", "team", "ticket", "T-3"]);
  assert.equal(r.stderr, "forge-acme runs an older forge, which does not know forge team ticket: forge update --host forge-acme\n");
});

// A host from before forge-host (plan des sous-projets, tâche 3a.4): its shell finds no forge-host and
// exits 127. The workstation says to update the host, as for a forge team verb the host does not know.
const NOT_FOUND = "bash: line 1: forge-host: command not found\n";
const OUTDATED = "forge-acme runs an older forge, without forge-host: forge update --host forge-acme";

test("a host without forge-host: remoteExec's stderr is the update sentence", async () => {
  const h: LaptopHost = { ...host, name: "forge-acme" };
  const ctx = fakeContext({ rules: [{ match: "'forge-host' 'team'", code: 127, stderr: NOT_FOUND }] });
  const r = await remoteExec(ctx, h, ["forge-host", "team", "ticket", "T-3"]);
  assert.equal(r.code, 127);
  assert.equal(r.stderr, OUTDATED + "\n");
});

test("a host without forge-host: remoteAttach prints the update sentence after the shell's line", async () => {
  const h: LaptopHost = { ...host, name: "forge-acme" };
  const ctx = fakeContext({ attachRules: [{ match: "'forge-host' 'setup'", code: 127 }] });
  assert.equal(await remoteAttach(ctx, h, ["forge-host", "setup"]), 127);
  assert.deepEqual(ctx.err_lines, [OUTDATED]);
});
