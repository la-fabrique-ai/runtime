// T-189 : le contrat de la lecture d'état entre l'hôte et l'orchestrateur pour le passage de CI (règle 2). Un côté plus ancien ne casse pas l'autre :
// `ci` ne se demande qu'à un hôte qui a annoncé la capacité, et se lit en champ optionnel du lecteur strict ; `redo` ne reçoit aucune valeur de plus.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";
import { CI_STATE_CAPABILITY } from "../../../shared/src/container-api/ci-state.ts";
import { REBUILD_CAPABILITY, REDO_STATES } from "../../../shared/src/container-api/rebuild.ts";

async function reads(replies: Record<string, unknown>[]) {
  const dir = mkdtempSync(join(tmpdir(), "forge-ci-state-"));
  const path = join(dir, "host.sock");
  const asked: Record<string, unknown>[] = [];
  const sockets: Socket[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    s.on("data", (b) => { asked.push(JSON.parse(String(b))); s.write(JSON.stringify(replies[Math.min(asked.length, replies.length) - 1]) + "\n"); });
    s.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(path, r));
  const host = socketHost(path);
  const close = async () => { sockets.forEach((s) => s.destroy()); await new Promise((r) => server.close(r)); rmSync(dir, { recursive: true, force: true }); };
  return { host, asked, close };
}
const row = (over: Record<string, unknown> = {}) => ({ name: "agent-executor-1", mission: null, session: "none", ...over });
const pass = { repository: "web", branch: "origin/main" };

test("`ci` is asked only once the host announced the capability, apart from `marks`: an older host is never sent a key it does not know", async () => {
  // Un hôte de T-184 : `marks` seulement, jamais `ci`.
  const t184 = await reads([{ ok: true, executors: [row()], capabilities: [REBUILD_CAPABILITY] }]);
  try {
    await t184.host.status();
    await t184.host.status();
    assert.deepEqual(t184.asked, [{ op: "status" }, { op: "status", marks: true }]);
  } finally { await t184.close(); }
  const newer = await reads([
    { ok: true, executors: [row()], capabilities: [REBUILD_CAPABILITY, CI_STATE_CAPABILITY] },
    { ok: true, executors: [row({ ci: pass })], capabilities: [REBUILD_CAPABILITY, CI_STATE_CAPABILITY] },
  ]);
  try {
    assert.equal((await newer.host.status())[0]!.ci, undefined, "the first read carries no field");
    const rows = await newer.host.status();
    assert.deepEqual(newer.asked, [{ op: "status" }, { op: "status", marks: true, ci: true }]);
    assert.deepEqual(rows[0]!.ci, pass);
  } finally { await newer.close(); }
});

test("a `ci` that is not a repository and a branch, or an unknown key beside it, is a refused read; `redo` took no new value", async () => {
  for (const bad of [{ ci: "origin/main" }, { ci: { repository: "web" } }, { ci: { repository: "web", branch: 1 } }, { ci: { repository: "web", branch: "b", extra: 1 } }, { ci: null }, { busy: pass }]) {
    const w = await reads([{ ok: true, executors: [row(bad)] }]);
    try { await assert.rejects(w.host.status(), HostError); } finally { await w.close(); }
  }
  assert.deepEqual([...REDO_STATES], ["marked", "rebuilding"]);
});
