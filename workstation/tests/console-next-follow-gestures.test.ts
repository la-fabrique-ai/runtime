// T-171.2: the gestures of « Suivi » (rule 4): approving goes with the version the button names and the host's refusal of a changed version is said while the
// screen reads again; cancelling a sub-task asks, names what is lost, and a « non » sends nothing; an answer goes with the question's revision; a comment goes
// once; a gesture the host stopped offering sends nothing. Every write goes one at a time.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { FRESH_MS, TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { detail, issue, make, refused } from "./console-next-fixture.ts";

function setup(show: () => unknown, handlers: Record<string, (p: any) => unknown> = {}) {
  const t = make({ "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" })], "issues.show": show, ...handlers } as any);
  const notes: string[] = [];
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, (text) => notes.push(text));
  const follow = new FollowStore(ticket, t.now);
  return { ...t, ticket, follow, notes };
}
const mission = (m: Record<string, unknown>) => detail("T-41", m, { ticketStage: "development" });
const open = async (s: ReturnType<typeof setup>) => { await s.shell.refresh(); s.ticket.openTicket("a", "T-41"); await s.ticket.readDetail(true); };

test("approving goes with the version the button names, to the engine's action of that file", async () => {
  const s = setup(() => mission({ gestures: { approve: { spec: 2 } } }), { "spec.validate": () => null });
  await open(s);
  assert.equal(await s.follow.approve("spec", 2), true);
  assert.deepEqual(s.calls.filter((c) => c.action === "spec.validate").map((c) => c.payload), [{ host: "a", issueKey: "T-41", revision: 2 }]);
});

test("a version that changed since the screen drew it is not approved: nothing is sent, the screen reads again and says so", async () => {
  let offered = 2;
  const s = setup(() => mission({ gestures: { approve: { split: offered } } }), { "plan.launch": () => null });
  await open(s);
  offered = 3; // the Pilot deposited a newer plan while the human read
  s.advance(FRESH_MS + 1);
  assert.equal(await s.follow.approve("split", 2), false);
  assert.equal(s.count("plan.launch"), 0);
  assert.match(s.notes.at(-1)!, /version a changé/);
  assert.equal(ticketPageModel(s.ticket).follow.head === null, false);
});

test("if the host refuses a stale version after the send, its sentence is shown and the ticket is read again", async () => {
  const s = setup(() => mission({ gestures: { approve: { spec: 2 } } }), { "spec.validate": () => refused("stale", "La version 2 n’est plus la dernière.") });
  await open(s);
  const reads = s.count("issues.show");
  s.advance(FRESH_MS + 1);
  assert.equal(await s.follow.approve("spec", 2), false);
  assert.match(s.notes.at(-1)!, /plus la dernière/);
  assert.ok(s.count("issues.show") > reads + 1);
});

test("a gesture the host no longer offers sends nothing", async () => {
  const s = setup(() => mission({ gestures: {} }), { "tickets.retry": () => null, "plan.start": () => null, "tickets.comment": () => null });
  await open(s);
  await s.follow.retry(); await s.follow.start(); await s.follow.comment("bonjour");
  assert.deepEqual([s.count("tickets.retry"), s.count("plan.start"), s.count("tickets.comment")], [0, 0, 0]);
});

test("cancelling a sub-task asks first, names what the host says is lost, and a « non » sends nothing", async () => {
  const s = setup(() => mission({ gestures: { cancelSubtasks: [{ subtask: "T-41.2", confirm: true, stacked: ["T-41.3"], pr: "12", partial: ["T-41.2"] }] } }), { "tickets.cancelSubtask": () => null });
  await open(s);
  s.ticket.askCancelSubtask("T-41.2");
  const panel = s.ticket.panel!;
  assert.deepEqual([panel.kind, panel.subtask, panel.phase, panel.text], ["cancel-subtask", "T-41.2", "asking", true]);
  const said = panel.lines.join("\n");
  assert.ok(said.includes("T-41.3") && said.includes("12") && said.includes("travail partiel"));
  s.ticket.no();
  assert.deepEqual([s.ticket.panel, s.count("tickets.cancelSubtask")], [null, 0]);
});

test("« Oui » sends the sub-task, the reason and the host's confirmation; no reason, nothing; a sub-task the host does not offer opens no panel", async () => {
  const s = setup(() => mission({ gestures: { cancelSubtasks: [{ subtask: "T-41.2", confirm: true }] } }), { "tickets.cancelSubtask": () => null });
  await open(s);
  s.ticket.askCancelSubtask("T-41.9");
  assert.equal(s.ticket.panel, null);
  s.ticket.askCancelSubtask("T-41.2");
  await s.ticket.yes("   ");
  assert.equal(s.count("tickets.cancelSubtask"), 0);
  await s.ticket.yes("plus utile");
  assert.deepEqual(s.calls.filter((c) => c.action === "tickets.cancelSubtask").map((c) => c.payload), [{ host: "a", issueKey: "T-41", subtask: "T-41.2", reason: "plus utile", confirm: true }]);
});

test("an answer goes with the question's revision; a question already answered or changed is not answered", async () => {
  let q: any = { id: "q1", text: "?", context: "", proposals: [], replies: [], revision: 3 };
  const s = setup(() => mission({ gestures: { answer: true }, questions: [q] }), { "questions.reply": () => null });
  await open(s);
  const shown = { kind: "question" as const, id: "q1", revision: 3, text: "?", context: "", choices: [], canAnswer: true };
  assert.equal(await s.follow.answer(shown, "   "), false);
  q = { ...q, revision: 4 };
  s.advance(FRESH_MS + 1);
  assert.equal(await s.follow.answer(shown, "JSON"), false);
  assert.equal(s.count("questions.reply"), 0);
  q = { ...q, revision: 3 };
  s.advance(FRESH_MS + 1);
  await s.follow.answer(shown, "JSON");
  assert.deepEqual(s.calls.filter((c) => c.action === "questions.reply").map((c) => c.payload), [{ host: "a", issueKey: "T-41", questionId: "q1", text: "JSON", revision: 3, quick: true }]);
});

test("a comment goes once with an id made for this send; an empty one does not go; two gestures at once: the second waits", async () => {
  let release: () => void = () => {};
  const s = setup(() => mission({ gestures: { comment: true, retry: true } }), { "tickets.comment": () => new Promise((resolve) => { release = () => resolve(null); }), "tickets.retry": () => null });
  await open(s);
  assert.equal(await s.follow.comment("  "), false);
  assert.equal(s.count("tickets.comment"), 0);
  const first = s.follow.comment("Penser aux accents");
  await new Promise((r) => setImmediate(r));
  assert.equal(await s.follow.retry(), false);
  assert.equal(s.count("tickets.retry"), 0);
  release();
  await first;
  const sent = s.calls.filter((c) => c.action === "tickets.comment").map((c) => c.payload);
  assert.equal(sent.length, 1);
  assert.match(sent[0].gesture, /^[A-Za-z0-9._-]{1,64}$/);
  assert.equal(sent[0].text, "Penser aux accents");
});
