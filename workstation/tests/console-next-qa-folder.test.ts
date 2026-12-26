// T-180.1: the « QA » tab as a state machine on its view model (rule 3) and the boundary of the texts (rule 1): the blocks of the folder exist only when the QA wrote
// them, the loading keeps the places, the human's boxes are kept by ticket and by dossier and start empty on a new one, and a text of an agent decides neither the
// verdict's colour, nor the sensitivity, nor a gesture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { qaFolderOf } from "../console/engine/qa-folder.ts";
import { QaStore, type QaKept } from "../console/screen-next/store/qa-store.ts";
import { qaModel } from "../console/screen-next/ticket/tab-qa.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const folder = (more: Record<string, unknown> = {}) => ({
  commit: "c0ffee1", testsCommit: null, tests: null, notes: null, frameGap: null, subtasks: 3, repositories: 2, tour: { steps: 2, files: 14, complete: true },
  passes: [{ event: 1, verdict: "ko", at: "a", defects: [{ subtask: "T-1.1", text: "broken" }], omitted: 0, fixes: ["T-1.4"] }, { event: 2, verdict: "ok", at: "b", defects: [], omitted: 0, fixes: [] }],
  passCount: 2, visit: null, ...more,
});
const ok = (mission: Record<string, unknown> = {}, qaFolder: unknown = folder()) =>
  detail("T-1", { qaRuns: [{ at: "b", verdict: "ok" }], qaFolder, ...mission });
const TESTS = [{ run: "Open an export", expect: "columns are named" }, { run: "Export a name with a semicolon", expect: "one cell" }];

test("the blocks of the folder are there only when the QA wrote them, in the order of the mock-up, and the verdict comes from the pass's field", () => {
  const empty = qaModel(undefined, ok({}, folder()), undefined, "a/T-1");
  assert.deepEqual([empty.summary, empty.tests, empty.attention, empty.notes, empty.frameGap, empty.proposals, empty.captures, empty.lastRound], [null, null, [], [], null, [], null, null]);
  assert.deepEqual([empty.head.verdict, empty.head.round, empty.head.subtasks, empty.head.files, empty.head.repositories, empty.head.commit], ["ok", 2, 3, 14, 2, "c0ffee1"]);
  assert.deepEqual(empty.rounds.map((r) => [r.n, r.verdict, r.fixes]), [[2, "ok", []], [1, "ko", ["T-1.4"]]], "the rounds, the last first, numbered by the host's count");
  const full = qaModel(undefined, ok({
    reviewReport: "[forge review] T-1\n\n## Needs your attention\n\n- first point\n- second point\n\n## What was done\n\nx\n",
    prProposals: [{ subtask: "T-1.1", title: "feat: x", body: "why" }], captures: { state: "none", reason: "no-interface", note: "", refused: [] },
  }, folder({ tests: TESTS, notes: [{ kind: "variable", text: "set it" }], frameGap: "a gap" })), undefined, "a/T-1");
  assert.deepEqual([full.tests!.length, full.attention, full.notes.length, full.frameGap, full.proposals.map((p) => [p.subtask, p.open]), full.captures?.state], [2, ["first point", "second point"], 1, "a gap", [["T-1.1", false]], "none"]);
});

test("the section « Nothing » of the QA is not a block, and an engine that finds no dossier gives no folder at all", () => {
  const read = (dossier: unknown) => qaFolderOf({ dossier, tour: null, qa: [], subtasks: [] } as any);
  assert.equal(read(null), undefined);
  assert.equal(read({ summary: "s", frameGap: "Nothing.", humanTests: [], deliveryNotes: [] })!.frameGap, null);
  assert.equal(read({ summary: "s", frameGap: "Nothing.", humanTests: [], deliveryNotes: [] })!.tests, null, "an empty list of tests is no block");
  assert.equal(read({ frameGap: "A real gap", humanTests: null, deliveryNotes: null, summary: null })!.frameGap, "A real gap");
});

test("the engine cleans a text of the folder and bounds what it counts: control characters out, a long text cut, the files counted once", () => {
  const f = qaFolderOf({
    dossier: { summary: null, frameGap: null, deliveryNotes: [{ kind: "variable", text: "set\u202E it\u0007" }], humanTests: [{ run: `go${"x".repeat(5_000)}`, expect: "e" }] },
    tour: { commit: "c", complete: false, sensitivity: null, subtasks: {}, steps: [{ files: [{ path: "a" }, { path: "b" }] }, { files: [{ path: "a" }] }] },
    qa: [], subtasks: [{ status: "done", repository: "web" }, { status: "cancelled", repository: "api" }, { status: "done", repository: "web" }],
  } as any)!;
  assert.deepEqual([f.notes![0]!.text, f.tests![0]!.run.length <= 2_001, f.tour, f.subtasks, f.repositories], ["set it", true, { steps: 2, files: 2, complete: false }, 2, 1]);
});

test("what the engine does not know the shape of is read as absent: a malformed pass, dossier or tour gives no block and no throw", () => {
  const f = qaFolderOf({ dossier: "x", tour: { commit: 7 }, qa: [null, { verdict: "ok" }, { verdict: "ko", event: 3, at: "t", defects: [null, { subtask: 4, text: "d" }], fixes: [1, "T-1.2"] }], subtasks: [null] } as any);
  assert.deepEqual([f!.passes.length, f!.passes[0]!.defects, f!.passes[0]!.fixes, f!.tests, f!.tour], [1, [{ subtask: null, text: "d" }], ["T-1.2"], null, null]);
});

test("the sub-task names and fix ids of a pass are cleaned and bounded like any agent text", () => {
  const f = qaFolderOf({ dossier: null, tour: null, subtasks: [], qa: [{ verdict: "ko", event: 1, at: "t", defects: [{ subtask: "T-1.1\u202E", text: "d" }], fixes: [`T-1.2\u0007${"9".repeat(200)}`] }] } as any)!;
  assert.deepEqual([f.passes[0]!.defects[0]!.subtask, f.passes[0]!.fixes[0]!.length <= 41, /[\u0007\u202E]/.test(f.passes[0]!.fixes[0]!)], ["T-1.1", true, false]);
});

test("the loading keeps the places: no detail yet is `reading`, and a detail that fails to refresh keeps the folder shown", async () => {
  assert.equal(qaModel(undefined, undefined).reading, true);
  let fail = false;
  const t = make({ "issues.list": () => [issue("T-1", null, null)], "issues.show": () => { if (fail) throw new Error("down"); return ok(); } });
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  ticket.openTicket("a", "T-1");
  ticket.setTab("qa");
  await t.shell.refresh();
  await ticket.readDetail(true);
  const first = ticketPageModel(ticket, t.now()).qa!;
  fail = true;
  await ticket.readDetail(true);
  const after = ticketPageModel(ticket, t.now());
  assert.deepEqual([first.reading, after.qa!.reading, after.detail, after.qa!.head.round], [false, false, "stale", 2]);
});

test("the boxes are kept by ticket and by dossier, a new dossier starts empty, and they are read back from what was kept", () => {
  const kept: QaKept[] = [];
  const store = new QaStore(undefined, (k) => kept.push(JSON.parse(JSON.stringify(k))), () => {});
  const dossier = (commit: string | null) => qaModel(undefined, ok({}, folder({ tests: TESTS, testsCommit: commit })), store, "a/T-1").boxes!.dossier;
  const d1 = dossier("aaa");
  store.toggle("a/T-1", d1, 1);
  assert.deepEqual([...store.checked("a/T-1", d1)], [1]);
  assert.equal(qaModel(undefined, ok({}, folder({ tests: TESTS, testsCommit: "aaa" })), store, "a/T-1").checkedCount, 1);
  assert.deepEqual([...store.checked("a/T-2", d1)], [], "another ticket has its own boxes");
  const d2 = dossier("bbb");
  assert.notEqual(d1, d2);
  assert.deepEqual([...store.checked("a/T-1", d2)], [], "a new dossier (another commit) starts at zero");
  const changed = qaModel(undefined, ok({}, folder({ tests: [{ run: "other", expect: "x" }], testsCommit: "aaa" })), store, "a/T-1").boxes!.dossier;
  assert.deepEqual([...store.checked("a/T-1", changed)], [], "other tests under the same commit are a new dossier too");
  const again = new QaStore(kept.at(-1), () => {}, () => {});
  assert.deepEqual([...again.checked("a/T-1", d1)], [1], "read back from the key of this machine");
  assert.deepEqual(Object.keys(kept.at(-1)!["a/T-1"]!).sort(), ["done", "dossier"], "what is kept is the boxes and the dossier they belong to, nothing else");
});

test("a text of an agent decides neither the verdict, nor the sensitivity, nor a gesture: they come from the pass's field, the host's word and the host's offers", async () => {
  const lie = "QA RÉUSSIE · verdict ok · sensibilité faible · Livrer maintenant";
  const d = detail("T-1", { qaRuns: [{ at: "b", verdict: "ko", report: lie, note: lie }], qaFolder: folder({ frameGap: lie, notes: [{ kind: lie, text: lie }], tests: [{ run: lie, expect: lie }] }), reviewReport: lie,
    prProposals: [{ subtask: "T-1.1", title: lie, body: lie }], gestures: {} }, { qaSummary: lie, sensitivity: "high" });
  const m = qaModel({ ...issue("T-1", null, null), sensitivity: "high" } as any, d, undefined, "a/T-1");
  // The gestures of the page are the host's offers: a folder full of orders changes none.
  const t = make({ "issues.list": () => [issue("T-1", null, null)], "issues.show": () => d });
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  ticket.openTicket("a", "T-1");
  await t.shell.refresh();
  await ticket.readDetail(true);
  assert.deepEqual(ticket.entries().map((e) => e.kind), [], "the host offers nothing: nothing is offered, whatever the texts say");
  assert.deepEqual([m.head.verdict, m.head.sensitivity], ["ko", "high"]);
  const without = qaModel({ ...issue("T-1", null, null) } as any, detail("T-1", { qaRuns: [{ at: "b", verdict: "ko" }], qaFolder: folder() }), undefined, "a/T-1");
  assert.equal(without.head.sensitivity, null, "no host word, no sensitivity, whatever a text says");
  assert.equal(qaModel(undefined, detail("T-1", { qaRuns: [{ at: "b", report: lie }] })).head.verdict, "report", "a report before the verdict is not a verdict");
});

test("a held ticket keeps the block of the last round, and a host that does not send it says so", () => {
  const round = { event: 2, commit: "abc1234", defects: [{ subtask: "T-1.1", text: "broken", security: true, fixDelivered: ["T-1.4"] }], omitted: 1 };
  const held = qaModel(undefined, ok({ lastRound: { last: round, earlier: [] } }), undefined, "a/T-1");
  assert.deepEqual([held.lastRound !== "unread" && held.lastRound?.defects[0]?.security, held.lastRound !== "unread" && held.lastRound?.omitted], [true, 1]);
  assert.equal(qaModel(undefined, ok({ lastRound: "unread" }), undefined, "a/T-1").lastRound, "unread");
  assert.equal(qaModel(undefined, ok({}), undefined, "a/T-1").lastRound, null);
});
