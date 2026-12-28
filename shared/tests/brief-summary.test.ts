// T-196, rule 7: what a brief became, from its tickets: the four categories in their order, the count by stage, and a ticket whose place is not known.
import assert from "node:assert/strict";
import { test } from "node:test";
import { summaryOf, type SummaryTicket } from "../src/console-engine/brief-summary.ts";

const t = (key: string, status: string, more: Partial<SummaryTicket> = {}): SummaryTicket => ({ key, status, phase: status, ...more });

test("no ticket: none; every ticket finished or cancelled: done", () => {
  assert.equal(summaryOf([]).category, "none");
  assert.equal(summaryOf([t("T-1", "done"), t("T-2", "cancelled")]).category, "done");
});

test("a ticket that waits for the human wins over one under way, and the host's state is the rule's (À vous)", () => {
  const s = summaryOf([t("T-1", "dev", { ticketState: "running", ticketStage: "development" }), t("T-2", "pr-review", { ticketState: "you", ticketStage: "pull-request" })]);
  assert.deepEqual([s.category, s.awaiting, s.open], ["awaits", 1, 2]);
  assert.equal(summaryOf([t("T-1", "dev", { ticketState: "running", ticketStage: "development" })]).category, "running");
});

test("the fallback of an older host counts: a ticket that waits or has a problem is for the human", () => {
  assert.equal(summaryOf([t("T-1", "spec", { waits: "answer" })]).category, "awaits");
  assert.equal(summaryOf([t("T-1", "dev", { problems: 1 })]).category, "awaits");
});

test("a ticket whose place is not known is counted unknown: never finished, never « nothing waits »", () => {
  const s = summaryOf([t("T-1", "done"), { key: "T-2", status: "from-a-newer-host" }]);
  assert.deepEqual([s.category, s.unknown, s.finished], ["running", 1, 1]);
});

test("the count by stage follows the order of the process, and the last ticket number is kept", () => {
  const s = summaryOf([t("T-9", "qa", { ticketStage: "qa", ticketState: "running" }), t("T-12", "spec", { ticketStage: "spec", ticketState: "running" }), t("T-3", "done")]);
  assert.deepEqual(s.byStage, [{ stage: "spec", count: 1 }, { stage: "qa", count: 1 }]);
  assert.equal(s.lastTicket, 12);
});
