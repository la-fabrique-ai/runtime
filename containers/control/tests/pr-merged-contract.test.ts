// T-239 : le contrat du verbe `replace` (lecture) pour une pull request fusionnée, entre l'hôte et l'orchestrateur (règle 2). `pr` et `linked`
// ne partent qu'à un hôte qui a annoncé `replace.pr-merged` (un hôte sans elle reçoit l'ancienne forme, sans clé de plus : son décodeur refuse
// les clés inconnues) ; le décodeur strict lit les deux formes neuves et refuse tout le reste.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";
import { MERGED_PROOF_CAPABILITY, PR_MERGED_CAPABILITY } from "../../../shared/src/container-api/merged-proof.ts";

async function reads(replies: Record<string, unknown>[]) {
  const dir = mkdtempSync(join(tmpdir(), "forge-merged-proof-"));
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
const branch = { repository: "web", branch: "agent/T-1.1", base: "origin/main" };
const status = (capabilities: string[]) => ({ ok: true, executors: [], capabilities });
const pr = { base: "main", merge: "a".repeat(40), tip: "b".repeat(40) };

test("`pr` and `linked` are sent only to a host that announced the capability: an older host gets the form it knows", async () => {
  const old = await reads([status([MERGED_PROOF_CAPABILITY]), { ok: true, kind: "no-object", onto: "a", commits: 1 }]);
  try {
    await old.host.status();
    await old.host.inBase(branch, { proof: true, linked: true, pr });
    assert.deepEqual(old.asked[1], { op: "replace", ...branch, check: true, proof: true });
  } finally { await old.close(); }
  const fresh = await reads([status([MERGED_PROOF_CAPABILITY, PR_MERGED_CAPABILITY]),
    { ok: true, kind: "unproven", onto: "a", reason: "pr-not-read", detail: "x" }, { ok: true, kind: "pr-merged", onto: "a", leftover: { count: 0, ids: [] } }]);
  try {
    await fresh.host.status();
    await fresh.host.inBase(branch, { proof: true, linked: true });
    assert.deepEqual(fresh.asked[1], { op: "replace", ...branch, check: true, proof: true, linked: true });
    await fresh.host.inBase(branch, { pr });
    assert.deepEqual(fresh.asked[2], { op: "replace", ...branch, check: true, pr });
  } finally { await fresh.close(); }
});

test("the two new answers decode; a malformed leftover, a long id list or an unknown key is refused", async () => {
  const merged = { kind: "pr-merged", onto: "a", leftover: { count: 2, ids: ["c".repeat(12), "d".repeat(12)] } };
  for (const good of [merged, { kind: "pr-other-base", base: "release", onto: "main" }]) {
    const w = await reads([{ ok: true, ...good }]);
    try { assert.deepEqual(await w.host.inBase(branch), good); } finally { await w.close(); }
  }
  for (const bad of [
    { ...merged, leftover: { count: -1, ids: [] } }, { ...merged, leftover: { count: 1, ids: ["not-short-id"] } },
    { ...merged, leftover: { count: 11, ids: Array(11).fill("c".repeat(12)) } }, { ...merged, extra: 1 },
    { kind: "pr-other-base", base: "release" },
  ]) {
    const w = await reads([{ ok: true, ...bad }]);
    try { await assert.rejects(w.host.inBase(branch), HostError); } finally { await w.close(); }
  }
});
