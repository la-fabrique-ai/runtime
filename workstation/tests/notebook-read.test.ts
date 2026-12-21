// La lecture du carnet (T-113), avec un faux hôte : la capacité d'abord (un hôte ancien dit de lancer forge update --host et rien
// n'est demandé), puis la forme de ce que l'hôte rend, vérifiée avant d'être montrée.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readNotebook } from "../src/services/host/reading.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { requests } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-notebook-read-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const line = (data: unknown) => `${JSON.stringify({ v: 1, ok: true, data })}\n`;
const hello = (capabilities: string[]): ExecRule => ({ match: "'forge-host' 'rpc'", input: '"verb":"hello"', stdout: line({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities }) });
const ENTRY = { id: "qa-1-0", ticket: "T-1", event: "1", at: "2026-12-21T10:00:00.000Z", kind: "vulnerability", files: ["a.ts"], title: "Old hole", text: "Detail.", urgent: true, author: "qa" };
const notebook = (data: unknown): ExecRule => ({ match: "'forge-host' 'rpc'", input: '"verb":"notebook.read"', stdout: line(data) });
const asked = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).filter((r) => r.verb === "notebook.read").length;

test("a host without the capability says to update it, and the notebook is not asked", async () => {
  const ctx = fakeContext({ rules: [hello(["ticket.merged"]), notebook({ entries: [], truncated: false })] });
  await assert.rejects(() => readNotebook(ctx, host), /forge update --host/);
  assert.equal(asked(ctx), 0);
});

test("a host that has it answers the entries as they are, urgent flag included", async () => {
  const ctx = fakeContext({ rules: [hello(["notebook.read"]), notebook({ entries: [ENTRY], truncated: false })] });
  const { reply } = await readNotebook(ctx, host);
  assert.deepEqual(reply, { entries: [ENTRY], truncated: false });
});

test("an answer that is not the form of the notebook is refused", async () => {
  const ctx = fakeContext({ rules: [hello(["notebook.read"]), notebook({ entries: [{ ...ENTRY, urgent: "yes" }], truncated: false })] });
  await assert.rejects(() => readNotebook(ctx, host));
});
