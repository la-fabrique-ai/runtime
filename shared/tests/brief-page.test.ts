// T-197, rule 7: what the page of a deposited brief decides from its tickets: the options card (all, none, some, nothing left to tick, not known), the next preparation (the
// right ticket, off while a spec is awaited, none), and the versions the tickets come from.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entryVersion, nextToPrepare, optionsCard, PAGE_OPTIONS, versionsCard, waitingForSpec, type PageTicket } from "../src/console-engine/brief-page.ts";
import { OPTION_NAMES } from "../src/ticket/model.ts";

const t = (key: string, more: Partial<PageTicket> = {}): PageTicket => ({
  key, status: "todo", phase: "todo", options: [], preparing: null, canPrepare: true, version: 1, changingBrief: false, ...more,
});

test("the three options are the host's own", () => {
  assert.deepEqual([...PAGE_OPTIONS], [...OPTION_NAMES]);
});

test("a box is all when every ticket that can take it has it, some when only some do, none otherwise", () => {
  const card = optionsCard([t("T-2", { options: ["launch"] }), t("T-1", { options: ["launch", "approve-spec"] })]);
  assert.equal(card.state, "ready");
  if (card.state !== "ready") return;
  assert.deepEqual(card.tickets, ["T-1", "T-2"]);
  assert.deepEqual([card.options.launch.state, card.options["approve-spec"].state, card.options["approve-plan"].state], ["all", "some", "none"]);
  assert.deepEqual([card.options["approve-spec"].on, card.options["approve-spec"].off], [["T-1"], ["T-2"]]);
});

test("a ticket that cannot take an option any more is said apart and never ticked on its behalf", () => {
  const card = optionsCard([t("T-1", { options: ["launch"] }), t("T-2", { status: "dev", phase: "dev", options: [] }), t("T-3", { status: "spec", phase: "spec", preparing: "launched", options: [] })]);
  assert.equal(card.state, "ready");
  if (card.state !== "ready") return;
  assert.deepEqual([card.tickets, card.apart, card.options.launch.state], [["T-1"], ["T-2", "T-3"], "all"]);
});

test("nothing to tick: no ticket, every ticket launched, or options the host does not say", () => {
  assert.deepEqual(optionsCard([]), { state: "empty", why: "none" });
  assert.deepEqual(optionsCard([t("T-1", { status: "dev", phase: "dev" })]), { state: "empty", why: "launched" });
  assert.deepEqual(optionsCard([t("T-1", { options: null })]), { state: "unknown" });
});

test("the next preparation is the lowest number at the stage « demande » that the host offers", () => {
  assert.deepEqual(nextToPrepare([t("T-12"), t("T-9"), t("T-10", { canPrepare: false })]), { state: "ready", key: "T-9" });
  // The stage the host says wins over the status word: a ticket at another stage is not a request.
  assert.deepEqual(nextToPrepare([t("T-1", { ticketStage: "spec" }), t("T-2")]), { state: "ready", key: "T-2" });
});

test("the button is off while any ticket of the brief waits for its spec, whoever opened it", () => {
  const tickets = [t("T-1"), t("T-2", { status: "spec", phase: "spec", preparing: "interview", canPrepare: false })];
  assert.deepEqual(nextToPrepare(tickets), { state: "waiting", key: "T-2" });
  assert.deepEqual(waitingForSpec([t("T-3", { preparing: "spec-writing" }), ...tickets]), ["T-2", "T-3"]);
  // A spec given (spec-review) turns it on again.
  assert.deepEqual(nextToPrepare([t("T-1"), t("T-2", { status: "spec", phase: "spec", preparing: "spec-review", canPrepare: false })]), { state: "ready", key: "T-1" });
});

test("no ticket to prepare: none (the button is not shown); a ticket the host did not say it offers is not chosen", () => {
  assert.deepEqual(nextToPrepare([]), { state: "none" });
  assert.deepEqual(nextToPrepare([t("T-1", { canPrepare: null }), t("T-2", { status: "dev", phase: "dev", canPrepare: false })]), { state: "none" });
  // Waiting for a spec but nothing to prepare: still none, not an off button.
  assert.deepEqual(nextToPrepare([t("T-2", { status: "spec", phase: "spec", preparing: "interview", canPrepare: false })]), { state: "none" });
});

test("the versions the tickets come from, when they differ from the current one; a ticket with no version said is unknown", () => {
  const card = versionsCard(2, [t("T-2", { version: 1, changingBrief: true }), t("T-1", { version: 1 }), t("T-3", { version: 2 }), t("T-4", { version: null })]);
  assert.deepEqual(card, { current: 2, older: [{ version: 1, tickets: [{ key: "T-1", changingBrief: false }, { key: "T-2", changingBrief: true }] }], unknown: ["T-4"] });
  // No current version said: every version a ticket names is listed, none is called older.
  assert.deepEqual(versionsCard(null, [t("T-1", { version: 3 })]).older, [{ version: 3, tickets: [{ key: "T-1", changingBrief: false }] }]);
});

test("a ticket's version of an entry is the highest of its links to the entry's files, and only those", () => {
  const links = [{ path: "notes/a/brief.md", version: 2 }, { path: "notes/a/b.md", version: 3 }, { path: "notes/ab/x.md", version: 9 }, { path: "notes/a", version: undefined }];
  assert.equal(entryVersion("notes", "a", links), 3);
  assert.equal(entryVersion("notes", "a", [{ path: "notes/a/x.md" }]), null);
  assert.equal(entryVersion("notes", "a", [{ path: "other/a/x.md", version: 4 }]), null);
});

test("« suivant » is for the tickets left in todo only: every ticket opened gives none, one left in todo gives that one", () => {
  const opened = (key: string) => t(key, { status: "spec", phase: "spec", preparing: "spec-review", canPrepare: false, ticketStage: "spec" });
  assert.deepEqual(nextToPrepare([opened("T-1"), opened("T-2")]), { state: "none" });
  assert.deepEqual(nextToPrepare([opened("T-1"), t("T-3"), opened("T-2")]), { state: "ready", key: "T-3" });
});
