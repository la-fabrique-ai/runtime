// La pause et la reprise d'un ticket par le protocole (T-151), côté hôte : les verbes et leurs paramètres (règle 2), l'offre dans
// `actions` selon l'état, et l'avis au Pilote (jamais de lancement, un échec ne défait pas le geste, jamais d'avertissement
// `pilot-not-told` que la console prendrait pour un ordre de relancer le Pilote). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { queuedNotices } from "../src/services/sessions/pilot-queue.ts";
import { pausedLine, resumedLine } from "../src/workstation-api/ticket-workflow.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";

useHome();

const reading = (status: string, parked: unknown = null) =>
  ({ ticket: { status }, parked, subtasks: [], requests: [], comments: [], problems: [], preparation: null }) as unknown as Parameters<typeof actionsOf>[0];
const offered = (status: string, parked: unknown = null) => actionsOf(reading(status, parked)).map((a) => a.verb).filter((v) => v === "ticket.pause" || v === "ticket.resume");
const cfg = { repositories: { web: {} } } as unknown as ProjectConfig;
// T-161.3 : la ligne n'est plus tapée par le geste, elle entre dans la file des lignes ; `typed` : ce qui est parti vers hc.
const typed = (ctx: { calls: string[][] }) => ctx.calls.filter((c) => c.join(" ").includes("-- hc send --json agent")).map((c) => c[c.length - 1]);
const sent = (_ctx: unknown) => queuedNotices();
const STAMP = { by: "alice", at: "2026-12-23T10:00:00.000Z" };

test("the two verbs take an id only, as writes, and the host has a handler for each", () => {
  for (const v of ["ticket.pause", "ticket.resume"] as const) {
    assert.equal(VERBS[v].kind, "write");
    assert.equal(VERBS[v].params.safeParse({ id: "T-1" }).success, true);
    assert.equal(VERBS[v].params.safeParse({ id: "T-1", extra: 1 }).success, false);
    assert.equal(VERBS[v].params.safeParse({}).success, false);
    assert.ok(HANDLERS[v], v);
  }
});

test("the pause is offered to an open ticket not paused, the resume to a paused one, nothing to a finished ticket", () => {
  for (const status of ["todo", "spec", "dev", "qa", "human-review", "pr-review"]) {
    assert.deepEqual(offered(status), ["ticket.pause"], status);
    assert.deepEqual(offered(status, STAMP), ["ticket.resume"], `${status} paused`);
  }
  for (const status of ["done", "cancelled"]) assert.deepEqual(offered(status), [], status);
});

test("the verbs reach the human channel with its two ops, and the running Pilot is told by the fixed line, once", async () => {
  const f = project(inControl({ human: { ok: true, already: false, parked: STAMP, stopped: [], phase: null, wake: false } }));
  const pause = await HANDLERS["ticket.pause"]!(f.ctx, cfg, { id: "T-2" } as never, "Ada", Date.now() + 60_000) as Record<string, unknown>;
  const resume = await HANDLERS["ticket.resume"]!(f.ctx, cfg, { id: "T-2" } as never, "Ada", Date.now() + 60_000) as Record<string, unknown>;
  assert.deepEqual(f.humanRequests.map((r) => r.op), ["pause-ticket", "resume-ticket"]);
  assert.deepEqual(sent(f.ctx), [pausedLine("T-2"), resumedLine("T-2")]);
  assert.deepEqual(typed(f.ctx), [], "the gesture types nothing itself");
  assert.deepEqual([pause.pilot, resume.pilot], ["told", "told"]);
});

test("a replayed gesture tells nobody; a session that cannot receive a line leaves the gesture done, with no warning", async () => {
  const again = project(inControl({ human: { ok: true, already: true, parked: null, stopped: [], phase: null, wake: false } }));
  const r = await HANDLERS["ticket.pause"]!(again.ctx, cfg, { id: "T-2" } as never, null, Date.now() + 60_000) as Record<string, unknown>;
  assert.deepEqual(sent(again.ctx), []);
  assert.equal(r.pilot, null);

  const down = project(inControl({ human: { ok: true, already: false, parked: STAMP, stopped: [], phase: null, wake: false }, hcSendFails: true }));
  const d = await HANDLERS["ticket.pause"]!(down.ctx, cfg, { id: "T-2" } as never, null, Date.now() + 60_000) as Record<string, unknown>;
  assert.equal(d.already, false);
  // La ligne attend dans la file : une session qui n'accepte rien n'y change rien, la ligne est tapée à son retour au repos.
  assert.equal(d.pilot, "told");
  assert.equal(d.warnings, undefined);
});

test("a Pilot whose session is down is never started by the pause", async () => {
  const f = project(inControl({ human: { ok: true, already: false, parked: STAMP, stopped: [], phase: null, wake: false } }));
  // La session du Pilote est finie : rien n'y est tapé, et rien ne la relance.
  const quiet = project(f.fake, [{ match: "-- hc get agent", stdout: '{"state":"finished","exit_code":0}' }]);
  const r = await HANDLERS["ticket.pause"]!(quiet.ctx, cfg, { id: "T-2" } as never, null, Date.now() + 60_000) as Record<string, unknown>;
  assert.equal(r.pilot, null);
  assert.deepEqual(sent(quiet.ctx), []);
  assert.deepEqual(quiet.ctx.calls.filter((c) => /\bhc\b/.test(c.join(" "))).map((c) => c[c.indexOf("hc") + 1]), ["get"]);
});

test("the channel's refusal of a finished ticket is the verb's refusal", async () => {
  const f = project(inControl({ human: { ok: false, error: "T-2 is done: it is not paused", code: "phase" } }));
  await assert.rejects(() => HANDLERS["ticket.pause"]!(f.ctx, cfg, { id: "T-2" } as never, null, Date.now() + 60_000) as Promise<unknown>, (e: { code?: string }) => e.code === "phase");
});
