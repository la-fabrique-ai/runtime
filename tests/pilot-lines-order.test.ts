// T-161.3 : l'ordre entre les lignes de forge. Une demande de dépôt qui attend passe avant tout avis (elle retient l'humain, un avis
// non) : tant qu'un ticket attend le Pilote, l'orchestrateur ne demande à l'hôte que la ligne de ce ticket ; la file des tickets
// vide, il lui laisse taper UN avis (`drain`). Une machine à états (raison 3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useHome } from "./lib/control-fixture.ts";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import type { HostApi, PilotAskRequest, PilotAsked } from "../containers/control/src/orchestrator/host-client.ts";
import { handleChannel } from "../containers/control/src/orchestrator/channel.ts";
import { pilotPass } from "../containers/control/src/orchestrator/pilot-line.ts";

useHome();
const REST: PilotAsked = { told: false, started: false, settling: false, state: "rest", restMs: 0, stuckMs: null };

function setup() {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-order-")), { now: () => new Date("2026-12-24T10:00:00Z") });
  const asked: PilotAskRequest[] = [];
  const host = { askPilot: async (req: PilotAskRequest) => { asked.push(req); return REST; } } as unknown as HostApi;
  return { tickets, asked, host };
}

test("a ticket that waits for a deposit is asked first and no notice is let through; with the queue empty the host may type one", async () => {
  const { tickets, asked, host } = setup();
  await pilotPass(tickets, host);
  assert.deepEqual(asked, [{ ticket: null, type: false, minRestMs: 0, drain: true }]);
  asked.length = 0;

  await tickets.createTicket({ title: "A", description: "d", repositories: [{ name: "web", base: "main" }] });
  await handleChannel({ tickets, problems: () => [], log: () => {}, host }, JSON.stringify({ op: "prepare", id: "T-1" }), "human");
  asked.length = 0;
  const r = await pilotPass(tickets, host);
  assert.equal(r.ticket, "T-1");
  assert.deepEqual(asked.map((a) => [a.ticket, a.type, a.drain === true]), [["T-1", true, false]]);
});
