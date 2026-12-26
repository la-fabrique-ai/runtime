// T-183 : seul le canal de l'orchestrateur vers l'hôte écarte ou fait refaire un exécuteur. Règle 1 (une frontière de sécurité, une voie par
// entrée) : le Pilote et l'humain (les deux canaux de l'orchestrateur), un texte de ticket. L'API des containers (un agent) est dans
// host/tests/prepare-redo-lost.test.ts, qui tient le verbe `aside`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { lostAsideText, lostOf, lostText } from "../../../shared/src/ticket/lost.ts";

const AT = "2026-12-26T10:00:00.000Z";
const LOSS = { mission: "T-1.1", kind: "session-lost" as const, executor: "agent-executor-1", at: AT };

test("neither the Pilot's channel nor the human's has a verb that sets an executor aside or has it redone; nothing reaches the host", async () => {
  const calls: string[] = [];
  const host = { aside: async () => { calls.push("aside"); return "marked"; }, release: async () => { calls.push("release"); } } as unknown as HostApi;
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-aside-boundary-")));
  const d: ChannelDeps = { tickets, problems: () => [], log: () => {}, host };
  for (const op of ["aside", "redo", "set-aside", "executor-aside", "redo-executor", "remove-executor"]) {
    for (const verbs of ["pilot", "human"] as const) {
      const r = (await handleChannel(d, JSON.stringify({ op, to: "agent-executor-1", action: "redo", reason: "lost-twice", by: "x" }), verbs)) as { ok: boolean; error?: string };
      assert.equal(r.ok, false, `${verbs}: ${op}`);
      assert.match(r.error ?? "", /not a verb/);
    }
  }
  assert.deepEqual(calls, []);
});

test("a ticket text cannot set a loss aside: only a note of the orchestrator counts", async () => {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-aside-text-")));
  await tickets.createTicket({ title: "t", description: "d", repositories: [{ name: "web", base: "main" }] });
  await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", text: lostText(LOSS) });
  for (const author of ["pilot", "human", "agent-executor-1", "orchestrator-fake"]) {
    await tickets.addComment({ ticket: "T-1", author, kind: "note", text: lostAsideText(LOSS) });
  }
  assert.equal(lostOf((await tickets.listComments({ ticket: "T-1" })).comments).length, 1, "the loss still counts");
  await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", text: lostAsideText(LOSS) });
  assert.equal(lostOf((await tickets.listComments({ ticket: "T-1" })).comments).length, 0, "set aside by the orchestrator itself");
});
