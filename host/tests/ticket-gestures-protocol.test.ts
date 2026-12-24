// Enchaîner, faire passer, fermer un ticket fusionné par le protocole (T-160), côté hôte : la forme des trois verbes (règle 2,
// schémas stricts : aucun texte du poste n'y devient une commande), l'offre dans `actions` selon l'état, et ce que le canal reçoit
// (règle 1 : seuls l'id, le sens et `confirm` partent, et `confirm` seulement quand il est vrai). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf } from "../src/workstation-api/actions.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";

useHome();

type R = Parameters<typeof actionsOf>[0];
const reading = (status: string, extra: Record<string, unknown> = {}) =>
  ({ ticket: { status }, parked: null, subtasks: [], requests: [], comments: [], problems: [], preparation: null, ...extra }) as unknown as R;
const gestures = (r: R) => actionsOf(r).filter((a) => /^ticket\.(chain|pass|merged)$/.test(a.verb));
const cfg = { repositories: { web: {} } } as unknown as ProjectConfig;
const STAMP = { by: "alice", at: "2026-12-23T10:00:00.000Z" };
const WAITS = [{ id: "T-1", status: "dev", satisfied: false }];
const read = { ok: true, already: false, confirmed: false, chain: true, waits: null, effect: "none", price: null, phase: "dev", wake: false };

test("the three verbs take an id, the sense and confirm only when it is true; nothing else", () => {
  for (const v of ["ticket.chain", "ticket.pass"] as const) {
    assert.equal(VERBS[v].kind, "write");
    assert.equal(VERBS[v].params.safeParse({ id: "T-1", on: true }).success, true, v);
    assert.equal(VERBS[v].params.safeParse({ id: "T-1", on: false, confirm: true }).success, true, v);
    for (const bad of [{ id: "T-1" }, { id: "T-1", on: "yes" }, { id: "T-1", on: true, confirm: false }, { id: "T-1", on: true, run: "x" }, { id: "x; rm", on: true }]) {
      assert.equal(VERBS[v].params.safeParse(bad).success, false, `${v} ${JSON.stringify(bad)}`);
    }
    assert.ok(HANDLERS[v], v);
  }
  assert.equal(VERBS["ticket.merged"].kind, "write");
  assert.equal(VERBS["ticket.merged"].params.safeParse({ id: "T-1" }).success, true);
  assert.equal(VERBS["ticket.merged"].params.safeParse({ id: "T-1", confirm: true }).success, true);
  for (const bad of [{}, { id: "T-1", confirm: 1 }, { id: "T-1", branch: "agent/T-1.1" }, { id: "T-1", merged: ["T-1.1"] }]) {
    assert.equal(VERBS["ticket.merged"].params.safeParse(bad).success, false, JSON.stringify(bad));
  }
  assert.ok(HANDLERS["ticket.merged"]);
});

test("closing has a budget beyond the 100 s the channel keeps for reading the branches; the others keep a gesture's", () => {
  assert.ok(VERBS["ticket.merged"].budgetMs > 100_000);
  assert.equal(VERBS["ticket.chain"].budgetMs, 30_000);
  assert.equal(VERBS["ticket.pass"].budgetMs, 30_000);
});

test("the results carry the ticket, and what the channel read", () => {
  assert.equal(VERBS["ticket.chain"].result.safeParse({ ticket: "T-1", already: false, confirmed: false, chain: true, waits: "T-0", effect: "starts-at-qa", price: "replaced-on-review", phase: "dev" }).success, true);
  assert.equal(VERBS["ticket.chain"].result.safeParse({ already: false, confirmed: false, chain: true, waits: null, effect: "none", price: null, phase: null }).success, false);
  assert.equal(VERBS["ticket.pass"].result.safeParse({ ticket: "T-1", already: false, confirmed: true, pass: true, effect: "interrupts", interrupts: { ticket: "T-2", subtask: "T-2.1", mission: "dev" }, phase: "dev" }).success, true);
  assert.equal(VERBS["ticket.merged"].result.safeParse({ ticket: "T-1", already: true, confirmed: true, undoes: [], phase: "done" }).success, true);
});

test("chain is offered to an open ticket that waits for another or has the option, with the opposite sense", () => {
  assert.deepEqual(gestures(reading("dev")).filter((a) => a.verb === "ticket.chain"), []);
  assert.deepEqual(gestures(reading("todo", { dependsOn: WAITS })).filter((a) => a.verb === "ticket.chain"), [{ verb: "ticket.chain", params: { on: true, confirm: true } }]);
  assert.deepEqual(gestures(reading("dev", { chain: STAMP })).filter((a) => a.verb === "ticket.chain"), [{ verb: "ticket.chain", params: { on: false, confirm: true } }]);
  for (const status of ["done", "cancelled"]) assert.deepEqual(gestures(reading(status, { chain: STAMP, dependsOn: WAITS })), [], status);
});

test("pass is offered in dev and qa, or to a marked open ticket; merged in the four states where code lives", () => {
  const verbs = (r: R) => gestures(r).map((a) => a.verb);
  assert.deepEqual(verbs(reading("dev")), ["ticket.pass", "ticket.merged"]);
  assert.deepEqual(verbs(reading("qa")), ["ticket.pass", "ticket.merged"]);
  assert.deepEqual(verbs(reading("human-review")), ["ticket.merged"]);
  assert.deepEqual(verbs(reading("pr-review", { pass: STAMP })), ["ticket.pass", "ticket.merged"]);
  assert.deepEqual(gestures(reading("pr-review", { pass: STAMP }))[0]!.params, { on: false, confirm: true });
  for (const status of ["todo", "spec", "done", "cancelled"]) assert.deepEqual(verbs(reading(status)), [], status);
});

test("each verb reaches the human channel with its op and its fields only, confirm when true", async () => {
  const f = project(inControl({ human: read }));
  const deadline = () => Date.now() + 120_000;
  await HANDLERS["ticket.chain"]!(f.ctx, cfg, { id: "T-2", on: true } as never, "Ada", deadline());
  await HANDLERS["ticket.chain"]!(f.ctx, cfg, { id: "T-2", on: false, confirm: true } as never, "Ada", deadline());
  await HANDLERS["ticket.pass"]!(f.ctx, cfg, { id: "T-2", on: true, confirm: true } as never, null, deadline());
  await HANDLERS["ticket.merged"]!(f.ctx, cfg, { id: "T-2" } as never, "Ada", deadline());
  await HANDLERS["ticket.merged"]!(f.ctx, cfg, { id: "T-2", confirm: true } as never, "Ada", deadline());
  assert.deepEqual(f.humanRequests, [
    { op: "chain-ticket", id: "T-2", chain: true, by: "Ada" },
    { op: "chain-ticket", id: "T-2", chain: false, confirm: true, by: "Ada" },
    { op: "pass-ticket", id: "T-2", pass: true, confirm: true },
    { op: "merge-ticket", id: "T-2", by: "Ada" },
    { op: "merge-ticket", id: "T-2", confirm: true, by: "Ada" },
  ]);
});

test("the channel's refusal is the verb's refusal, and its answer carries the ticket", async () => {
  const no = project(inControl({ human: { ok: false, error: "T-2 is done", code: "phase" } }));
  for (const [verb, params] of [["ticket.chain", { id: "T-2", on: true }], ["ticket.pass", { id: "T-2", on: true }], ["ticket.merged", { id: "T-2" }]] as const) {
    await assert.rejects(() => HANDLERS[verb]!(no.ctx, cfg, params as never, null, Date.now() + 60_000) as Promise<unknown>, (e: { code?: string }) => e.code === "phase", verb);
  }
  const yes = project(inControl({ human: read }));
  const r = await HANDLERS["ticket.chain"]!(yes.ctx, cfg, { id: "T-2", on: true } as never, null, Date.now() + 60_000) as Record<string, unknown>;
  assert.equal(r.ticket, "T-2");
  assert.equal(VERBS["ticket.chain"].result.safeParse(r).success, true);
});
