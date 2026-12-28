// T-197: « Ouvrir la préparation » of a brief's page (`tickets.prepare`) and the option gesture the options card sends one ticket at a time (`plan.option`, `on: false` included).
// The contract with the host: the verb is sent only when the ticket's own read offers it; `already` and the pilot's word are given as the host says them; an answer that does not come is read back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime, whole } from "./console-fixture.ts";

const HELLO = { protocol: 1, commit: "a".repeat(40), verbs: ["ticket.prepare", "ticket.option"], capabilities: ["ticket.options"] };
const at = "2026-12-01T10:00:00.000Z";
const offered = (more: object = {}) => whole("todo", { actions: [{ verb: "ticket.prepare", params: {} }], ...more });
const preparation = (phase = "interview") => ({ phase, since: at, openedBy: "screen", interviewEnded: false, pilot: { state: "working", on: "questions", since: at }, questions: [],
  spec: { revisions: [], text: null }, split: { revisions: [], items: null } });
const sent = (r: ReturnType<typeof runtime>, verb: string) => r.calls().filter((c) => c.verb === verb).map((c) => c.params);

test("the preparation is opened when the host offers it, and its answer is given as it says it", async (t) => {
  const r = runtime(t);
  r.put("hello", HELLO);
  r.put("ticket-T-3", offered());
  r.put("ticket.prepare", { ticket: "T-3", already: false, phase: "interview", pilot: "told" });
  const reply = await r.action("tickets.prepare", { issueKey: "T-3" });
  assert.deepEqual(reply.data, { host: "forge-dev", ticket: "T-3", already: false, phase: "interview", pilot: "told" });
  assert.deepEqual(sent(r, "ticket.prepare"), [{ id: "T-3" }]);
});

test("a host that no longer offers it is sent nothing: the page is told to read the ticket again", async (t) => {
  const r = runtime(t);
  r.put("hello", HELLO);
  r.put("ticket-T-3", whole("spec", { actions: [{ verb: "ticket.cancel", params: {} }] }));
  const reply = await r.action("tickets.prepare", { issueKey: "T-3" });
  assert.equal(reply.error.code, "stale");
  assert.deepEqual(sent(r, "ticket.prepare"), []);
  assert.match((await r.action("tickets.prepare", { issueKey: "../x" })).error.message, /Ticket inconnu/);
});

test("a preparation that already exists is said already, with its phase; a Pilot not told keeps its warning", async (t) => {
  const r = runtime(t);
  r.put("hello", HELLO);
  r.put("ticket-T-3", offered());
  r.put("ticket.prepare", { ticket: "T-3", already: true, phase: "spec-writing", pilot: "not told", warnings: [{ code: "pilot-not-told", message: "T-3: the gesture is applied, but the Pilot was not told" }] });
  r.put("pilot.start", { running: false });
  const reply = await r.action("tickets.prepare", { issueKey: "T-3" });
  assert.deepEqual([reply.data.already, reply.data.phase], [true, "spec-writing"]);
  assert.equal(reply.warnings?.[0]?.code, "pilot-not-told");
  assert.deepEqual(sent(r, "ticket.prepare").length, 2); // the gesture is sent again once the Pilot is started, as every gesture is
});

test("an answer that does not come is read back before anything else: the preparation is there, or the outcome stays unknown, and it is never sent twice", async (t) => {
  const there = runtime(t);
  there.put("hello", HELLO);
  there.put("ticket.read", [offered(), whole("spec", { preparation: preparation() })]);
  there.put("ticket.prepare", { v: 1, ok: false, error: { code: "timeout", message: "m" } });
  const found = await there.action("tickets.prepare", { issueKey: "T-3" });
  assert.deepEqual([found.data?.readBack, found.data?.phase, found.data?.already], [true, "interview", true], JSON.stringify(found.error));
  const none = runtime(t);
  none.put("hello", HELLO);
  none.put("ticket-T-3", offered());
  none.put("ticket.prepare", { v: 1, ok: false, error: { code: "timeout", message: "m" } });
  assert.equal((await none.action("tickets.prepare", { issueKey: "T-3" })).error.code, "outcome_unknown");
  assert.equal(sent(none, "ticket.prepare").length, 1);
});

test("plan.option unticks with on: false, and the options card's one-at-a-time gesture reads the ticket back", async (t) => {
  const r = runtime(t);
  r.put("hello", HELLO);
  r.put("ticket-T-3", whole("spec", { preparation: preparation("spec-review") }));
  const reply = await r.action("plan.option", { issueKey: "T-3", option: "launch", on: false });
  assert.equal(reply.error, undefined);
  assert.deepEqual(sent(r, "ticket.option"), [{ id: "T-3", option: "launch", on: false }]);
  // The answer is lost: the ticket read back without the option is a success for « off », and with it an unknown outcome.
  const gone = runtime(t);
  gone.put("hello", HELLO);
  gone.put("ticket-T-3", whole("spec", { preparation: preparation("spec-review") }));
  gone.put("ticket.option", { v: 1, ok: false, error: { code: "timeout", message: "m" } });
  assert.equal((await gone.action("plan.option", { issueKey: "T-3", option: "launch", on: false })).error, undefined);
  const kept = runtime(t);
  kept.put("hello", HELLO);
  const base = whole("spec", { preparation: preparation("spec-review") });
  kept.put("ticket-T-3", { ...base, ticket: { ...base.ticket, options: [{ option: "launch", by: "alex", at }] } });
  kept.put("ticket.option", { v: 1, ok: false, error: { code: "timeout", message: "m" } });
  assert.equal((await kept.action("plan.option", { issueKey: "T-3", option: "launch", on: false })).error.code, "outcome_unknown");
});
