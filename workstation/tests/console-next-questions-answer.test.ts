// T-204.2: answering from the « Questions » tab (rules 1 and 3). The tab hands the store's own gesture the question it draws (kind, id, revision), one draft
// per question, a proposal fills the field and sends nothing, one send at a time; the guards of the gesture itself (answered, revision, offer withdrawn) are
// proved in console-next-follow-gestures.test.ts and not again here. The texts of a question are bounded as the head's are.
import assert from "node:assert/strict";
import { test } from "node:test";
import { AnswerDrafts, type DraftField } from "../console/screen-next/shell/answer-drafts.ts";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { headBlockOf } from "../console/screen-next/ticket/head-block.ts";
import { questionsModel } from "../console/screen-next/ticket/tab-questions.ts";
import { tabsOf } from "../console/screen-next/ticket/tabs.ts";
import { WORDS } from "../console/screen-next/words.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

class Field implements DraftField {
  text = "";
  value() { return this.text; }
  set_value(t: string) { this.text = t; }
}
const pilotQ = (id: string, over: Record<string, unknown> = {}) => ({ id, text: `Question ${id}`, context: "", proposals: ["Oui", "Non"], replies: [], revision: 2, ...over });
const request = (id: string, over: Record<string, unknown> = {}) => ({ id, from: "dev", ticketId: "T-41.2", text: `Demande ${id}`, context: "", choices: [], ...over });
const mission = (m: Record<string, unknown>) => detail("T-41", m, { ticketStage: "development" });

function setup(show: () => unknown, handlers: Record<string, (p: any) => unknown> = {}) {
  const t = make({ "issues.list": () => [issue("T-41", "question", 1, { ticketStage: "development" })], "issues.show": show, ...handlers } as any);
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  const follow = new FollowStore(ticket, t.now);
  const drafts = new AnswerDrafts(() => new Field(), (q, text) => follow.answer(q, text));
  return { ...t, ticket, follow, drafts };
}
const fieldOf = (s: ReturnType<typeof setup>, q: any): Field => { s.drafts.ensure([q]); return s.drafts.field(q)!; };
const read = (s: ReturnType<typeof setup>): any => (s.ticket.detail() as any).value;
const open = async (s: ReturnType<typeof setup>) => { await s.shell.refresh(); s.ticket.openTicket("a", "T-41"); await s.ticket.readDetail(true); };

test("the tab carries what the gesture needs: kind, id, revision (the Pilot's only) and whether the host offers the answer", () => {
  const m = { gestures: { answer: true }, questions: [pilotQ("q1"), pilotQ("q2", { revision: undefined }), pilotQ("q3", { answer: "ok" })], development: { tickets: [], requests: [request("r1")] } };
  const model = questionsModel(mission(m));
  assert.deepEqual(model.open.map((q) => [q.kind, q.id, q.revision, q.canAnswer]), [["question", "q1", 2, true], ["question", "q2", null, false], ["request", "r1", null, true]]);
  assert.equal(model.answered[0]!.canAnswer, false);
  assert.deepEqual(questionsModel(mission({ ...m, gestures: {} })).open.map((q) => q.canAnswer), [false, false, false], "the host does not offer the answer: no zone");
});

test("a question, its context and its proposals are bounded as the head's are: 600 characters, 6 proposals of 200, in the host's order (the recommended one first)", () => {
  const long = "x".repeat(900);
  const hostile = "<script>alert(1)</script>\u001b]0;pwn\u0007 [lien](https://evil.example)";
  const model = questionsModel(mission({ gestures: { answer: true }, questions: [pilotQ("q1", { text: long, context: long + hostile, proposals: [long, ...Array.from({ length: 9 }, (_, i) => `p${i}`)] })] }));
  const q = model.open[0]!;
  assert.equal(q.text.length, 601);
  assert.equal(q.context.length, 601);
  assert.equal(q.choices.length, 6);
  assert.equal(q.choices[0]!.length, 201);
  assert.deepEqual(q.choices.slice(1), ["p0", "p1", "p2", "p3", "p4"]);
  // The tab is the head's bound: the same question gives the same texts in both.
  const same = mission({ gestures: { answer: true }, questions: [pilotQ("q1", { text: long, context: long, proposals: [long, "p0"] })] });
  const head = headBlockOf(issue("T-41", "question", 1, { ticketStage: "development" }) as any, same, 0)!.question!;
  const tab = questionsModel(same).open[0]!;
  assert.deepEqual([tab.text, tab.context, tab.choices], [head.text, head.context, head.choices]);
});

test("sending sends the question drawn, with its revision for the Pilot's and none for an executor's request; only that draft is emptied", async () => {
  const s = setup(() => mission({ gestures: { answer: true }, questions: [pilotQ("q1"), pilotQ("q2")], development: { tickets: [], requests: [request("r1")] } }), { "questions.reply": () => null, "requests.answer": () => null });
  await open(s);
  const [q1, q2] = questionsModel(read(s)).open as any[];
  const r1 = questionsModel(read(s)).open[2]!;
  fieldOf(s, q1).set_value("réponse 1");
  fieldOf(s, q2).set_value("brouillon 2");
  fieldOf(s, r1).set_value("réponse r1");
  assert.equal(await s.drafts.send(q1), true);
  assert.deepEqual([fieldOf(s, q1).value(), fieldOf(s, q2).value(), fieldOf(s, r1).value()], ["", "brouillon 2", "réponse r1"]);
  await s.drafts.send(r1);
  assert.deepEqual(s.calls.filter((c) => c.action === "questions.reply" || c.action === "requests.answer").map((c) => [c.action, c.payload]), [
    ["questions.reply", { host: "a", issueKey: "T-41", questionId: "q1", text: "réponse 1", revision: 2 }],
    ["requests.answer", { host: "a", issueKey: "T-41", requestId: "r1", text: "réponse r1" }],
  ]);
  assert.equal(fieldOf(s, q2).value(), "brouillon 2", "the draft of a question not sent is as it was");
});

test("a proposal clicked fills the field and sends nothing; an empty field sends nothing", async () => {
  const s = setup(() => mission({ gestures: { answer: true }, questions: [pilotQ("q1")] }), { "questions.reply": () => null });
  await open(s);
  const q = questionsModel(read(s)).open[0]!;
  s.drafts.ensure([q]);
  s.drafts.choose(q, "Oui");
  assert.equal(fieldOf(s, q).value(), "Oui");
  assert.equal(s.count("questions.reply"), 0);
  fieldOf(s, q).set_value("  ");
  assert.equal(await s.drafts.send(q), false);
  assert.equal(s.count("questions.reply"), 0);
});

test("one send at a time: a second answer while the first is sent is refused and its draft is kept", async () => {
  let release: () => void = () => {};
  const s = setup(() => mission({ gestures: { answer: true }, questions: [pilotQ("q1"), pilotQ("q2")] }), { "questions.reply": () => new Promise((resolve) => { release = () => resolve(null); }) });
  await open(s);
  const [q1, q2] = questionsModel(read(s)).open;
  fieldOf(s, q1!).set_value("un");
  fieldOf(s, q2!).set_value("deux");
  const first = s.drafts.send(q1!);
  await new Promise((r) => setImmediate(r));
  assert.equal(await s.drafts.send(q2!), false);
  assert.equal(fieldOf(s, q2!).value(), "deux");
  assert.equal(s.count("questions.reply"), 1);
  release();
  await first;
});

test("the drafts are emptied when another ticket opens; the tab keeps the order it showed, a new question comes last, an answered one leaves", () => {
  const d = new AnswerDrafts(() => new Field(), async () => true);
  const q = (id: string) => ({ kind: "question" as const, id });
  d.ensure([q("a")]);
  d.field(q("a"))!.set_value("typed");
  assert.deepEqual(d.order([q("a"), q("b")]).map((x) => x.id), ["a", "b"]);
  assert.deepEqual(d.order([q("c"), q("b"), q("a")]).map((x) => x.id), ["a", "b", "c"], "what was shown stays where it was; the new one is last");
  assert.deepEqual(d.order([q("c"), q("a")]).map((x) => x.id), ["a", "c"]);
  assert.equal(d.field(q("a"))!.value(), "typed");
  d.clear();
  assert.equal(d.field(q("a")), undefined);
  d.ensure([q("a")]);
  assert.equal(d.field(q("a"))!.value(), "");
});

test("non-regression: the tab is yellow while a question waits and the count falls once the answer is read", async () => {
  let answered = false;
  const s = setup(() => mission({ gestures: { answer: !answered }, questions: [pilotQ("q1", answered ? { answer: "Oui" } : {})] }), { "questions.reply": () => { answered = true; return null; } });
  await open(s);
  const tab = () => tabsOf(read(s)).find((t) => t.id === "questions")!;
  assert.deepEqual([tab().yellow, tab().note], [true, WORDS.ticket.tabOpenQuestions(1)]);
  const q = questionsModel(read(s)).open[0]!;
  fieldOf(s, q).set_value("Oui");
  await s.drafts.send(q);
  assert.deepEqual([tab().yellow, tab().note], [false, null]);
});
