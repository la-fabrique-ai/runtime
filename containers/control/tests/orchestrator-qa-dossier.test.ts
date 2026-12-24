// T-147 : le dossier d'une QA qui dit ok traverse l'orchestrateur : lu sur le fil, gardé dans le ticket, rendu dans le compte
// rendu de relecture ; un ko ne l'écrit pas, un ok sans pièce (un rapport d'avant) se passe comme avant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostError, socketHost } from "../src/orchestrator/host-client.ts";
import { dossierOf } from "../../../shared/src/ticket/dossier.ts";
import { reviewOf } from "../../../shared/src/ticket/review.ts";
import type { QaDossier } from "../../../shared/src/container-api/qa-dossier.ts";
import { inQa, turn } from "./orchestrator-tick-helpers.ts";

const D: QaDossier = {
  summary: "Adds a column in host/ and workstation/.",
  deliveryNotes: [{ kind: "variable", text: "Add FORGE_COLUMN_WIDTH." }],
  humanTests: [{ run: "forge tickets", expect: "a Width column" }],
  frameGap: "Nothing.",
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

test("the wire carries the four pieces of an ok report and refuses a piece of the wrong shape", async () => {
  const done = (qa: object) => ({ id: 5, kind: "done", executor: "e", ticket: "T-1", subtask: "T-1.2", branch: "agent/T-1.2", report: "r", mission: "qa", qa });
  const ok = done({ verdict: "ok", defects: [], ran: ["ran it"], prs: [], ...D });
  await onWire([ok], async (read) => assert.deepEqual(await read(), { events: [ok], last: 5 }));
  for (const bad of [{ deliveryNotes: [{ kind: "chore", text: "t" }] }, { humanTests: [{ run: "x" }] }, { summary: 3 }, { frameGap: ["x"] }]) {
    await onWire([done({ verdict: "ok", defects: [], ran: ["x"], prs: [], ...bad })], async (read) => assert.rejects(read(), HostError));
  }
});

test("an ok with its dossier keeps it in the ticket and the review report shows it; relu, nothing more is written", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [], ...D });
  await turn({ tickets, host, cursor });
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.deepEqual(dossierOf(comments), D);
  const text = reviewOf(comments)!.text;
  assert.match(text, /## Delivery notes\n\n- variable: Add FORGE_COLUMN_WIDTH\./);
  assert.ok(text.indexOf("## Delivery notes") < text.indexOf("## Summary of the ticket"));
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge dossier]")).length, 1);
});

test("an ok without pieces, and a ko, write no dossier", async () => {
  for (const given of [{ verdict: "ok" as const, defects: [] }, { verdict: "ko" as const, defects: [{ subtask: null, text: "slow" }] }]) {
    const { tickets, host, cursor } = await inQa();
    host.qaDone("a", given);
    await turn({ tickets, host, cursor });
    const { comments } = await tickets.listComments({ ticket: "T-2" });
    assert.equal(dossierOf(comments), null);
    assert.equal(comments.some((c) => c.text.startsWith("[forge dossier]")), false);
  }
});
