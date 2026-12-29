// T-220 : le contrat du verbe `replace` (lecture) entre l'hôte et l'orchestrateur pour « fusionnée ? » (règle 2). `proof` ne part qu'à un
// hôte qui a annoncé la capacité ; le décodeur strict lit les deux formes neuves (`not-merged`, `unproven` avec une raison de la liste fermée)
// et refuse tout le reste.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";
import { MERGED_PROOF_CAPABILITY, UNPROVEN_REASONS } from "../../../shared/src/container-api/merged-proof.ts";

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

test("`proof` is sent only to a host that announced its capability: an older host is never sent a key it does not know", async () => {
  const old = await reads([status([]), { ok: true, kind: "no-object", onto: "a", commits: 1 }]);
  try {
    await old.host.status();
    await old.host.inBase(branch, { proof: true });
    assert.deepEqual(old.asked[1], { op: "replace", ...branch, check: true });
  } finally { await old.close(); }
  const fresh = await reads([status([MERGED_PROOF_CAPABILITY]), { ok: true, kind: "not-merged", onto: "a", teamAhead: true }, { ok: true, kind: "replaced", onto: "a", oldTip: "b", tip: "c", commits: 1 }]);
  try {
    await fresh.host.status();
    assert.deepEqual(await fresh.host.inBase(branch, { proof: true }), { kind: "not-merged", onto: "a", teamAhead: true });
    assert.deepEqual(fresh.asked[1], { op: "replace", ...branch, check: true, proof: true });
    // Sans demande, l'orchestrateur n'envoie rien de neuf, même après l'annonce.
    await fresh.host.inBase(branch);
    assert.deepEqual(fresh.asked[2], { op: "replace", ...branch, check: true });
  } finally { await fresh.close(); }
});

test("every reason of the closed list decodes; another reason, a missing field or an unknown key is refused", async () => {
  for (const reason of UNPROVEN_REASONS) {
    const w = await reads([{ ok: true, kind: "unproven", onto: "a", reason, detail: "why" }]);
    try { assert.deepEqual(await w.host.inBase(branch), { kind: "unproven", onto: "a", reason, detail: "why" }); } finally { await w.close(); }
  }
  for (const bad of [
    { kind: "unproven", onto: "a", reason: "because", detail: "why" }, { kind: "unproven", onto: "a", reason: "conflict" },
    { kind: "unproven", onto: "a", reason: "conflict", detail: "why", extra: 1 }, { kind: "not-merged", onto: "a" },
    { kind: "not-merged", onto: "a", teamAhead: "yes" },
  ]) {
    const w = await reads([{ ok: true, ...bad }]);
    try { await assert.rejects(w.host.inBase(branch), HostError); } finally { await w.close(); }
  }
});
