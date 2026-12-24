// T-148 : les lignes « ce que la QA a vérifié » traversent le fil de l'hôte, la forme seule ; une forme autre est refusée.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";

async function onWire(events: unknown[], fn: (read: () => Promise<unknown>) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "forge-host-"));
  const path = join(dir, "host.sock");
  const sockets: Socket[] = [];
  const server: Server = createServer((s) => {
    sockets.push(s);
    s.on("data", () => s.write(`${JSON.stringify({ ok: true, events, last: 5 })}\n`));
    s.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(path, r));
  try { await fn(() => socketHost(path).events(0)); } finally {
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the wire carries the verification lines of a report, and refuses a line of the wrong shape", async () => {
  const done = (qa: object) => ({ id: 5, kind: "done", executor: "e", ticket: "T-1", subtask: "T-1.2", branch: "agent/T-1.2", report: "r", mission: "qa", qa });
  const line = { text: "pnpm test", result: "pass", commit: "a".repeat(40), covers: "repo" };
  const ko = (extra: object) => done({ verdict: "ko", defects: [{ subtask: null, text: "x" }], ran: [], prs: [], ...extra });
  for (const verified of [[line], [{ ...line, covers: ["src/a.ts"] }]]) {
    const e = ko({ verified });
    await onWire([e], async (read) => assert.deepEqual(await read(), { events: [e], last: 5 }));
  }
  for (const bad of [{ verified: "x" }, { verified: [{ ...line, covers: 3 }] }, { verified: [{ ...line, extra: 1 }] }]) {
    await onWire([ko(bad)], async (read) => assert.rejects(read(), HostError));
  }
});
