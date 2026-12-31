// T-249.2: the spec's menu offers « plan sans moi » before « plan et départ sans moi » (rule 3, a state machine; rule 4, a gesture the human cannot take back
// by itself): the plan's option alone, never the start, once, refused on a changed version, and the other entry still does what it did.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chainEntries } from "../console/screen-next/state/chain-entries.ts";
import { ChainStore } from "../console/screen-next/store/chain-store.ts";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

function setup(spec: number, options: string[]) {
  const host = { spec: spec as number | undefined, options: [...options] };
  const order: string[] = [];
  const t = make({
    "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" })],
    "issues.show": () => detail("T-41", { gestures: { approve: host.spec === undefined ? {} : { spec: host.spec } }, options: host.options.map((option) => ({ option, by: "h", at: "x" })) }, { ticketStage: "development" }),
    "spec.validate": () => { order.push("spec.validate"); host.spec = undefined; return null; },
    "plan.option": (p: any) => { order.push(`option:${p.option}:${p.on}`); host.options.push(p.option); return null; },
    "plan.launch": () => { order.push("plan.launch"); return null; }, "plan.start": () => { order.push("plan.start"); return null; },
  } as any);
  const notes: string[] = [];
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, (text) => notes.push(text));
  const chain = new ChainStore(ticket, new FollowStore(ticket, t.now));
  const open = async () => { await t.shell.refresh(); ticket.openTicket("a", "T-41"); await ticket.readDetail(true); };
  return { ticket, chain, order, host, notes, open };
}

test("the menu of the spec: « plan sans moi » then « plan et départ sans moi »; the plan's menu is unchanged", () => {
  assert.deepEqual(chainEntries("spec").map((e) => e.id), ["autoPlan", "auto"]);
  assert.deepEqual(chainEntries("split").map((e) => e.id), ["only"]);
  const s = setup(1, []);
  assert.deepEqual(s.chain.entries("spec").map((e) => e.id), ["autoPlan", "auto"]);
});

test("« plan sans moi »: the plan's option is ticked, the start's is not, no start is given, then the spec is approved", async () => {
  const s = setup(1, []);
  await s.open();
  await s.chain.approvePlanAlone(1);
  assert.deepEqual(s.order, ["option:approve-plan:true", "spec.validate"]);
  assert.deepEqual(s.host.options, ["approve-plan"]);
  assert.match(s.notes.at(-1) ?? "", /départ/);
  assert.equal(s.ticket.busy, null);
});

test("« plan sans moi »: an option already ticked is not ticked again", async () => {
  const s = setup(1, ["approve-plan"]);
  await s.open();
  await s.chain.approvePlanAlone(1);
  assert.deepEqual(s.order, ["spec.validate"]);
  assert.deepEqual(s.host.options, ["approve-plan"]);
});

test("« plan sans moi »: a spec that changed since sends nothing and ticks nothing", async () => {
  const s = setup(2, []);
  await s.open();
  await s.chain.approvePlanAlone(1);
  assert.deepEqual(s.order, []);
  assert.deepEqual(s.host.options, []);
});

test("« plan sans moi »: a second click while one is under way, and a click with no ticket open, send nothing more", async () => {
  const s = setup(1, []);
  await s.open();
  await Promise.all([s.chain.approvePlanAlone(1), s.chain.approvePlanAlone(1)]);
  assert.deepEqual(s.order, ["option:approve-plan:true", "spec.validate"]);
  const none = setup(1, []);
  await none.chain.approvePlanAlone(1);
  assert.deepEqual(none.order, []);
});

test("« plan et départ sans moi » still ticks both options, then approves", async () => {
  const s = setup(1, []);
  await s.open();
  await s.chain.approveAuto(1);
  assert.deepEqual(s.order, ["option:approve-plan:true", "option:launch:true", "spec.validate"]);
});
