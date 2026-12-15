import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeConnection, ensureConnection } from "../src/services/host/connection.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const host = (name: string): LaptopHost => ({
  name, kind: "remote", address: "203.0.113.10", port: 22, user: "forge", admin: "ubuntu", adminKey: "/k", exposure: "public", done: ["vm"],
});

// ssh -O check fails until the master was opened by an -fN; the open is slow, as a touch is.
function scripted() {
  const ctx = fakeContext();
  let master = false;
  const opens: string[][] = [];
  ctx.exec = async (argv) => {
    ctx.calls.push(argv);
    if (argv.includes("-fN")) {
      opens.push(argv);
      await new Promise((r) => setTimeout(r, 50));
      master = true;
      return { code: 0, stdout: "", stderr: "" };
    }
    return { code: argv.includes("check") && !master ? 255 : 0, stdout: "", stderr: "" };
  };
  return { ctx, opens };
}

function withSshDir<T>(fn: () => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "forge-conn-"));
  const old = process.env.FORGE_SSH_DIR;
  process.env.FORGE_SSH_DIR = dir;
  return fn().finally(() => {
    if (old === undefined) delete process.env.FORGE_SSH_DIR; else process.env.FORGE_SSH_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  });
}

// Rule 3: two opens at once leave one connection, and it is opened without the agent (rule 1).
test("two concurrent opens of the shared connection open one, without the agent", () => withSshDir(async () => {
  const { ctx, opens } = scripted();
  await Promise.all([ensureConnection(ctx, host("h-concurrent")), ensureConnection(ctx, host("h-concurrent"))]);
  assert.equal(opens.length, 1);
  assert.ok(opens[0].includes("ForwardAgent=no") && !opens[0].includes("-A"), opens[0].join(" "));
  assert.ok(opens[0].includes("ControlMaster=yes"));
}));

// Another forge process holds the lock: this one waits, then finds the master there and opens nothing.
test("an open waits for another process's lock, then reuses its master", () => withSshDir(async () => {
  const { ctx, opens } = scripted();
  const lock = join(process.env.FORGE_SSH_DIR!, "forge-cm", "h-lock.lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "pid"), String(process.pid));
  const done = ensureConnection(ctx, host("h-lock"));
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(opens.length, 0);
  // The other process opened the master, then let go of the lock.
  ctx.exec = async (argv) => ({ code: 0, stdout: "", stderr: "" + argv.length });
  rmSync(lock, { recursive: true });
  await done;
  assert.equal(opens.length, 0);
}));

test("a lock left by a process that died does not block the open", () => withSshDir(async () => {
  const { ctx, opens } = scripted();
  const lock = join(process.env.FORGE_SSH_DIR!, "forge-cm", "h-dead.lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "pid"), "2147483646");
  await ensureConnection(ctx, host("h-dead"));
  assert.equal(opens.length, 1);
}));

test("closing asks ssh to exit the master of the alias", async () => {
  const ctx = fakeContext();
  await closeConnection(ctx, host("h-close"));
  assert.deepEqual(ctx.calls[0], ["ssh", "-O", "exit", "h-close"]);
});
