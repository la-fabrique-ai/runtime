import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ansibleSshEnv, closeAdminConnections, ensureAdminConnection, keyOnCard } from "../src/services/host/admin-connection.ts";
import { adminControlPath, adminSsh, answered, HostUnreachable } from "../src/services/host/remote.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";

const host = (name: string, kind: LaptopHost["kind"] = "remote"): LaptopHost => ({
  name, kind, address: "203.0.113.10", port: 22, user: "forge", admin: "ubuntu", adminKey: "/k", exposure: "public", done: ["vm"],
});

function withSshDir<T>(fn: () => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "forge-adm-"));
  const old = process.env.FORGE_SSH_DIR;
  process.env.FORGE_SSH_DIR = dir;
  return fn().finally(() => {
    if (old === undefined) delete process.env.FORGE_SSH_DIR; else process.env.FORGE_SSH_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  });
}

// Rule 3: the playbook, the admin's calls and the relay step all ask for the connection: it opens once.
test("the admin connection opens once however many ask, without the agent", () => withSshDir(async () => {
  const ctx = fakeContext();
  let master = false;
  const opens: string[][] = [];
  ctx.exec = async (argv) => {
    ctx.calls.push(argv);
    if (argv.includes("-fN")) { opens.push(argv); await new Promise((r) => setTimeout(r, 30)); master = true; return { code: 0, stdout: "", stderr: "" }; }
    return { code: argv.includes("check") && !master ? 255 : 0, stdout: "", stderr: "" };
  };
  const h = host("adm-once");
  await Promise.all([ensureAdminConnection(ctx, h, h.address), ensureAdminConnection(ctx, h, h.address)]);
  await ensureAdminConnection(ctx, h, h.address);
  assert.equal(opens.length, 1);
  assert.ok(opens[0].includes("ForwardAgent=no") && opens[0].includes("ControlMaster=yes"), opens[0].join(" "));
  await closeAdminConnections(ctx);
  // Closed at the end: ssh is asked to exit the master it opened (rule 4's neighbour: nothing is left open).
  assert.ok(ctx.calls.some((c) => c.includes("exit") && c.at(-1) === "ubuntu@203.0.113.10"));
}));

// Rule 1: Ansible gets the socket from the environment (the inventory is written once and does not know it),
// and the admin's own ssh calls reuse it once it is there, never with the agent.
test("ansible and the admin's calls use the socket forge opened; the agent is never forwarded to the admin", () => withSshDir(async () => {
  const h = host("adm-env");
  const control = adminControlPath(h, h.address);
  assert.match(ansibleSshEnv(h, h.address).ANSIBLE_SSH_ARGS, new RegExp(`ControlPath=${control.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(ansibleSshEnv(h, h.address).ANSIBLE_SSH_ARGS, /-o ForwardAgent=no/);
  assert.deepEqual(ansibleSshEnv(host("lima", "lima"), "127.0.0.1"), {});
  assert.ok(adminSsh(h, h.address).includes("ForwardAgent=no"));
  assert.ok(adminSsh(host("adm-env2", "lima"), "127.0.0.1").includes("ForwardAgent=no"));
}));

test("a key whose comment says cardno is on a card", () => {
  assert.ok(keyOnCard("ssh-ed25519 AAAA cardno:000612345678"));
  assert.ok(!keyOnCard("ssh-ed25519 AAAA me@laptop"));
});

// Rule 6: "agent refused operation" is the key saying no (PIN not entered, touch missed), exit 255 like an
// unreachable host: it must not come out as "does not answer".
test("agent refused operation is not an unreachable host", async () => {
  const refused = { code: 255, stdout: "", stderr: "sign_and_send_pubkey: signing failed for ED25519 \"k\" from agent: agent refused operation\n" };
  assert.throws(() => answered({ name: "h" }, refused), (e: Error) => !(e instanceof HostUnreachable) && /agent refused operation/.test(e.message));
  assert.throws(() => answered({ name: "h" }, { code: 255, stdout: "", stderr: "Connection timed out" }), HostUnreachable);
});

test("opening a master the agent refuses says so, not that the host does not answer", () => withSshDir(async () => {
  const ctx = fakeContext();
  ctx.exec = async (argv) => argv.includes("-fN")
    ? { code: 255, stdout: "", stderr: "sign_and_send_pubkey: signing failed: agent refused operation\n" }
    : { code: 255, stdout: "", stderr: "" };
  await assert.rejects(ensureAdminConnection(ctx, host("adm-refused"), "203.0.113.10"),
    (e: Error) => !(e instanceof HostUnreachable) && /agent refused operation/.test(e.message));
}));

// Rule 6 (forge install and update open this connection; a port 22 the firewall drops said nothing of it).
test("an admin open that times out says the firewall may block this address, on a public host only", () => withSshDir(async () => {
  const ctx = fakeContext();
  ctx.exec = async (argv) => argv.includes("-fN")
    ? { code: 255, stdout: "", stderr: "ssh: connect to host h port 22: Operation timed out\n" }
    : { code: 255, stdout: "", stderr: "" };
  await assert.rejects(ensureAdminConnection(ctx, { ...host("adm-ban-pub"), exposure: "public" }, "203.0.113.10"), /firewall may be blocking/);
  await assert.rejects(ensureAdminConnection(ctx, { ...host("adm-ban-lan"), exposure: "lan" }, "203.0.113.11"), (e: Error) => !/firewall/.test(e.message));
}));
