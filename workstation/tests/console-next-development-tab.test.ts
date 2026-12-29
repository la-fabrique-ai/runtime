// T-226.2: the page of a ticket draws one line of nine tabs; « Développement » holds the sub-tasks and « Suivi » no longer lists them; the page opens on the
// tab that waits (settled once, when the detail arrives, never while drawing); the open tab is brought into view once. No Herdr in it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { TABS } from "../console/screen-next/ticket/tabs.ts";
import { TabsScroll } from "../console/screen-next/ticket/tabs-scroll.ts";
import { detail, issue, make } from "./console-next-fixture.ts";

const LINES = [{ id: "T-41.1", title: "one", status: "done", repository: "r" }, { id: "T-41.2", title: "two", status: "in-dev", repository: "r" }];

function setup(stage: string, state: string, reason: string | null, mission: Record<string, unknown> = {}, kept: unknown = undefined) {
  const extra = { ticketStage: stage, ticketState: state, ...(reason ? { stateReason: { code: reason } } : {}) };
  const t = make({ "issues.list": () => [issue("T-41", null, null, extra)], "issues.show": () => detail("T-41", mission, extra) });
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, kept, () => {}, () => {});
  return { ...t, ticket };
}
const open = async (s: ReturnType<typeof setup>, tab?: any) => { await s.shell.refresh(); s.ticket.openTicket("a", "T-41", tab); await s.ticket.readDetail(true); return ticketPageModel(s.ticket, s.now()); };

test("the nine tabs are in the page model in order, from the first drawing, and « Développement » carries the sub-tasks that « Suivi » does not", async () => {
  const s = setup("development", "running", null, { subtaskLines: LINES });
  s.ticket.openTicket("a", "T-41");
  assert.deepEqual(ticketPageModel(s.ticket).tabs.map((t) => t.id), [...TABS]);
  const follow = await open(s, "follow");
  assert.equal("subtasks" in follow.follow, false);
  assert.equal(follow.development, null);
  s.ticket.setTab("development");
  const dev = ticketPageModel(s.ticket, s.now());
  assert.deepEqual(dev.development!.subtasks!.map((r) => r.id), ["T-41.1", "T-41.2"]);
});

test("« Revue » and « Pull request » at a stage to come say what they will show; the tab of a ticket that has no walkthrough yet draws no review", async () => {
  const s = setup("development", "running", null);
  await open(s, "review");
  const page = ticketPageModel(s.ticket, s.now());
  assert.deepEqual([page.empty !== null, page.review], [true, null]);
});

test("the page opens on the yellow tab, else the kept tab, else « Suivi »; a link wins; the human's own choice is never taken back", async () => {
  const waiting = setup("spec", "you", "spec-approval", { gestures: { approve: { spec: 1 } } }, { tabs: { "a/T-41": "qa" } });
  assert.equal((await open(waiting)).tab, "spec");
  waiting.ticket.setTab("qa");
  await waiting.ticket.readDetail(true);
  assert.equal(ticketPageModel(waiting.ticket, waiting.now()).tab, "qa");
  const linked = setup("spec", "you", "spec-approval", {});
  assert.equal((await open(linked, "plan")).tab, "plan");
  const quiet = setup("development", "running", null, {}, { tabs: { "a/T-41": "qa" } });
  assert.equal((await open(quiet)).tab, "qa");
  const none = setup("development", "running", null);
  assert.equal((await open(none)).tab, "follow");
});

test("drawing settles nothing: before the detail arrives the page shows the kept tab, and the opening tab is chosen once the detail is read", async () => {
  const s = setup("spec", "you", "spec-approval", { gestures: { approve: { spec: 1 } } });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  assert.equal(ticketPageModel(s.ticket, s.now()).tab, "follow");
  assert.equal(ticketPageModel(s.ticket, s.now()).tab, "follow");
  await s.ticket.readDetail(true);
  assert.equal(ticketPageModel(s.ticket, s.now()).tab, "spec");
});

test("the open tab is brought into view once per ticket and tab, so a redraw never pulls the line back", () => {
  const asked: number[] = [];
  const scroll = new TabsScroll({ scroll_to_item: (i) => asked.push(i) });
  const line = TABS.map((id) => ({ id, label: id, state: null, yellow: false, note: null, willShow: null }));
  assert.equal(scroll.reveal("T-1", line, "review"), 7);
  assert.equal(scroll.reveal("T-1", line, "review"), null);
  assert.equal(scroll.reveal("T-1", line, "follow"), 0);
  assert.equal(scroll.reveal("T-2", line, "follow"), 0);
  assert.deepEqual(asked, [7, 0, 0]);
});
