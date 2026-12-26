// T-171.4: the long texts of agents that the tabs of the page of a ticket draw (spec, plan, review report, pull-request proposals,
// QA report, requests) are cleaned by the engine, which is the frontier: the screen cleans nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { consoleTicketText } from "../console/engine/ticket-text.ts";
import { runtime, subtask, whole } from "./console-fixture.ts";

const at = "2026-12-01T10:00:00.000Z";
const bad = "a\u202Eb\u200Bc\x1b[2Jd\u2066e";
const clean = "abc[2Jde";

test("the spec, plan, review report, proposals, QA report and requests are cleaned by the engine", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("human-review", {
    subtasks: [subtask("T-3.1", "done", { title: bad, text: `${bad}\n\nbody` })],
    mission: { spec: `# T${bad}\n\n${bad}`, answers: null, split: "x" },
    reviewReport: { id: "000009", at, text: bad }, prProposals: [{ subtask: "T-3.1", title: bad, body: bad, comment: "000008", at }],
    requests: [{ id: "r1", subtask: "T-3.1", text: bad, recommended: bad, answer: bad, revision: 0 }],
    comments: [{ id: "000001", at, kind: "qa-report", author: "qa", subtask: "T-3.1", text: bad }],
  }));
  const res = await r.action("missions.show", { issueKey: "T-3" }); const d = res.data;
  const all = JSON.stringify(d);
  assert.doesNotMatch(all, /[\u202E\u200B\u2066\x1b]/);
  assert.equal(d.spec.sections[0].passages[0].text, clean);
  assert.equal(d.reviewReport, clean);
  assert.equal(d.prProposals[0].body, clean);
  assert.equal(d.qaRuns[0].report, clean);
  assert.equal(d.development.requests[0].text, clean);
});

test("the ticket's description is cleaned, with or without a QA summary", async (t) => {
  const r = runtime(t);
  const w = whole("human-review");
  r.put("ticket-T-3", { ...w, ticket: { ...w.ticket, description: bad } });
  assert.equal((await r.action("issues.show", { key: "T-3" })).data.description, clean);
});

test("the Pilot conversation's messages are cleaned by the engine", async (t) => {
  const r = runtime(t);
  r.put("pilot.messages", { session: "idle", accepts: true, truncated: false, messages: [{ who: "pilot", at, text: bad }] });
  const m = (await r.action("pilot.messages", {})).data.messages[0];
  assert.equal(m.shown, clean);
  assert.equal(m.text, bad, "the text stays as stored: the read-back of a send compares it with the typed text");
  assert.equal(m.at, at);
});

test("a message with a zero-width joiner keeps its text as stored and is cleaned only in `shown`", async (t) => {
  const r = runtime(t);
  const text = "ok 👨‍👩‍👧 fine";
  r.put("pilot.messages", { session: "idle", accepts: true, truncated: false, messages: [{ who: "human", at, text }] });
  const m = (await r.action("pilot.messages", {})).data.messages[0];
  assert.equal(m.text, text);
  assert.equal(m.shown, "ok 👨👩👧 fine");
});

test("the QA dossier's summary is its own cleaned field of the detail, absent without one", async (t) => {
  const r = runtime(t);
  const w = whole("human-review");
  r.put("ticket-T-3", { ...w, dossier: { ...(w as any).dossier, summary: bad } });
  assert.equal((await r.action("issues.show", { key: "T-3" })).data.qaSummary, clean);
  r.put("ticket-T-3", { ...w, dossier: null });
  assert.equal((await r.action("issues.show", { key: "T-3" })).data.qaSummary, undefined);
});

test("the QA summary shown instead of the description is cleaned like the other agent texts", () => {
  const shown = consoleTicketText("d", { summary: "hello\u202Eevil\u200Bx\u001b[2J" });
  assert.doesNotMatch(shown, /[\u202E\u200B\x1b]/);
});
