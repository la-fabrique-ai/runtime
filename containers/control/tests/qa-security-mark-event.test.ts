// T-155 : l'orchestrateur relit la marque de sécurité d'un défaut et d'un constat que l'hôte lui envoie (règle 2) ; un rapport sans
// marque se lit comme avant, et une marque qui n'est pas « vrai » rend l'évènement invalide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";

async function withReply(reply: object, fn: (path: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "forge-security-"));
  const path = join(dir, "host.sock");
  const server = createServer((s) => {
    s.on("data", () => s.write(`${JSON.stringify(reply)}\n`));
    s.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(path, r));
  try {
    await fn(path);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const done = (qa: object) => ({ ok: true, last: 5, events: [{
  id: 5, kind: "done", executor: "e", ticket: "T-1", subtask: "T-1.2", branch: "agent/T-1.2", report: null, mission: "qa", qa,
}] });
const finding = { subtask: "T-1.1", file: "a.ts", line: 3, text: "fails" };
const review = (f: object) => ({ commit: "a".repeat(40), findings: [f], notRead: [], deduced: [] });
const qa = (defect: object, f: object = finding) => ({ verdict: "ko", defects: [defect], ran: [], prs: [], review: review(f) });

test("a defect and a finding keep their security mark when the host sends it, and read without it", async () => {
  const marked = qa({ subtask: "T-1.1", text: "leaks", reason: "unmet", security: true }, { ...finding, security: true });
  await withReply(done(marked), async (path) => {
    assert.deepEqual((await socketHost(path).events(0)).events[0], done(marked).events[0]);
  });
  const plain = qa({ subtask: null, text: "slow" });
  await withReply(done(plain), async (path) => {
    assert.deepEqual((await socketHost(path).events(0)).events[0], done(plain).events[0]);
  });
});

test("a mark that is not true makes the event invalid", async () => {
  for (const bad of [qa({ subtask: null, text: "x", security: false }), qa({ subtask: null, text: "x" }, { ...finding, security: "yes" })]) {
    await withReply(done(bad), async (path) => {
      await assert.rejects(socketHost(path).events(0), HostError);
    });
  }
});
