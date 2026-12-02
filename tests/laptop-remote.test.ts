import { test } from "node:test";
import assert from "node:assert/strict";
import { remoteAttach, remoteExec } from "../cli/lib/laptop/remote.ts";
import type { LaptopHost } from "../cli/lib/laptop/state.ts";
import { fakeContext } from "./lib/fake-context.ts";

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
import { readTickets } from "../cli/lib/laptop/reading.ts";
import { cmdRetry } from "../cli/lib/commands/retry.ts";
import { saveHost } from "../cli/lib/laptop/state.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OLD_USAGE = "Error: Usage: forge team converge\n       forge team status [--json] [--quick]\n       forge team assign <executor> <subtask>\n";

test("an older host's usage becomes one line naming forge update, for a reading and for retry", async () => {
  let said = "";
  const h: LaptopHost = { name: "forge-acme", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
  const ctx = fakeContext({ rules: [{ match: "'forge' 'team'", code: 1, stderr: OLD_USAGE }] });
  await assert.rejects(readTickets(ctx, h, []), (e: Error) =>
    /^forge-acme runs an older forge, which does not know forge team tickets-read: forge update --host forge-acme$/.test(e.message));
  const home = mkdtempSync(join(tmpdir(), "forge-remote-"));
  const before = process.env.FORGE_HOME;
  process.env.FORGE_HOME = home;
  try {
    saveHost(h);
    const retry = fakeContext({ rules: [{ match: "'forge' 'team'", code: 1, stderr: OLD_USAGE }] });
    const code = await cmdRetry(retry, "T-3", { host: "forge-acme" }).catch((e: Error) => { retry.err_lines.push(e.message); return 1; });
    assert.equal(code, 1);
    said = retry.err_lines.join("\n");
  } finally {
    if (before === undefined) delete process.env.FORGE_HOME; else process.env.FORGE_HOME = before;
    rmSync(home, { recursive: true, force: true });
  }
  assert.match(said, /forge update --host forge-acme/);
  assert.doesNotMatch(said, /Usage:|Error: Error:/);
});
