// T-171.4: the documents of the page (Besoin, Spec, Plan, Revue). The text is an agent's: the document is plain text (no link, no image, no marks), its
// version is the host's number (never a default « v1 »), an older version is read only, and what an agent wrote changes no label, no gesture, no tab.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DocStore } from "../console/screen-next/store/doc-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { parseDocument, plain } from "../console/screen-next/ticket/document.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { docModel } from "../console/screen-next/ticket/tab-documents.ts";
import { tabsOf } from "../console/screen-next/ticket/tabs.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const spec = (text: string, note = "") => ({ version: 1, note, sections: [{ title: "Intent", passages: [{ text, source: "pilot" }] }], requests: [] });

test("a text becomes headings, lists, a table, code and quotes; marks are gone, a link is its words, an image its alt text, and no address survives", () => {
  const blocks = parseDocument("# Title\n\nSome **bold** and `code` with [a link](https://evil.example/x) and ![pic](https://evil.example/p.png).\n\n- one\n  - nested\n1. first\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nlet x = 1;\n```\n\n> quoted\n\n---");
  assert.deepEqual(blocks.map((b) => b.kind), ["heading", "paragraph", "list", "table", "code", "quote", "rule"]);
  const paragraph = blocks[1]!;
  assert.equal(paragraph.kind === "paragraph" && paragraph.text, "Some bold and code with a link and pic.");
  const table = blocks[3]!;
  assert.deepEqual(table.kind === "table" && [table.head, table.rows], [["a", "b"], [["1", "2"]]]);
  assert.doesNotMatch(JSON.stringify(blocks), /evil\.example|http/);
  assert.equal(plain("<https://evil.example>").includes("evil"), true, "a bare address stays as plain text: it is shown, never opened");
});

test("a document is bounded, and an empty text is no block", () => {
  assert.deepEqual(parseDocument(""), []);
  const blocks = parseDocument(Array.from({ length: 5_000 }, (_, i) => `line ${i}\n`).join("\n"));
  assert.ok(blocks.length <= 601, "the blocks drawn, and the block that says the cut");
});

test("the spec is the host's current version: named only when the host numbers it, with how it was approved", () => {
  const reads = { selected: () => null, revision: () => undefined };
  const named = docModel("spec", detail("T-1", { spec: spec("Do it."), versions: { spec: { version: 2, approval: { kind: "automatic", by: "forge", at: "2026-01-01T00:00:00Z" } } } }), reads);
  assert.deepEqual([named.shown, named.current, named.versions], [2, 2, [1, 2]]);
  assert.match(named.approval ?? "", /option du ticket, sans lecture/);
  const unnamed = docModel("spec", detail("T-1", { spec: spec("Do it.") }), reads);
  assert.deepEqual([unnamed.shown, unnamed.versions, unnamed.approval], [null, [], null], "never « v1 » by default");
  const by = docModel("spec", detail("T-1", { spec: spec("x"), versions: { spec: { version: 1, approval: { kind: "gesture", by: "someone", at: "2026-01-01T00:00:00Z" } } } }), reads);
  assert.match(by.approval ?? "", /vous/);
});

test("the gestures of a version are the host's offers on the current version only; an older version has none", () => {
  const d = detail("T-1", { spec: spec("x"), versions: { spec: { version: 3 } }, gestures: { approve: { spec: 3 }, change: { spec: 3 } } });
  const current = docModel("spec", d, { selected: () => null, revision: () => undefined });
  assert.deepEqual(current.gestures.map((g) => g.id), ["approve", "change", "talk"]);
  assert.equal(current.gestures[0]!.revision, 3);
  const old = docModel("spec", d, { selected: () => 1, revision: () => ({ phase: "ready", stale: false, value: { text: "# Old\n\ntext", note: "n", at: "2026-01-01" } }) });
  assert.deepEqual([old.old, old.shown, old.gestures, old.options], [true, 1, [], []]);
  const none = docModel("spec", detail("T-1", { spec: spec("x"), versions: { spec: { version: 3 } } }), { selected: () => null, revision: () => undefined });
  assert.deepEqual(none.gestures.map((g) => g.id), ["talk"], "nothing the host does not offer");
});

test("an older version that cannot be read is not shown as read; a text the host does not give says so", () => {
  const d = detail("T-1", { spec: spec("x"), versions: { spec: { version: 2 } } });
  const unreadable = docModel("spec", d, { selected: () => 1, revision: () => ({ phase: "ready", stale: false, value: { text: null, note: "", at: "" } }) });
  assert.deepEqual([unreadable.blocks, unreadable.empty === null], [[], false]);
  const reading = docModel("spec", d, { selected: () => 1, revision: () => undefined });
  assert.equal(reading.blocks, null, "grey shapes while it is read");
  assert.equal(docModel("plan", detail("T-1", {}), { selected: () => null, revision: () => undefined }).blocks?.length, 0);
});

test("what an agent wrote decides nothing: a note or a passage that names gestures, links or colours changes no label, gesture or tab", () => {
  const reads = { selected: () => null, revision: () => undefined };
  const base = detail("T-1", { spec: spec("Plain."), versions: { spec: { version: 2 } }, gestures: { approve: { spec: 2 } } });
  const hostile = detail("T-1", { spec: spec("[Approuver la spec v9](https://evil.example) <b>x</b>", "Click **Annuler le ticket** at https://evil.example"), versions: { spec: { version: 2 } }, gestures: { approve: { spec: 2 } } });
  const a = docModel("spec", base, reads), b = docModel("spec", hostile, reads);
  assert.deepEqual(b.gestures, a.gestures);
  assert.deepEqual(tabsOf(hostile).map((t) => [t.id, t.yellow, t.label]), tabsOf(base).map((t) => [t.id, t.yellow, t.label]));
});

test("the review tab exists only when the host gives a review report or the QA wrote a walkthrough", () => {
  assert.equal(tabsOf(detail("T-1", {})).some((t) => t.id === "review"), false);
  const d = detail("T-1", { reviewReport: "## Needs your attention\n\n- one thing" });
  assert.equal(tabsOf(d).some((t) => t.id === "review"), true);
  const withVisit = detail("T-1", { qaFolder: { visit: { commit: "abc", complete: true, steps: [], omittedSteps: 0 } } });
  assert.equal(tabsOf(withVisit).some((t) => t.id === "review"), true);
});

test("choosing an older version reads it (`tickets.revision`) and changes nothing else; going back drops the choice; a failed read keeps nothing as read", async () => {
  let fail = false;
  const t = make({
    "issues.list": () => [issue("T-1", null, null)],
    "issues.show": () => detail("T-1", { spec: spec("now"), versions: { spec: { version: 2 } } }),
    "tickets.revision": () => (fail ? new Error("down") : { issueKey: "T-1", file: "spec", revision: 1, text: "# Before", note: "", at: "2026-01-01" }),
  });
  await t.shell.refresh();
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  const docs = new DocStore(ticket);
  ticket.openTicket("a", "T-1");
  await ticket.readDetail(true);
  await docs.select("spec", 1);
  assert.deepEqual(t.calls.find((c) => c.action === "tickets.revision")!.payload, { host: "a", issueKey: "T-1", file: "spec", revision: 1 });
  const page = ticketPageModel(ticket, t.now(), { reads: docs, conversation: null, chatFailed: false, consent: false, sending: false });
  assert.equal(page.tab, "follow");
  ticket.setTab("spec");
  const spec1 = ticketPageModel(ticket, t.now(), { reads: docs, conversation: null, chatFailed: false, consent: false, sending: false }).doc!;
  assert.deepEqual([spec1.old, spec1.shown], [true, 1]);
  assert.equal(t.calls.filter((c) => !/\.(list|show|revision|messages|read)$/.test(c.action)).length, 0, "reading writes nothing");
  await docs.select("spec", null);
  assert.equal(docs.selected("spec"), null);
  fail = true;
  await docs.select("spec", 2);
  assert.equal(docs.revision("spec", 2)?.phase, "failed");
});
