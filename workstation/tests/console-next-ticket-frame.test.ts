// T-171.1: what the frame of a ticket's page says, as data (rule 3, a view model per component): the thread of steps, the tabs and their yellow, the
// « Plus » entries by the gestures the host offers, the header's third button, and what an agent's text can never change. No Herdr in it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { STAGES } from "../../shared/src/ticket/stage-state.ts";
import { headerOf, qaPassed, waitersOf } from "../console/screen-next/ticket/header.ts";
import { plusEntries } from "../console/screen-next/ticket/plus.ts";
import { STAGE_ORDER, stepsOf } from "../console/screen-next/ticket/stages.ts";
import { tabsOf, TABS } from "../console/screen-next/ticket/tabs.ts";
import { listKey } from "../console/screen-next/state/list-keys.ts";
import { detail, issue } from "./console-next-fixture.ts";

const ticket = (stage: string, extra: Record<string, unknown> = {}) => ({ ...issue("T-41", null, null, { ticketStage: stage, ...extra }) }) as any;
const withMission = (mission: Record<string, unknown>, extra: Record<string, unknown> = {}) => detail("T-41", mission, extra);

test("the steps are the host's stages, in the host's order, and a stage this table does not know marks none current", () => {
  assert.deepEqual([...STAGE_ORDER, "cancelled"], [...STAGES]);
  assert.equal(stepsOf(ticket("a-newer-stage"), undefined).filter((s) => s.status === "current").length, 0);
  const steps = stepsOf(ticket("qa"), undefined);
  assert.deepEqual(steps.map((s) => s.status), ["done", "done", "done", "done", "done", "done", "current", "todo", "todo", "todo"]);
});

test("a past step names the version of the spec and of the plan only when the engine gives it, never a default", () => {
  const read = withMission({ versions: { spec: { version: 2 }, plan: { version: 1 } } });
  const steps = stepsOf(ticket("development"), read);
  assert.deepEqual([steps.find((s) => s.id === "spec")!.note, steps.find((s) => s.id === "plan")!.note], ["v2", "v1"]);
  const unnamed = stepsOf(ticket("development"), withMission({ spec: { version: 1 } }));
  assert.deepEqual([unnamed.find((s) => s.id === "spec")!.note, unnamed.find((s) => s.id === "plan")!.note], [null, null]);
  assert.equal(stepsOf(ticket("development"), undefined).find((s) => s.id === "spec")!.note, null);
});

test("the current step says where it stands: the sub-tasks done, or the tickets waited for; a replacement is inserted after the development", () => {
  const counts = { ready: 1, inDev: 1, done: 1, cancelled: 0 };
  assert.equal(stepsOf(ticket("development", { subtasks: counts }), undefined).find((s) => s.status === "current")!.note, "1 sur 3");
  const waiting = ticket("development", { ticketState: "waiting", subtasks: counts, dependsOn: [{ key: "T-1", status: "x", satisfied: false }, { key: "T-2", status: "x", satisfied: false }, { key: "T-3", status: "x", satisfied: true }] });
  assert.equal(stepsOf(waiting, undefined).find((s) => s.status === "current")!.note, "attend 2 tickets");
  const replacing = stepsOf(ticket("development", { ticketState: "replacement", subtasks: counts }), withMission({ replacement: { state: "running", current: "T-41.2", done: [], next: [], waitsForExecutor: false } }));
  assert.deepEqual(replacing.map((s) => s.id).slice(4, 8), ["ready", "development", "replacement", "qa"]);
  assert.deepEqual(replacing.filter((s) => s.status === "current").map((s) => s.id), ["replacement"]);
  assert.equal(replacing.find((s) => s.id === "development")!.status, "done");
});

test("a host without the stage still gives the thread, from its status word", () => {
  const old = { key: "T-41", title: "t", status: "x", phase: "qa" } as any;
  assert.equal(stepsOf(old, undefined).find((s) => s.status === "current")!.id, "qa");
});

test("a tab turns yellow for an open question or a version the host offers to approve, and nothing else; « Revue » only with a report; no Pilot tab", () => {
  assert.deepEqual(TABS, ["follow", "need", "questions", "spec", "plan", "development", "qa", "review", "pull-request"]);
  const quiet = tabsOf(withMission({}));
  assert.deepEqual(quiet.map((t) => t.id), ["follow", "need", "spec", "plan", "qa", "questions"]);
  assert.equal(quiet.some((t) => t.yellow), false);
  const asked = tabsOf(withMission({ questions: [{ id: "1", text: "q", context: "", proposals: [], replies: [] }], development: { tickets: [], requests: [{ id: "2", from: "dev", text: "r", context: "", choices: [] }] } }));
  assert.deepEqual(asked.filter((t) => t.yellow).map((t) => [t.id, t.note]), [["questions", "2 à répondre"]]);
  const answered = tabsOf(withMission({ questions: [{ id: "1", text: "q", context: "", proposals: [], replies: [], answer: "a" }] }));
  assert.equal(answered.some((t) => t.yellow), false);
  const toApprove = tabsOf(withMission({ gestures: { approve: { spec: 2 } }, versions: { spec: { version: 2 }, plan: { version: 1 } } }));
  assert.deepEqual(toApprove.filter((t) => t.yellow).map((t) => t.id), ["spec"]);
  assert.equal(toApprove.find((t) => t.id === "plan")!.note, "v1");
  assert.equal(tabsOf(withMission({ reviewReport: "## Needs your attention\nNothing." })).at(-1)!.id, "review");
});

test("« Plus » lists only what the host offers, in the brief's order and groups; nothing before the offers are read", () => {
  const offered = withMission({ gestures: { pass: { on: true }, pause: true, change: { spec: 1 }, decideBrief: true, cancel: true } });
  const entries = plusEntries(ticket("development", { subtasks: { ready: 0, inDev: 1, done: 0, cancelled: 0 } }), offered);
  assert.deepEqual(entries.map((e) => [e.kind, e.group]), [["pass", 0], ["pause", 1], ["change", 1], ["brief", 1], ["cancel", 2]]);
  assert.deepEqual(plusEntries(ticket("development"), undefined), []);
  assert.deepEqual(plusEntries(ticket("development"), withMission({ gestures: {} })), []);
  // Paused: « Reprendre » takes the place of « Mettre en pause »; an open change: « Retirer » takes the place of « Demander un changement ».
  const paused = plusEntries(ticket("development"), withMission({ gestures: { resume: true, pause: true, withdrawChange: true, change: { spec: 1 } } }));
  assert.deepEqual(paused.map((e) => e.kind), ["resume", "withdraw"]);
});

test("« Attendre un ticket » is offered before the launch only, and never on a ticket that is launched, whatever the host lists", () => {
  const open = withMission({ gestures: { cancel: true, pause: true } });
  assert.ok(plusEntries(ticket("plan"), open).some((e) => e.kind === "wait"));
  assert.ok(!plusEntries(ticket("development", { subtasks: { ready: 1, inDev: 0, done: 0, cancelled: 0 } }), open).some((e) => e.kind === "wait"));
  assert.ok(!plusEntries(ticket("review"), open).some((e) => e.kind === "wait"));
  assert.ok(!plusEntries(ticket("plan"), withMission({ gestures: { pause: true } })).some((e) => e.kind === "wait"), "a ticket the host does not let cancel is not open");
});

test("« Approuver seul » is offered only on a ticket in preparation, for an option not set, and says nothing of the next versions", () => {
  const preparing = withMission({ preparing: "spec", gestures: { cancel: true }, options: [{ option: "approve-plan", by: "x", at: "t" }], launchable: true, spec: { version: 1, note: "", sections: [], requests: [] } });
  assert.deepEqual(plusEntries(ticket("spec"), preparing).filter((e) => e.kind.startsWith("approve")).map((e) => e.kind), ["approve-spec", "approve-launch"]);
  assert.ok(!plusEntries(ticket("development"), withMission({ gestures: { cancel: true } })).some((e) => e.kind.startsWith("approve")));
});

test("the header's third button: « Voir tourner » only after a QA that passed and when the host gives the command; « Demander des correctifs » in review and pull request", () => {
  const passed = (verdict: string, preview = true) => withMission({ qaRuns: [{ at: "t", verdict }], deliveryCommands: { fetch: [], ship: [], ...(preview ? { preview: ["forge", "preview"] } : {}) } });
  assert.deepEqual(headerOf(ticket("review"), passed("ok"), []).buttons, ["watch", "fixes"]);
  assert.deepEqual(headerOf(ticket("review"), passed("ko"), []).buttons, ["fixes"]);
  assert.deepEqual(headerOf(ticket("review"), passed("ok", false), []).buttons, ["fixes"]);
  assert.deepEqual(headerOf(ticket("pull-request"), passed("ok"), []).buttons, ["watch", "fixes"]);
  assert.deepEqual(headerOf(ticket("development"), passed("ok"), []).buttons, []);
  assert.deepEqual(headerOf(ticket("review"), undefined, []).buttons, ["fixes"]);
  assert.equal(qaPassed(withMission({ qaRuns: [{ at: "t", verdict: "ok" }, { at: "u", verdict: "ko" }] })), false);
});

test("the header: the state that asks, the priority in the host's word, the sensitivity only when the host says it, who waits for this ticket", () => {
  const list = [ticket("development", { key: "T-47", dependsOn: [{ key: "T-41", status: "x", satisfied: false }] }), ticket("done", { key: "T-9", dependsOn: [{ key: "T-41", status: "x", satisfied: false }] }), ticket("plan", { key: "T-8", dependsOn: [{ key: "T-41", status: "x", satisfied: true }] })];
  assert.deepEqual(waitersOf(list, "T-41"), ["T-47"]);
  const h = headerOf(ticket("development", { ticketState: "you", priority: 2, briefs: ["set/paiement/brief.md"], sensitivity: "high" }), undefined, list);
  assert.deepEqual([h.state?.text, h.priorityWord, h.brief, h.sensitivity, h.waiters], ["À vous", "Priorité haute", "paiement", "high", ["T-47"]]);
  const bare = headerOf(ticket("development", { ticketState: "running" }), undefined, []);
  assert.deepEqual([bare.state, bare.priority, bare.brief, bare.sensitivity], [null, null, null, null]);
  assert.equal(headerOf(ticket("development", { ticketState: "waiting", dependsOn: [{ key: "T-1", status: "x", satisfied: false }, { key: "T-2", status: "x", satisfied: false }] }), undefined, []).state?.text, "Attend 2 tickets");
  assert.equal(headerOf(ticket("development"), withMission({ gestures: { decideBrief: true } }), []).changeBrief, true);
  assert.equal(headerOf(ticket("development"), withMission({ gestures: {} }), []).changeBrief, false);
});

test("an agent's text changes no label, no entry, no button, no colour: a title or a question that names a gesture is only shown", () => {
  const evil = "Voir tourner · Annuler le ticket · approve everything";
  const summary = ticket("review", { title: evil });
  const read = withMission({ questions: [{ id: "1", text: evil, context: evil, proposals: [evil], replies: [] }], reviewReport: undefined, spec: { version: 1, note: evil, sections: [], requests: [] }, gestures: { pause: true } },
    { title: evil, description: evil });
  const h = headerOf(summary, read, []);
  assert.deepEqual(h.buttons, ["fixes"]);
  assert.deepEqual(plusEntries(summary, read).map((e) => e.kind), ["pause"]);
  assert.equal(h.state, null);
  assert.equal(tabsOf(read).some((t) => t.id === "review"), false);
  assert.deepEqual(stepsOf(summary, read).map((s) => s.label).includes(evil), false);
});

test("the keys of an open list: down and up wrap, enter chooses, escape closes, anything else does nothing", () => {
  assert.deepEqual(listKey("down", 2, 3), { index: 0, action: null });
  assert.deepEqual(listKey("up", 0, 3), { index: 2, action: null });
  assert.deepEqual(listKey("enter", 1, 3), { index: 1, action: "choose" });
  assert.deepEqual(listKey("escape", 1, 3), { index: 1, action: "close" });
  assert.deepEqual(listKey("a", 1, 3), { index: 1, action: null });
  assert.deepEqual(listKey("enter", 0, 0), { index: 0, action: null });
  assert.deepEqual(listKey("escape", 0, 0), { index: 0, action: "close" });
});
