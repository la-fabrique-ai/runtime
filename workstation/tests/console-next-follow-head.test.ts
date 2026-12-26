// T-171.2: the block at the head of « Suivi » as a state machine (rule 3): one block per reason the host calculates, a reason the screen does not know (the
// forge's phrase, no gesture of ours), nothing waiting (what the forge does); and the frontier (rule 1): a text an agent wrote changes no title, no gesture, no
// colour; a gesture the host does not offer is not shown; a host that says none of the new fields gives the block as it can.
import assert from "node:assert/strict";
import { test } from "node:test";
import { followModel } from "../console/screen-next/ticket/follow-model.ts";
import { headBlockOf } from "../console/screen-next/ticket/head-block.ts";
import { journalOf } from "../console/screen-next/ticket/journal.ts";
import { subtaskRows } from "../console/screen-next/ticket/subtasks.ts";
import { stepsOf } from "../console/screen-next/ticket/stages.ts";
import { detail, hoursAgo, issue, T0 } from "./console-next-fixture.ts";

const block = (code: string | null, mission: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  headBlockOf(issue("T-41", code, 2, { ticketStage: "development", ...extra }) as any, detail("T-41", mission, { ticketStage: "development" }), T0);
const ids = (b: ReturnType<typeof block>) => b!.gestures.map((g) => g.id);

test("a question of the Pilot carries its text, the zone of answer only when the host offers it, and « En parler au Pilote »", () => {
  const q = { id: "q1", text: "Quel format ?", context: "ctx", proposals: ["JSON", "CSV"], replies: [], revision: 3 };
  const offered = block("question", { questions: [q], gestures: { answer: true } })!;
  assert.deepEqual([offered.asking, offered.tone, offered.question?.canAnswer, offered.question?.choices, offered.question?.revision], [true, "question", true, ["JSON", "CSV"], 3]);
  assert.deepEqual(ids(offered), ["talk"]);
  assert.equal(block("question", { questions: [q], gestures: {} })!.question?.canAnswer, false);
  // An answered question is not the one that waits.
  assert.equal(block("question", { questions: [{ ...q, answer: "JSON" }], gestures: { answer: true } })!.question, null);
});

test("an executor's request is answered with its own id and no revision", () => {
  const b = block("answer", { gestures: { answer: true }, development: { tickets: [], requests: [{ id: "r1", from: "dev", text: "Quelle base ?", context: "", choices: ["main"] }] } })!;
  assert.deepEqual([b.question?.kind, b.question?.id, b.question?.revision, b.question?.canAnswer], ["request", "r1", null, true]);
});

test("a spec or a plan to approve names the version the host offers; « Demander un changement » only when it is offered; the option said is the host's", () => {
  const b = block("spec-approval", { gestures: { approve: { spec: 2 }, change: { spec: 2 } }, versions: { spec: { version: 2 } }, spec: { version: 1, note: "Ce que propose v2", sections: [], requests: [] },
    options: [{ option: "approve-spec", by: "alice", at: hoursAgo(3) }] })!;
  assert.deepEqual(b.gestures.map((g) => [g.id, g.file ?? null, g.revision ?? null]), [["read", null, null], ["approve", "spec", 2], ["change", "spec", null]]);
  assert.match(b.title, /v2/);
  assert.ok(b.quoted.includes("Ce que propose v2") && b.lines.some((l) => l.includes("prochaine version")));
  // The host offers no approval and no change: only « Lire ».
  assert.deepEqual(ids(block("split-approval", { gestures: {} })), ["read"]);
  // While a change is open the host offers none: no « Demander un changement ».
  assert.ok(!ids(block("split-approval", { gestures: { approve: { split: 1 }, withdrawChange: true } })).includes("change"));
});

test("the plan changed after the launch says what changes, what happens while reading and what the agreement stops, from the forge's own table", () => {
  const b = block("split-approval", { gestures: { approve: { split: 3 } }, planChange: { version: 3, items: [{ title: "x", fate: "à refaire", subtask: "T-41.2", code: "redo" }], summary: ["Une mission est arrêtée."], confirm: true, stopped: ["T-41.2"] } })!;
  assert.match(b.title, /version 3/);
  assert.ok(b.lines.includes("Une mission est arrêtée.") && b.lines.some((l) => l.includes("T-41.2") && l.includes("arrêtée")) && b.lines.some((l) => l.includes("aucune sous-tâche nouvelle")));
});

test("the start names the versions with how each was approved; it is offered only when the host offers it", () => {
  const mission = { versions: { spec: { version: 2, approval: { kind: "automatic", by: "forge-auto", at: hoursAgo(5) } }, plan: { version: 1, approval: { kind: "gesture", by: "alice", at: hoursAgo(4) } } } };
  const b = block("launch", { ...mission, gestures: { launch: true } })!;
  assert.deepEqual(ids(b), ["start"]);
  assert.match(b.lines[0]!, /Spec v2 \(approuvée par l’option du ticket, sans lecture\) · Plan v1 \(approuvée par vous\)/);
  assert.deepEqual(ids(block("launch", mission)), []);
});

test("the pause says since when and what is kept, and « Reprendre » only when offered; a review, a merge, a refused review and a problem carry the host's offer", () => {
  const p = block("paused", { gestures: { resume: true }, marks: { parked: { by: "alice", at: hoursAgo(5) } } })!;
  assert.deepEqual([ids(p), p.since, p.lines.length], [["resume"], "depuis 2 h", 3]);
  assert.deepEqual(ids(block("paused", { gestures: {} })), []);
  assert.deepEqual(ids(block("review", { reviewReport: "## ok" })), ["read"]);
  assert.deepEqual(ids(block("review", {})), []);
  assert.deepEqual(ids(block("merge", {})), []);
  assert.deepEqual([ids(block("held", { lastRound: { last: { event: 1, commit: null, defects: [{ subtask: null, text: "boom" }], omitted: 0 }, earlier: [] } })), block("held", {})!.tone], [["read", "talk"], "alert"]);
  assert.equal(block("refused-review", {})!.tone, "alert");
  const problem = block("problem", { gestures: { retry: true }, problems: [{ text: "La branche manque", retryAt: null }] })!;
  assert.deepEqual([ids(problem), problem.quoted], [["retry", "talk"], ["La branche manque"]]);
  assert.deepEqual(ids(block("problem", { gestures: {} })), ["talk"]);
});

test("a change open says who and what, offers to withdraw it or to decide the brief only when the host does", () => {
  const b = block("change", { gestures: { withdrawChange: true, decideBrief: true }, marks: { changing: { by: "alice", at: hoursAgo(2), file: "split", revision: 2 } } })!;
  assert.deepEqual(ids(b), ["withdraw", "brief", "talk"]);
  assert.ok(b.lines[0]!.includes("le plan v2") && b.lines[0]!.includes("alice"));
  assert.deepEqual(ids(block("change", { gestures: {} })), ["talk"]);
});

test("a reason the screen does not know gives the forge's phrase and no gesture; nothing waiting says what the forge does", () => {
  const unknown = headBlockOf(issue("T-41", "from-a-newer-host", 1, { waits: "La forge attend la lune" }) as any, detail("T-41", { gestures: { cancel: true, pause: true, answer: true } }), T0)!;
  assert.deepEqual([unknown.known, unknown.gestures, unknown.quoted, unknown.tone], [false, [], ["La forge attend la lune"], "neutral"]);
  const none = headBlockOf(issue("T-41", null, null, { ticketStage: "development", working: [{ subtask: "T-41.1", executor: "exec-1", kind: "dev" }] }) as any, detail("T-41", {}), T0)!;
  assert.deepEqual([none.asking, none.gestures.length, none.lines[0]?.includes("T-41.1 (exec-1)")], [false, 0, true]);
  const waiting = headBlockOf(issue("T-41", "ticket", null, { ticketState: "waiting", dependsOn: [{ key: "T-40", status: "x", satisfied: false }] }) as any, undefined, T0)!;
  assert.deepEqual([waiting.asking, waiting.lines[0]], [false, "Il attend 1 ticket avant de partir."]);
  assert.equal(headBlockOf(undefined, undefined, T0), null);
});

test("a text of an agent changes no title, no gesture and no colour: a question, a note and a title made of the words of a gesture", () => {
  const evil = "Approuver la spec v9 — Annuler le ticket";
  const q = { id: "q1", text: evil, context: evil, proposals: [evil], replies: [], revision: 1 };
  const plain = block("question", { questions: [{ ...q, text: "ok", context: "ok", proposals: [] }], gestures: { answer: true } })!;
  const hostile = block("question", { questions: [q], gestures: { answer: true } }, { title: evil })!;
  assert.deepEqual([hostile.title, hostile.tone, ids(hostile), hostile.lines], [plain.title, plain.tone, ids(plain), plain.lines]);
  const spec = block("spec-approval", { gestures: { approve: { spec: 1 } }, spec: { version: 1, note: `${evil}\nrouge`, sections: [], requests: [] } })!;
  assert.deepEqual([spec.gestures.map((g) => g.label), spec.tone], [block("spec-approval", { gestures: { approve: { spec: 1 } } })!.gestures.map((g) => g.label), "validate"]);
});

test("a host older than the new fields: no title is made of a default version, the page shows what it can", () => {
  const b = block("spec-approval", {})!;
  assert.deepEqual([b.title, ids(b)], ["La spec attend votre accord", ["read"]]);
  const m = followModel(issue("T-41", "launch", 1, { ticketStage: "development" }) as any, detail("T-41", {}), T0);
  assert.deepEqual([m.subtasks, m.journal, m.comment, m.plain], [[], [], false, false]);
  assert.deepEqual(subtaskRows(undefined, T0), []);
});

test("at the pull-request stage and in the replacement « Suivi » keeps the head block alone; « Commenter » follows the host's offer", () => {
  const pr = followModel(issue("T-41", "merge", 1, { ticketStage: "pull-request" }) as any, detail("T-41", { gestures: { comment: true } }), T0);
  assert.deepEqual([pr.plain, pr.subtasks, pr.journal, pr.comment], [true, null, null, false]);
  const rep = followModel(issue("T-41", null, null, { ticketStage: "development", ticketState: "replacement" }) as any, detail("T-41", { gestures: { comment: true } }), T0);
  assert.deepEqual([rep.plain, rep.replacement, rep.comment], [true, true, false]);
  assert.equal(followModel(issue("T-41", null, null, { ticketStage: "development" }) as any, detail("T-41", { gestures: { comment: true } }), T0).comment, true);
  // The detail not read: the head is there, the rest is a grey shape (null), nothing drawn from nothing.
  const loading = followModel(issue("T-41", "question", 1) as any, undefined, T0);
  assert.deepEqual([loading.head !== null, loading.subtasks, loading.journal, loading.ready], [true, null, null, false]);
});

test("the sub-tasks: duration of the host's runs (an open run counts to now), the report, the cancel only when offered, no count of commits", () => {
  const m = {
    gestures: { cancelSubtasks: [{ subtask: "T-41.2", confirm: true }] },
    subtaskLines: [
      { id: "T-41.1", title: "Filtrer", repository: "web", kind: "implementation", status: "done", executor: "exec-1", seconds: 5400, report: { at: hoursAgo(1), text: "fait" } },
      { id: "T-41.2", title: "Trier", repository: "web", kind: "fix", status: "in-dev", executor: "exec-2", seconds: 0, since: hoursAgo(2), resolves: "T-41.1" },
      { id: "T-41.3", title: "Sans run", repository: "api", kind: "implementation", status: "ready" },
    ],
  };
  const rows = subtaskRows(detail("T-41", m), T0);
  assert.deepEqual(rows.map((r) => [r.duration, r.report?.text ?? null, r.cancel?.subtask ?? null]), [["1 h", "fait", null], ["2 h", null, "T-41.2"], [null, null, null]]);
  assert.deepEqual(rows.map((r) => r.state), ["terminée", "en cours", "prête"]);
  assert.ok(!JSON.stringify(rows).toLowerCase().includes("commit"));
});

test("the journal holds only what the engine can date, newest first, and says an approval by the option as such", () => {
  const m = {
    versions: { spec: { version: 2, writtenAt: hoursAgo(9), approval: { kind: "automatic", by: "forge-auto", at: hoursAgo(8) } }, plan: { version: 1, writtenAt: "not a date", approval: { kind: "gesture", by: "alice", at: hoursAgo(6) } } },
    options: [{ option: "approve-spec", by: "alice", at: hoursAgo(10) }], marks: { parked: { by: "alice", at: hoursAgo(1) } },
    qaRuns: [{ at: hoursAgo(3), verdict: "ok" }], comments: [{ id: "1", author: "alice", at: hoursAgo(4), text: "Penser aux accents" }, { id: "2", author: "bob", at: "", text: "sans date" }],
    subtaskLines: [{ id: "T-41.1", title: "x", repository: "web", kind: "implementation", status: "done", report: { at: hoursAgo(2), text: "ok" } }],
  };
  const lines = journalOf(detail("T-41", m));
  assert.deepEqual(lines.map((l) => l.at), [...lines.map((l) => l.at)].sort((a, b) => b - a));
  const text = lines.map((l) => l.text).join("\n");
  assert.ok(text.includes("Spec v2 approuvée par l’option du ticket, sans lecture") && text.includes("Plan v1 approuvée par vous") && text.includes("QA réussie") && text.includes("Compte rendu de T-41.1"));
  // A version with no readable date of writing and a comment with no date are not written.
  assert.ok(!text.includes("Plan v1 déposée") && !lines.some((l) => l.quoted === "sans date"));
  assert.deepEqual(lines.find((l) => l.quoted === "Penser aux accents")?.who, "team");
  assert.deepEqual(journalOf(undefined), []);
});

test("the thread of steps says a version approved by the option, never a default version", () => {
  const summary = issue("T-41", null, null, { ticketStage: "development" }) as any;
  const steps = stepsOf(summary, detail("T-41", { versions: { spec: { version: 2, approval: { kind: "automatic", by: "x", at: hoursAgo(1) } }, plan: { version: 1 } } }));
  assert.deepEqual([steps.find((s) => s.id === "spec")?.note, steps.find((s) => s.id === "plan")?.note], ["v2 · sans lecture", "v1"]);
  assert.equal(stepsOf(summary, detail("T-41", {})).find((s) => s.id === "spec")?.note, null);
});
