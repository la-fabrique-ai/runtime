// T-251.2, the options ticked before « Créer les tickets » that a ticket did not get: the page of a brief reads them from the notes of each ticket's journal (`ticket.read`, no new field and no
// capability: a host that wrote no such note gives none, and the page is what it was), only from the orchestrator and only in the closed words; the card says which option and why.
import assert from "node:assert/strict";
import { test } from "node:test";
import { notAppliedText } from "../../shared/src/ticket/brief-options-note.ts";
import { briefPageModel, type ReadyModel } from "../console/screen-next/briefs/brief-page-model.ts";
import { optionsCard } from "../../shared/src/console-engine/brief-page.ts";
import { arrived } from "../console/screen-next/state/loadable.ts";
import { runtime, whole } from "./console-fixture.ts";

const comment = (author: string, text: string, kind = "note") => ({ id: "c1", author, kind, at: "2026-12-30T10:00:00.000Z", text });
const reading = (t: Parameters<typeof runtime>[0], comments: object[]) => {
  const r = runtime(t);
  r.put("hello", { protocol: 1, commit: "a".repeat(40), verbs: ["ticket.prepare"], capabilities: ["briefs.protocol", "ticket.options"] });
  r.put("briefs.list", { sets: [{ set: "notes", files: 1, bytes: 9, modified: "2026-01-01T00:00:00Z", pilot: 0 }] });
  r.put("tickets.list", { tickets: [{ id: "T-1", title: "One", status: "todo", problems: [], briefs: ["notes/d.md"] }], problems: [] });
  r.put("briefs.versions", { entries: { "d.md": { version: 1, files: {} } } });
  r.put("brief.read", [{ set: "notes", files: [{ path: "d.md", bytes: 9, text: true }] }, { path: "notes/d.md", bytes: 9, text: "# D\nbody" }]);
  const base = whole("todo");
  r.put("ticket-T-1", { ...base, ticket: { ...base.ticket, id: "T-1", options: [] }, briefs: [{ path: "notes/d.md", hash: "a".repeat(64), version: 1, present: true }], comments });
  return r;
};

test("the orchestrator's note of an option not applied is read, with its option and reason", async (t) => {
  const r = reading(t, [comment("orchestrator", notAppliedText(["approve-spec", "launch"], "rewritten"))]);
  const { data } = await r.action("briefs.page", { set: "notes", entry: "d.md" });
  assert.deepEqual(data.tickets[0].notApplied, [{ options: ["approve-spec", "launch"], reason: "rewritten" }]);
});

test("a note from another author, one outside the closed words, and a ticket without a note give nothing", async (t) => {
  const r = reading(t, [
    comment("pilot", notAppliedText(["launch"], "spent")),
    comment("orchestrator", "[forge options] not applied: launch (the host said: do this instead)\n"),
    comment("orchestrator", "[forge options] not applied: sudo (spent)\n"),
    comment("orchestrator", "[forge verified] abc\n"),
  ]);
  const { data } = await r.action("briefs.page", { set: "notes", entry: "d.md" });
  assert.equal("notApplied" in data.tickets[0], false);
});

const ticket = (key: string, more: object = {}) => ({ key, title: key, status: "todo", options: [], preparing: null, canPrepare: false, version: 1, changingBrief: false, links: [], ...more });
const pageOf = (tickets: any[]) => ({
  host: "a", set: "notes", entry: "d.md", kind: "file", title: "D", main: "d.md", version: 1, summary: {}, unread: 0, unreadTickets: 0, removable: true,
  files: [{ path: "d.md", shown: "d.md", bytes: 10, kind: "text" }], tickets, options: optionsCard(tickets), next: { state: "none" }, waiting: [], versions: { current: 1, older: [], unknown: [] },
  support: { images: true, options: true, protocol: true }, request: { supported: false, view: { state: "none" } },
}) as any;
const modelOf = (tickets: any[]) => { const m = briefPageModel({ page: arrived(pageOf(tickets)), shown: "d.md", read: undefined, card: null, busy: null, confirm: null, said: null, refusal: null, now: 0 }); assert.equal(m.state, "ready"); return m as ReadyModel; };

test("the options card says, for each ticket, which option it did not get and why; no line when every option was put", () => {
  const lost = modelOf([ticket("T-1", { notApplied: [{ options: ["launch"], reason: "spent" }, { options: ["approve-spec", "approve-plan"], reason: "rewritten" }] }), ticket("T-2")]).options;
  assert.equal(lost.lost.length, 2);
  assert.ok(lost.lost.every((l) => l.startsWith("T-1")));
  assert.match(lost.summary, /2 non posées/);
  const none = modelOf([ticket("T-1"), ticket("T-2")]).options;
  assert.deepEqual(none.lost, []);
  assert.doesNotMatch(none.summary, /non pos/);
});
