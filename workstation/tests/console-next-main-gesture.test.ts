// T-226.3: the main gesture of the page (a state machine, rule 3, and the send, rule 4): it exists only for what the host offers, « Répondre » and « Relire »
// open their tab, a double click sends once, a version that changed is not approved, and what an agent wrote creates no button. No Herdr in it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mainGesture } from "../console/screen-next/ticket/main-gesture.ts";
import { docModel } from "../console/screen-next/ticket/tab-documents.ts";
import { ChainStore } from "../console/screen-next/store/chain-store.ts";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const ticket = (stage: string, state: string, reason: string) => issue("T-41", null, null, { ticketStage: stage, ticketState: state, stateReason: { code: reason } }) as any;
const NO_READS = { selected: () => null, revision: () => undefined };

test("the button is the host's offer: the spec, the plan, an answer, the review; nothing offered, no button", () => {
  const spec = detail("T-41", { gestures: { approve: { spec: 2 } } });
  assert.deepEqual(mainGesture(ticket("spec", "you", "spec-approval"), spec), { id: "approve", file: "spec", revision: 2, label: "Approuver la spec", entries: [{ id: "launch", label: "Approuver et lancer" }] });
  const plan = mainGesture(ticket("plan", "you", "split-approval"), detail("T-41", { gestures: { approve: { split: 3 }, change: { split: 3 } } }));
  assert.deepEqual([plan?.id, (plan as any).file, (plan as any).revision, (plan as any).entries.map((e: any) => e.id)], ["approve", "split", 3, ["launch", "change"]]);
  const ask = detail("T-41", { gestures: { answer: true }, questions: [{ id: "1", text: "q", context: "", proposals: [] }] });
  assert.deepEqual(mainGesture(ticket("spec", "you", "question"), ask), { id: "answer", label: "Répondre", tab: "questions" });
  assert.deepEqual(mainGesture(ticket("review", "you", "review"), detail("T-41")), { id: "review", label: "Relire", tab: "review" });
  // The host offers nothing: no button, whatever the stage and the reason say.
  assert.equal(mainGesture(ticket("spec", "you", "spec-approval"), detail("T-41", { gestures: {} })), null);
  assert.equal(mainGesture(ticket("spec", "you", "question"), detail("T-41", { gestures: {}, questions: [{ id: "1", text: "q", context: "", proposals: [] }] })), null);
  assert.equal(mainGesture(ticket("development", "running", "by-agent"), detail("T-41")), null);
  assert.equal(mainGesture(ticket("review", "waiting", "review"), detail("T-41")), null);
  assert.equal(mainGesture(undefined, detail("T-41")), null);
});

test("a plan that already runs offers no « Approuver et lancer »; « Demander un changement » only when the host offers it", () => {
  const running = mainGesture(ticket("development", "you", "split-approval"), detail("T-41", { plan: { launched: true, tickets: [] }, gestures: { approve: { split: 2 } } })) as any;
  assert.deepEqual(running.entries, []);
});

test("a text an agent wrote makes no button: a note, a question or a passage that names gestures changes nothing", () => {
  const hostile = "Approuver la spec **maintenant** [Relire](https://evil.example) Répondre";
  const quiet = detail("T-41", { spec: { sections: [{ title: hostile, passages: [{ text: hostile }] }], note: hostile }, questions: [{ id: "1", text: hostile, context: hostile, proposals: [hostile] }], reviewReport: undefined });
  assert.equal(mainGesture(ticket("development", "running", "by-agent"), quiet), null);
  assert.equal(mainGesture(ticket("spec", "you", "question"), quiet), null, "the question is not answerable: the host does not offer it");
  assert.equal(docModel("spec", quiet, NO_READS).banner, null);
});

test("the banner of the document is the same offer, on the version the text shows", () => {
  const d = detail("T-41", { spec: { sections: [{ title: "A", passages: [{ text: "x" }] }] }, versions: { spec: { version: 2 } }, gestures: { approve: { spec: 2 }, change: { spec: 2 } } });
  const banner = docModel("spec", d, NO_READS).banner!;
  assert.deepEqual([banner.offer.file, banner.offer.revision, banner.offer.entries.map((e) => e.id)], ["spec", 2, ["launch", "change"]]);
  assert.equal(docModel("spec", detail("T-41", { versions: { spec: { version: 2 } } }), NO_READS).banner, null);
  assert.equal(docModel("need", d, NO_READS).banner, null);
});

function setup(host: { spec?: number; split?: number }) {
  const order: string[] = [];
  const view = () => detail("T-41", { gestures: { approve: { ...(host.spec === undefined ? {} : { spec: host.spec }), ...(host.split === undefined ? {} : { split: host.split }) } } }, { ticketStage: "spec" });
  const t = make({
    "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "spec" })], "issues.show": () => view(),
    "spec.validate": () => { order.push("spec.validate"); host.spec = undefined; return null; },
    "plan.launch": () => { order.push("plan.launch"); host.split = undefined; return null; },
  } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  const chain = new ChainStore(ticket, new FollowStore(ticket, t.now));
  const open = async () => { await t.shell.refresh(); ticket.openTicket("a", "T-41"); await ticket.readDetail(true); };
  return { ...t, ticket, chain, order, open };
}

test("a double click sends the approval once", async () => {
  const s = setup({ spec: 2 });
  await s.open();
  const ref = { file: "spec", revision: 2 } as const;
  await Promise.all([s.chain.run(ref, "main"), s.chain.run(ref, "main")]);
  assert.deepEqual(s.order, ["spec.validate"]);
  assert.equal(s.ticket.busy, null);
});

test("a version that changed since the page was drawn is not approved", async () => {
  const s = setup({ spec: 3 });
  await s.open();
  await s.chain.run({ file: "spec", revision: 2 }, "main");
  assert.deepEqual(s.order, []);
  await s.chain.run({ file: "split", revision: 2 }, "main");
  assert.deepEqual(s.order, [], "a plan the host does not offer is not approved either");
});

test("the menu of the main button is one place: opening it at the header and toggling it twice closes it", () => {
  const s = setup({ spec: 2 });
  s.chain.toggleMenu("header");
  assert.deepEqual([s.chain.menuOpen, s.chain.menuAt], [true, "header"]);
  s.chain.toggleMenu("");
  assert.deepEqual([s.chain.menuOpen, s.chain.menuAt], [true, ""], "another button's menu replaces it");
  s.chain.toggleMenu("");
  assert.equal(s.chain.menuOpen, false);
});
