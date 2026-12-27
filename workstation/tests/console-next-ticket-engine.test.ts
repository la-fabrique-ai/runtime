// T-171.1: what the engine relays of the page of a ticket: the gestures the host lists (launched ticket or not), the versions it numbers and
// how each was approved, the brief a ticket comes from, the sensitivity in the host's words, and the older versions (read only). A host that
// says none of it gives the page as before. Texts are the host's and the agents': cleaned here, never read as markup.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runtime, subtask, whole } from "./console-fixture.ts";

const at = "2026-12-01T10:00:00.000Z";
const version = (revision: number, more: object = {}) => ({ revision, writtenAt: at, note: "", approvedAt: at, approvedBy: "x", ...more });
const prepared = (spec: object[], split: object[]) => ({
  phase: "launched", since: at, openedBy: "screen", interviewEnded: true, pilot: { state: "waiting", on: null, since: at }, questions: [],
  spec: { revisions: spec, text: "# Spec\n\ntexte" }, split: { revisions: split, items: [] },
});

test("the gestures the host lists are relayed as keys, with the versions they name, and nothing the host did not list", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev"), subtask("T-3.2", "ready")], actions: [
    { verb: "ticket.request-change", params: { file: "spec", revision: 2 } }, { verb: "ticket.request-change", params: { file: "split", revision: 3 } },
    { verb: "ticket.approve", params: { file: "split", revision: 4 } }, { verb: "ticket.withdraw-change", params: {} },
    { verb: "ticket.cancel-subtask", params: { subtask: "T-3.1", confirm: true, stacked: "T-3.2, T-3.3", pr: "12", partial: "T-3.4" } },
    { verb: "ticket.cancel-subtask", params: { subtask: "../x" } },
    { verb: "ticket.pass", params: { on: true, confirm: true } }, { verb: "ticket.chain", params: { on: "yes" } },
    { verb: "ticket.cancel", params: {} }, { verb: "ticket.pause", params: {} }, { verb: "ticket.a-newer-verb", params: {} },
  ] }));
  const { gestures } = (await r.action("missions.show", { issueKey: "T-3" })).data;
  assert.deepEqual(gestures, {
    approve: { split: 4 }, change: { spec: 2, split: 3 }, withdrawChange: true, cancel: true, pause: true, pass: { on: true },
    cancelSubtasks: [{ subtask: "T-3.1", confirm: true, stacked: ["T-3.2", "T-3.3"], pr: "12", partial: ["T-3.4"] }],
  });
});

test("a host that lists nothing gives no gesture, and an unversioned approval or a change of the brief is not relayed", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { actions: [{ verb: "ticket.approve", params: { file: "split" } }, { verb: "ticket.request-change", params: { file: "brief", revision: 1 } }] }));
  assert.deepEqual((await r.action("missions.show", { issueKey: "T-3" })).data.gestures, {});
});

test("a launched ticket gives the versions the host numbers and how each was approved; none is named without the host's preparation", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], mission: { spec: "# Spec", answers: null, split: "x" }, preparation: prepared(
    [version(1), version(2, { approvedBy: "forge-auto", approval: { kind: "automatic", by: "forge-auto", at, optionBy: "maintainer" } })],
    [version(1, { approval: { kind: "gesture", by: "maintainer", at } })]) }));
  const { versions } = (await r.action("missions.show", { issueKey: "T-3" })).data;
  assert.deepEqual(versions, { spec: { version: 2, approval: { kind: "automatic", by: "forge-auto", at }, writtenAt: at }, plan: { version: 1, approval: { kind: "gesture", by: "maintainer", at }, writtenAt: at } });
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], mission: { spec: "# Spec", answers: null, split: "x" } }));
  assert.equal((await r.action("missions.show", { issueKey: "T-3" })).data.versions, undefined);
});

test("the brief a ticket comes from, and the sensitivity, are read from the host's reading; an agent's control characters are cleaned", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { briefs: [{ path: "set/brief.md", hash: null, present: true }, { path: "../x", hash: null, present: true }], tour: { commit: "a".repeat(40), complete: true, sensitivity: "high\u001b[2J", subtasks: {}, steps: [] } }));
  r.put("tickets", { tickets: [{ id: "T-3", title: "Recherche", status: "dev", problems: [], briefs: ["set/brief.md", "../x"], sensitivity: "normal" }], problems: [] });
  const shown = (await r.action("issues.show", { key: "T-3" })).data;
  assert.deepEqual([shown.briefs, shown.sensitivity], [["set/brief.md"], "high[2J"]);
  const listed = (await r.action("issues.list", {})).data[0];
  assert.deepEqual([listed.briefs, listed.sensitivity], [["set/brief.md"], "normal"]);
  r.put("tickets", { tickets: [{ id: "T-3", title: "Recherche", status: "dev", problems: [] }], problems: [] });
  const older = (await r.action("issues.list", {})).data[0];
  assert.deepEqual([older.briefs, older.sensitivity], [undefined, undefined]);
});

test("tickets.withdrawChange, tickets.decideBrief and tickets.revision send the host's verbs; only `continue` is a decision, and a bad version sends nothing", async (t) => {
  const r = runtime(t);
  r.put("hello", { protocol: 1, commit: "a".repeat(40), verbs: ["ticket.withdraw-change", "ticket.decide-brief", "ticket.revision"], capabilities: [] });
  const done = { ticket: "T-3", already: false, phase: "dev", pilot: null, warnings: [] };
  r.put("ticket.withdraw-change", done);
  r.put("ticket.decide-brief", done);
  r.put("ticket.revision", { ticket: "T-3", file: "spec", revision: 1, text: "# Avant\u001b[2J", note: "la note", at });
  const w = await r.action("tickets.withdrawChange", { issueKey: "T-3" }); assert.equal(w.data, null, JSON.stringify(w));
  assert.equal((await r.action("tickets.decideBrief", { issueKey: "T-3", decision: "continue" })).data, null);
  assert.ok((await r.action("tickets.decideBrief", { issueKey: "T-3", decision: "cancel" })).error);
  const old = (await r.action("tickets.revision", { issueKey: "T-3", file: "spec", revision: 1 })).data;
  assert.deepEqual([old.text, old.note, old.revision], ["# Avant[2J", "la note", 1]);
  // An older version past the engine's bound is cut, and the text itself says so (no field of the contract does).
  r.put("ticket.revision", { ticket: "T-3", file: "spec", revision: 1, text: `${"x".repeat(262_144)}FIN`, note: "", at });
  const big = (await r.action("tickets.revision", { issueKey: "T-3", file: "spec", revision: 1 })).data;
  assert.ok(big.text.startsWith("x") && !big.text.includes("FIN") && big.text.includes("--spec") && big.text.includes("3"));
  assert.ok((await r.action("tickets.revision", { issueKey: "T-3", file: "brief", revision: 1 })).error);
  assert.ok((await r.action("tickets.revision", { issueKey: "T-3", file: "spec", revision: 0 })).error);
  assert.deepEqual([...new Set(r.calls().map((c) => c.verb).filter((v) => v.startsWith("ticket.")))], ["ticket.withdraw-change", "ticket.decide-brief", "ticket.revision"]);
  assert.deepEqual(r.calls().find((c) => c.verb === "ticket.decide-brief")!.params, { id: "T-3", decision: "continue" });
});
