// T-244 : l'objectif et le sujet court qu'une QA dépose traversent le fil de l'hôte (la forme seule), sont gardés dans le ticket par
// l'orchestrateur, la dernière QA l'emportant ; un rapport d'avant, sans eux, n'écrit rien.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";
import { prHeadOf } from "../../../shared/src/ticket/pr-head.ts";
import { inQa, turn } from "./orchestrator-tick-helpers.ts";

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

test("the wire carries the goal and the topic of a report, and refuses one that is not a text", async () => {
  const done = (qa: object) => ({ id: 5, kind: "done", executor: "e", ticket: "T-1", subtask: "T-1.2", branch: "agent/T-1.2", report: "r", mission: "qa", qa });
  const ok = done({ verdict: "ok", defects: [], ran: ["ran it"], prs: [], goal: "It does the thing.", topic: "The thing" });
  await onWire([ok], async (read) => assert.deepEqual(await read(), { events: [ok], last: 5 }));
  await onWire([done({ verdict: "ok", defects: [], ran: ["x"], prs: [], topic: 3 })], async (read) => assert.rejects(read(), HostError));
});

test("the orchestrator keeps them in a note of the ticket, and a replayed event writes nothing twice", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [], goal: "First goal.", topic: "First" });
  await turn({ tickets, host, cursor });
  const notes = async () => (await tickets.listComments({ ticket: "T-2" })).comments;
  assert.deepEqual(prHeadOf(await notes()), { goal: "First goal.", topic: "First" });
  // Replayed: the same event writes nothing twice.
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await notes()).filter((c) => c.text.startsWith("[forge pr-head]")).length, 1);
});

test("a report of before, without goal or topic, writes no note", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [] });
  await turn({ tickets, host, cursor });
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.equal(comments.some((c) => c.text.startsWith("[forge pr-head]")), false);
  assert.deepEqual(prHeadOf(comments), {});
});
