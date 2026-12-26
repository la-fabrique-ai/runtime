// T-182 : ce que l'hôte garde des livraisons (le dernier sommet signé de chaque branche) ne s'écrit que par le canal de
// l'humain, sur l'hôte. Les deux canaux de l'orchestrateur n'ont aucun verbe qui l'écrive, le change ou le lise : celui du
// Pilote refuse `shipped` (la livraison), celui de l'humain n'accepte de `shipped` que ses champs (jamais `tips`) et n'a pas
// de verbe de lecture. Une voie d'entrée, un test (règle 1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import type { HostApi } from "../containers/control/src/orchestrator/host-client.ts";

const PRS = [{ subtask: "T-1.1", url: "https://github.com/o/web/pull/1" }];
const TIPS = [{ branch: "agent/T-1.1", tip: "a".repeat(40) }];

async function reviewed() {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-tips-base-")));
  const t = await tickets.createTicket({ title: "Paginate", description: "d", repositories: [{ name: "web", base: "main" }] });
  const s = await tickets.createSubtask({ ticket: t.id, repository: "web", position: 1, rank: 1, kind: "implementation", title: "A sub-task", text: "s1" });
  await tickets.setSubtaskStatus({ id: s.id, status: "done" });
  await tickets.setTicketStatus({ id: t.id, status: "human-review" });
  const d: ChannelDeps = { tickets, problems: () => [], log: () => {}, host: {} as unknown as HostApi };
  return { d, tickets };
}
const ask = (d: ChannelDeps, req: unknown) => handleChannel(d, JSON.stringify(req));
const human = (d: ChannelDeps, req: unknown) => handleChannel(d, JSON.stringify(req), "human");

test("the Pilot's channel cannot deliver a ticket, with tips or without, and has no verb that reads them", async () => {
  const { d, tickets } = await reviewed();
  for (const op of ["shipped", "shipped-tips", "shipped-tip", "tips"]) {
    const r = await ask(d, { op, id: "T-1", prs: PRS, tips: TIPS }) as { ok: boolean; code?: string };
    assert.deepEqual([r.ok, r.code], [false, "refused"], op);
  }
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "human-review");
});

test("the orchestrator's reserved channel takes no tips in a delivery, and has no verb that reads or writes them", async () => {
  const { d, tickets } = await reviewed();
  const r = await human(d, { op: "shipped", id: "T-1", prs: PRS, tips: TIPS }) as { ok: boolean; error: string };
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown field tips/);
  assert.equal((await tickets.getTicket({ id: "T-1" })).status, "human-review");
  for (const op of ["shipped-tips", "shipped-tip", "tips", "record-tip"]) {
    const x = await human(d, { op, id: "T-1", tips: TIPS }) as { ok: boolean; code?: string };
    assert.deepEqual([x.ok, x.code], [false, "refused"], op);
  }
});
