// T-156 : la visite guidée d'une QA qui dit ok traverse l'orchestrateur : lue sur le fil (une autre forme est refusée), gardée dans le
// ticket par une note à marqueur, rejouée sans doublon ; un ko ne l'écrit pas, un ok sans visite (un rapport d'avant) se passe comme avant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";
import { tourOf } from "../../../shared/src/ticket/tour.ts";
import type { QaTour } from "../../../shared/src/container-api/qa-tour.ts";
import { inQa, turn } from "./orchestrator-tick-helpers.ts";

const TOUR: QaTour = {
  commit: "a".repeat(40), complete: false,
  steps: [{ title: "Rights", text: "It changes who may ship.", files: [{ path: "a.ts", ranges: [{ from: 3, to: 9 }] }], sensitivity: "high", reason: "a critical file", subtasks: ["T-2.1"] }],
};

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
  try {
    await fn(() => socketHost(path).events(0));
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the wire carries the walkthrough of an ok report, and refuses one of the wrong shape", async () => {
  const done = (qa: object) => ({ id: 5, kind: "done", executor: "e", ticket: "T-1", subtask: "T-1.2", branch: "agent/T-1.2", report: "r", mission: "qa", qa });
  const ok = done({ verdict: "ok", defects: [], ran: ["ran it"], prs: [], tour: TOUR });
  await onWire([ok], async (read) => assert.deepEqual(await read(), { events: [ok], last: 5 }));
  const without = done({ verdict: "ok", defects: [], ran: ["ran it"], prs: [] });
  await onWire([without], async (read) => assert.deepEqual(await read(), { events: [without], last: 5 }));
  for (const bad of [{ ...TOUR, steps: [{ ...TOUR.steps[0], sensitivity: "critical" }] }, { ...TOUR, extra: 1 }, { ...TOUR, complete: "no" }, "tour"]) {
    await onWire([done({ verdict: "ok", defects: [], ran: ["x"], prs: [], tour: bad })], async (read) => assert.rejects(read(), HostError));
  }
});

test("an ok with its walkthrough keeps it in the ticket, once, and the ticket moves on whatever its mark", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [], tour: TOUR });
  await turn({ tickets, host, cursor });
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.deepEqual(tourOf(comments), TOUR);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge tour]")).length, 1);
});

test("an ok without a walkthrough, and a ko, write none", async () => {
  for (const given of [{ verdict: "ok" as const, defects: [] }, { verdict: "ko" as const, defects: [{ subtask: null, text: "slow" }] }]) {
    const { tickets, host, cursor } = await inQa();
    host.qaDone("a", given);
    await turn({ tickets, host, cursor });
    const { comments } = await tickets.listComments({ ticket: "T-2" });
    assert.equal(tourOf(comments), null);
    assert.equal(comments.some((c) => c.text.startsWith("[forge tour]")), false);
  }
});
