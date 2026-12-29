// T-204.1: every gesture of a row of « À vous » opens the page of the ticket on the tab where it is done; only « Voir tourner » and the Pilot stay in the old console.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gesturesFor, tabOf } from "../console/screen-next/you/gestures.ts";
import { KNOWN_CODES, reasonInfo } from "../console/screen-next/you/reasons.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const everything = (extra: Record<string, unknown> = {}) => detail("T-1", {
  offers: { approve: { spec: 1, split: 1 }, change: { spec: 1, split: 1 }, launch: true }, ticketOffers: { resume: true },
  planChange: {}, deliveryCommands: { preview: {} }, ...extra,
});
const gestures = (code: string, d: any) => gesturesFor(reasonInfo({ code }).info, d, code);

test("every gesture of every known reason opens the page of the ticket, bar « Voir tourner » and the Pilot", () => {
  for (const code of KNOWN_CODES) {
    for (const g of gestures(code, everything())) {
      if (g.kind === "start" || g.kind === "resume") assert.equal(g.where, "here");
      else if (g.kind === "watch") assert.equal(g.where, "old-ticket");
      else if (g.kind === "pilot") assert.equal(g.where, "old-pilot");
      else assert.equal(g.where, "ticket", `${code}/${g.kind}`);
    }
  }
});

test("each gesture names the tab where it is done", () => {
  const tabs = (code: string, d: any = everything()) => Object.fromEntries(gestures(code, d).map((g) => [g.kind, g.tab]));
  assert.equal(tabs("question").answer, "questions");
  assert.equal(tabs("answer").answer, "questions");
  assert.equal(tabs("spec-approval").validate, "spec");
  assert.equal(tabs("spec-approval").change, "spec");
  assert.equal(tabs("split-approval").validate, "plan");
  assert.equal(tabs("split-approval").change, "plan");
  assert.equal(tabs("launch").change, "plan");
  assert.equal(tabs("merge")["pull-requests"], "follow");
  assert.equal(tabs("review").review, "qa", "no walkthrough nor report: « QA »");
  assert.equal(tabs("held").review, "qa");
  assert.equal(tabs("refused-review").review, "qa");
  assert.equal(tabs("review", everything({ reviewReport: {} })).review, "review");
  assert.equal(tabOf("problem", "open", undefined), undefined);
});

test("« Revue » is always on the line, so a link to it keeps it once the ticket is read; openTicket sets the tab in one render", async () => {
  const m = make({ "issues.list": () => [issue("T-1", "review", 1)], "issues.show": () => detail("T-1") });
  let renders = 0;
  const ticket = new TicketStore(m.shell, m.reader, m.reader, m.now, () => { renders++; }, undefined, () => {}, () => {});
  await m.shell.refresh();
  ticket.openTicket("a", "T-1", "review");
  assert.equal(ticket.tab, "review");
  assert.equal(renders, 1);
  await ticket.readDetail(true);
  assert.equal(ticketPageModel(ticket).tab, "review", "the line has « Revue » even with no walkthrough");
  ticket.openTicket("a", "T-1", "questions");
  assert.equal(ticketPageModel(ticket).tab, "questions");
  ticket.openTicket("a", "T-1");
  assert.equal(ticket.tab, "questions", "without a tab: as before");
});
