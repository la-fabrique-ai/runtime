import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";

// T-154 : `onTop`, le champ optionnel que l'hôte pose sur le `done` d'un replacement (contrat entre l'hôte et l'orchestrateur).
async function events(list: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), "forge-ontop-"));
  const path = join(dir, "host.sock");
  const sockets: Socket[] = [];
  const server = createServer((s) => {
    sockets.push(s);
    s.on("data", () => s.write(JSON.stringify({ ok: true, events: list, last: 9 }) + "\n"));
    s.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(path, r));
  try {
    return await socketHost(path).events(0);
  } finally {
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
}
const done = (over: Record<string, unknown>) => ({ id: 3, kind: "done", executor: "e", ticket: "T-1", subtask: "T-1.2", branch: "agent/T-1.2", report: "r", mission: "rebase", qa: null, ...over });

test("a replacement's done carries onTop, a whole number, and nothing else reads it", async () => {
  assert.equal(((await events([done({ onTop: 0 })])).events[0] as { onTop?: number }).onTop, 0);
  assert.equal(((await events([done({ onTop: 2 })])).events[0] as { onTop?: number }).onTop, 2);
  assert.equal("onTop" in (await events([done({})])).events[0]!, false);
  assert.equal("onTop" in (await events([done({ onTop: 1, mission: "dev" })])).events[0]!, false);
  for (const bad of [-1, 1.5, "1", null]) await assert.rejects(events([done({ onTop: bad })]), HostError);
});
