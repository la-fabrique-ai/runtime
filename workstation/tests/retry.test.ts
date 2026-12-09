// `forge retry <ticket>` (première installation, plan 1, tâche 3) : sur la
// machine de l'humain, par l'hôte, par le canal réservé de l'orchestrateur.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runWithDiagnostic } from "../src/ui/diagnostic.ts";
import { cmdRetry } from "../src/commands/ticket/workflow/retry.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcFails } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-retry-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};

test("forge retry asks the host to forget the ticket's waits, and says whether one was waiting", async () => {
  const retried = (id: string, cleared: number) => rpcAnswers("ticket.retry", { ticket: id, already: cleared === 0, phase: null, wake: false, pilot: null, cleared, warnings: [] });
  const ctx = fakeContext({ rules: [retried("T-2", 1)] });
  assert.equal(await cmdRetry(ctx, "T-2", { host: "forge-local" }), 0);
  assert.deepEqual(ctx.out_lines, ["T-2: the orchestrator tries again at its next turn."]);
  assert.deepEqual(requests(ctx)[0], { v: 1, verb: "ticket.retry", params: { id: "T-2" } });
  const none = fakeContext({ rules: [retried("T-3", 0)] });
  assert.equal(await cmdRetry(none, "T-3", { host: "forge-local" }), 0);
  assert.deepEqual(none.out_lines, ["T-3: nothing was waiting."]);
  const down = fakeContext({ rules: [rpcFails("ticket.retry", 255, "ssh: connect to host: Connection refused")] });
  assert.equal(await runWithDiagnostic(down, false, (c) => cmdRetry(c, "T-2", { host: "forge-local" })), 2);
  assert.deepEqual(down.out_lines, []);
});

// Relecture de la PR 226, point 3 : ticket omis et hôte injoignable, la sortie 2, comme avec un ticket.
test("forge retry without a ticket, the host down: exit 2 and nothing on stdout", async () => {
  const down = fakeContext({ rules: [{ match: "'forge-host' 'rpc'", code: 255, stderr: "ssh: connect to host: Connection refused" }] });
  assert.equal(await cmdRetry(down, undefined, { host: "forge-local" }), 2);
  assert.deepEqual(down.out_lines, []);
  assert.ok(down.err_lines.some((l) => l.includes("Connection refused")), down.err_lines.join("\n"));
});
