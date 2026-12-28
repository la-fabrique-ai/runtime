// T-202.1: the card of an executor (a state machine): its badge, what it is busy with, since when, and the ticket a click opens, for each situation; the ticket of a
// CI run comes from its branch name, and a name that has not the form opens none (a security boundary: a branch name is a text of the machine).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TeamMember } from "../console/engine/contract.ts";
import { branchTicket, cutTitle } from "../console/screen-next/team/branch-ticket.ts";
import { cardOf, cardsOf } from "../console/screen-next/team/executor-card.ts";

const at = "2026-12-26T09:00:00.000Z";
const FP = "0123456789abcdef".repeat(4);
const titles = new Map([["T-7", "Page Équipe"]]);
const member = (more: Partial<TeamMember> = {}): TeamMember => ({ name: "ex-1", kind: "executor", present: true, session: "none", mission: null, ...more });

test("a working executor says its sub-task and the title of its ticket, carries no date, and a click opens the ticket", () => {
  const card = cardOf(member({ session: "working", mission: { kind: "dev", ticket: "T-7", subtask: "T-7.2" } }), titles);
  assert.deepEqual([card.badge, card.since, card.opens], ["working", null, "T-7"]);
  assert.deepEqual(card.doing, { kind: "subtask", mission: "dev", subtask: "T-7.2", ticket: "T-7", ticketTitle: "Page Équipe" });
});

test("a ticket the list does not hold gives no title, and a mission ticket that is not a key opens nothing", () => {
  assert.equal((cardOf(member({ mission: { kind: "qa", ticket: "T-9", subtask: "T-9" } }), titles).doing as any).ticketTitle, null);
  const odd = cardOf(member({ mission: { kind: "dev", ticket: "../x", subtask: "a" } }), titles);
  assert.deepEqual([odd.opens, (odd.doing as any).ticketTitle], [null, null]);
});

test("a free executor says it is prepared, with the version cut to seven characters and the date; unprepared, it says nothing of a version", () => {
  const card = cardOf(member({ prepare: { state: "prepared", fingerprint: FP, at, seconds: 12 } }), titles);
  assert.deepEqual([card.badge, card.doing, card.opens], ["free", { kind: "free", prepared: { version: "0123456", at } }, null]);
  assert.deepEqual(cardOf(member({ prepare: { state: "prepared", fingerprint: null, at, seconds: 1 } }), titles).doing, { kind: "free", prepared: { version: null, at } });
  assert.deepEqual(cardOf(member(), titles).doing, { kind: "free", prepared: null });
});

test("a CI run says its repository and branch, and opens the ticket its branch names", () => {
  const card = cardOf(member({ ci: { repository: "runtime", branch: "agent/T-7.2" } }), titles);
  assert.deepEqual([card.badge, card.opens, card.since], ["working", "T-7", null]);
  assert.deepEqual(card.doing, { kind: "ci", repository: "runtime", branch: "agent/T-7.2", ticket: "T-7", subtask: "T-7.2", ticketTitle: "Page Équipe" });
});

test("a branch name that has not the form agent/T-<n>.<m> opens no ticket", () => {
  for (const branch of ["main", "agent/T-7", "agent/T-7.2/x", "agent/T-7.2\n", "x/agent/T-7.2", "agent/T-7.2; rm -rf", "agent/T-0.1", "agent/T-.1", "agent/t-7.1", "agent/../T-7.1", "agent/T-7.1\u001b[2J", "agent/T-7.01", "agent/T-99999999999.1"]) {
    assert.equal(branchTicket(branch), null, branch);
    assert.equal(cardOf(member({ ci: { repository: "r", branch } }), titles).opens, null, branch);
  }
  assert.deepEqual(branchTicket("agent/T-196.3"), { ticket: "T-196", subtask: "T-196.3" });
  assert.equal(branchTicket(undefined), null);
});

test("a preparation to redo, a failed one, a rebuild under way and one awaited are busy states with the date the member carries", () => {
  const redo = cardOf(member({ prepare: { state: "redo", fingerprint: FP, at, seconds: 0 } }), titles);
  assert.deepEqual([redo.badge, redo.doing, redo.since], ["working", { kind: "preparing" }, at]);
  const failed = cardOf(member({ prepare: { state: "failed", fingerprint: null, at, seconds: 3, tail: "boom" } }), titles);
  assert.deepEqual([failed.badge, failed.doing.kind], ["aside", "prepare-failed"]);
  const going = cardOf(member({ rebuild: { state: "rebuilding", step: "clones", since: at } }), titles);
  assert.deepEqual([going.badge, going.doing, going.since], ["working", { kind: "rebuilding", step: "clones" }, at]);
  const queued = cardOf(member({ rebuild: { state: "queued", behind: "ex-2", since: null } }), titles);
  assert.deepEqual([queued.badge, queued.doing, queued.since], ["working", { kind: "queued", behind: "ex-2" }, null]);
});

test("an executor set aside is `aside`, a redone one is `redone`, and neither opens a ticket", () => {
  for (const [state, badge] of [["human", "aside"], ["redo", "aside"], ["redone", "redone"]] as const) {
    const card = cardOf(member({ session: "unknown", aside: { state, reason: "lost-twice", since: at } }), titles);
    assert.deepEqual([card.badge, card.since, card.opens, card.doing], [badge, at, null, { kind: "aside", state, reason: "lost-twice" }]);
  }
});

test("an executor redone or to redo that holds a mission or a CI pass says it, keeps the aside badge and opens its ticket", () => {
  const aside = { state: "redone", reason: "lost-twice", since: at } as const;
  const m = cardOf(member({ aside, mission: { kind: "dev", ticket: "T-7", subtask: "T-7.2" } }), titles);
  assert.deepEqual([m.badge, m.doing.kind, m.opens], ["redone", "subtask", "T-7"]);
  const c = cardOf(member({ aside: { ...aside, state: "redo" }, ci: { repository: "r", branch: "agent/T-7.2" } }), titles);
  assert.deepEqual([c.badge, c.doing.kind, c.opens], ["aside", "ci", "T-7"]);
});

test("the control is not an executor, an absent member is not free, and pause and stopping ride along", () => {
  const team = [member({ name: "agent-control", kind: "control" }), member({ name: "ex-2", present: false }), member({ name: "ex-3", pause: { state: "paused", by: "human", since: at } })];
  const cards = cardsOf(team, titles);
  assert.deepEqual(cards.map((c) => [c.name, c.badge]), [["ex-2", "absent"], ["ex-3", "free"]]);
  assert.equal(cards[1]!.pause?.by, "human");
});

test("a hostile title is cut, never in the middle of a character, and a short one is kept", () => {
  const long = "é".repeat(400);
  assert.equal(Array.from(cardOf(member({ mission: { kind: "dev", ticket: "T-7", subtask: "T-7.1" } }), new Map([["T-7", long]])).doing as any ? (cardOf(member({ mission: { kind: "dev", ticket: "T-7", subtask: "T-7.1" } }), new Map([["T-7", long]])).doing as any).ticketTitle : "").length, 90);
  assert.equal(cutTitle("court", 90), "court");
  assert.equal(Array.from(cutTitle("😀".repeat(200), 10)).length, 10);
});
