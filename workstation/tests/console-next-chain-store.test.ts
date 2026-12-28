// T-216.1: the chain of « Approuver et donner le départ » and « Approuver, plan et départ sans moi » (rule 3, a state machine): the order of the sends, the
// reading between them, one busy state over both, a refusal of the second leaves what is done, and no start is sent that the host does not offer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChainStore } from "../console/screen-next/store/chain-store.ts";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make, refused } from "./console-next-fixture.ts";

type Host = { spec: number | undefined; split: number | undefined; launch: boolean; launchable: boolean; options: string[] };

/** A host as the page sees it: the plan's approval or the start is offered, never both; options are ticked on the ticket. */
function setup(host: Host, over: Record<string, (p: any) => unknown> = {}) {
  const order: string[] = [];
  const view = () => detail("T-41", {
    gestures: { approve: { ...(host.spec === undefined ? {} : { spec: host.spec }), ...(host.split === undefined ? {} : { split: host.split }) }, ...(host.launch ? { launch: true } : {}) },
    ...(host.launchable ? { launchable: true } : {}), options: host.options.map((option) => ({ option, by: "h", at: "x" })),
  }, { ticketStage: "development" });
  const t = make({
    "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" })], "issues.show": () => { order.push("read"); return view(); },
    "spec.validate": () => { order.push("spec.validate"); host.spec = undefined; return null; },
    "plan.launch": () => { order.push("plan.launch"); host.split = undefined; host.launch = true; return null; },
    "plan.start": () => { order.push("plan.start"); host.launch = false; return null; },
    "plan.option": (p: any) => { order.push(`option:${p.option}`); host.options.push(p.option); return null; },
    ...over,
  } as any);
  const notes: string[] = [];
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, (text) => notes.push(text));
  const follow = new FollowStore(ticket, t.now);
  const chain = new ChainStore(ticket, follow);
  const open = async () => { await t.shell.refresh(); ticket.openTicket("a", "T-41"); await ticket.readDetail(true); order.length = 0; };
  return { ...t, ticket, chain, notes, order, host, open, sends: () => order.filter((x) => x !== "read") };
}

test("at the plan: the approval, then a reading, then the start, in this order", async () => {
  const s = setup({ spec: undefined, split: 2, launch: false, launchable: true, options: [] });
  await s.open();
  await s.chain.approveAndStart(2);
  assert.deepEqual(s.sends(), ["plan.launch", "plan.start"]);
  assert.ok(s.order.indexOf("read", s.order.indexOf("plan.launch")) < s.order.indexOf("plan.start"), "the ticket is read between the two");
  assert.deepEqual(s.calls.find((c) => c.action === "plan.launch")!.payload, { host: "a", issueKey: "T-41", revision: 2 });
  assert.equal(s.ticket.busy, null);
});

test("the second send is refused: the approval stays, the screen says what is left and the start is offered", async () => {
  const s = setup({ spec: undefined, split: 2, launch: false, launchable: true, options: [] }, { "plan.start": () => { s.order.push("plan.start"); return refused("phase", "Attend un ticket."); } });
  await s.open();
  await s.chain.approveAndStart(2);
  assert.deepEqual(s.sends(), ["plan.launch", "plan.start"]);
  assert.equal(s.host.launch, true);
  assert.match(s.chain.line() ?? "", /le départ reste à donner/);
  assert.match(s.notes.at(-1)!, /Attend un ticket/);
  assert.equal(s.ticket.busy, null);
});

test("no start is sent when the host does not offer it after the approval", async () => {
  const s = setup({ spec: undefined, split: 2, launch: false, launchable: true, options: [] }, { "plan.launch": () => null });
  await s.open();
  await s.chain.approveAndStart(2);
  assert.equal(s.count("plan.start"), 0);
  // An older host launches on approval: nothing is left to say.
  const old = setup({ spec: undefined, split: 2, launch: false, launchable: false, options: [] }, { "plan.launch": () => null });
  await old.open();
  await old.chain.approveAndStart(2);
  assert.deepEqual([old.count("plan.start"), old.chain.line()], [0, null]);
});

test("« Approuver seulement » sends the approval alone", async () => {
  const s = setup({ spec: undefined, split: 2, launch: false, launchable: true, options: [] });
  await s.open();
  s.chain.menuOpen = true;
  assert.equal(await s.chain.approveOnly("split", 2), true);
  assert.deepEqual(s.sends(), ["plan.launch"]);
  assert.equal(s.chain.menuOpen, false);
});

test("a version that arrived since the screen drew it: nothing is approved, nothing started, the screen reads again", async () => {
  const s = setup({ spec: undefined, split: 3, launch: false, launchable: true, options: [] });
  await s.open();
  await s.chain.approveAndStart(2);
  assert.deepEqual(s.sends(), []);
  assert.match(s.notes.at(-1)!, /version a changé/);
  // The host's own refusal « stale » after the send also stops the chain.
  const h = setup({ spec: undefined, split: 2, launch: false, launchable: true, options: [] }, { "plan.launch": () => refused("stale", "La version 2 n’est plus la dernière.") });
  await h.open();
  await h.chain.approveAndStart(2);
  assert.equal(h.count("plan.start"), 0);
  assert.equal(h.ticket.busy, null);
});

test("one busy state covers both sends: a second click during the chain sends nothing", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const s = setup({ spec: undefined, split: 2, launch: false, launchable: true, options: [] }, { "plan.launch": async () => { s.order.push("plan.launch"); s.host.split = undefined; s.host.launch = true; await gate; return null; } });
  await s.open();
  const first = s.chain.approveAndStart(2);
  await new Promise((r) => setImmediate(r));
  assert.equal(s.ticket.busy, "chain");
  await s.chain.approveAndStart(2);
  await s.chain.approveAndStart(2);
  s.chain.toggleMenu();
  assert.equal(s.chain.menuOpen, false);
  release();
  await first;
  assert.deepEqual(s.sends(), ["plan.launch", "plan.start"]);
  assert.equal(s.ticket.busy, null);
});

test("at the spec: both options are ticked and checked before the spec is approved", async () => {
  const s = setup({ spec: 1, split: undefined, launch: false, launchable: true, options: [] });
  await s.open();
  await s.chain.approveAuto(1);
  assert.deepEqual(s.sends(), ["option:approve-plan", "option:launch", "spec.validate"]);
  assert.ok(s.order.lastIndexOf("read", s.order.indexOf("spec.validate")) > s.order.indexOf("option:launch"), "the options are read back before the approval");
  assert.deepEqual(s.calls.filter((c) => c.action === "plan.option").map((c) => c.payload.on), [true, true]);
  assert.equal(s.ticket.busy, null);
});

test("an option already ticked is not ticked again; an option that did not stick stops before the approval", async () => {
  const s = setup({ spec: 1, split: undefined, launch: false, launchable: true, options: ["launch"] });
  await s.open();
  await s.chain.approveAuto(1);
  assert.deepEqual(s.sends(), ["option:approve-plan", "spec.validate"]);
  // The host answers « done » but the ticket does not carry the option: the spec is not approved.
  const n = setup({ spec: 1, split: undefined, launch: false, launchable: true, options: [] }, { "plan.option": () => null });
  await n.open();
  await n.chain.approveAuto(1);
  assert.equal(n.count("spec.validate"), 0);
  assert.equal(n.ticket.busy, null);
});

test("the approval of the spec is refused after the options: they stay ticked and the line says so", async () => {
  const s = setup({ spec: 1, split: undefined, launch: false, launchable: true, options: [] }, { "spec.validate": () => { s.order.push("spec.validate"); return refused("phase", "Pas maintenant."); } });
  await s.open();
  await s.chain.approveAuto(1);
  assert.deepEqual(s.host.options.sort(), ["approve-plan", "launch"]);
  assert.match(s.chain.line() ?? "", /Options posées/);
  assert.equal(s.ticket.busy, null);
});

test("at the spec, a version that arrived since sends no option at all; « Approuver seulement » at the spec sends only the approval", async () => {
  const s = setup({ spec: 2, split: undefined, launch: false, launchable: true, options: [] });
  await s.open();
  await s.chain.approveAuto(1);
  assert.deepEqual(s.sends(), []);
  assert.deepEqual(s.host.options, []);
  await s.chain.approveOnly("spec", 2);
  assert.deepEqual(s.sends(), ["spec.validate"]);
});

test("another ticket opened between the two sends: nothing more is sent, at the plan and at the spec", async () => {
  const plan = setup({ spec: undefined, split: 2, launch: false, launchable: true, options: [] }, { "plan.launch": () => { plan.order.push("plan.launch"); plan.host.launch = true; plan.ticket.openTicket("a", "T-42"); return null; } });
  await plan.open();
  await plan.chain.approveAndStart(2);
  assert.deepEqual(plan.sends(), ["plan.launch"]);
  assert.equal(plan.ticket.busy, null);
  const spec = setup({ spec: 3, split: undefined, launch: false, launchable: false, options: [] }, { "plan.option": (p: any) => { spec.order.push(`option:${p.option}`); spec.host.options.push(p.option); spec.ticket.openTicket("a", "T-42"); return null; } });
  await spec.open();
  await spec.chain.approveAuto(3);
  assert.deepEqual(spec.sends(), ["option:approve-plan"]);
  assert.equal(spec.ticket.busy, null);
});
