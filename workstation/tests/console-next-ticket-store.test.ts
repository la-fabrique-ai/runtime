// T-171.1: the page of a ticket as a state machine (rule 3) and its gestures (rule 4): the frame that holds its places while the list and the detail are
// read, what is kept from one page to the next, a gesture that asks first and a « non » that sends nothing, a version that changed that is refused, one
// write at a time, a priority that goes through `tickets.priority`, and a host that does not know the new fields.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TicketStore, type Kept } from "../console/screen-next/store/ticket-store.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { detail, issue, make, refused } from "./console-next-fixture.ts";

const gestures = (g: Record<string, unknown>, mission: Record<string, unknown> = {}) => detail("T-41", { gestures: g, ...mission }, { ticketStage: "development", ticketState: "running" });

function setup(handlers: Record<string, (p: any) => unknown>, kept: unknown = undefined) {
  const t = make({ "issues.list": () => [issue("T-41", null, null, { ticketStage: "development", priority: 3 })], ...handlers } as any);
  const notes: string[] = [];
  const keeps: Kept[] = [];
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, kept, (k) => keeps.push(k), (text) => notes.push(text));
  return { ...t, ticket, notes, keeps };
}

test("the frame is there from the first drawing: the ten steps and the tabs, with the header empty while the list is read; the detail arrives later and nothing leaves", async () => {
  const s = setup({ "issues.show": () => gestures({ pause: true }) });
  s.ticket.openTicket("a", "T-41");
  const first = ticketPageModel(s.ticket);
  assert.deepEqual([first.frame, first.header, first.steps.length, first.tabs.length, first.detail], ["reading", null, 10, 6, "loading"]);
  await s.shell.refresh();
  await s.ticket.readDetail(true);
  const ready = ticketPageModel(s.ticket);
  assert.deepEqual([ready.frame, ready.header?.key, ready.steps.length, ready.tabs.length, ready.detail], ["ready", "T-41", 10, 6, "ready"]);
  assert.deepEqual(ready.plus.entries.map((e) => e.kind), ["pause"]);
});

test("a read that fails keeps what was shown, marked old; a ticket the list does not hold is said missing, with the frame still there", async () => {
  let fail = false;
  const s = setup({ "issues.show": (p: any) => (p.key === "T-99" ? refused("ticket_not_found", "inconnu") : fail ? refused("failed", "down") : gestures({ pause: true })) });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  await s.ticket.readDetail(true);
  fail = true;
  await s.ticket.readDetail(true);
  const old = ticketPageModel(s.ticket);
  assert.deepEqual([old.detail, old.header?.key, old.plus.entries.length], ["stale", "T-41", 1]);
  s.ticket.openTicket("a", "T-99");
  await s.ticket.readDetail(true);
  const missing = ticketPageModel(s.ticket);
  assert.deepEqual([missing.frame, missing.steps.length, missing.tabs.length], ["missing", 10, 6]);
});

test("a host that does not know the new fields gives the page as it can: no entry, no version, no button, nothing broken", async () => {
  const s = setup({ "issues.show": () => detail("T-41", {}, { ticketStage: undefined, phase: "dev" }) });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  await s.ticket.readDetail(true);
  const page = ticketPageModel(s.ticket);
  assert.deepEqual([page.plus.entries, page.header?.buttons, page.steps.find((x) => x.id === "spec")!.note], [[], [], null]);
});

test("the tab, the last ticket and the Pilot's panel are kept and read back, and a value that is not of the form is ignored", () => {
  const s = setup({ "issues.show": () => gestures({}) });
  s.ticket.openTicket("a", "T-41");
  s.ticket.setTab("questions");
  s.ticket.askFixes();
  const last = s.keeps.at(-1)!;
  assert.deepEqual([last.ticket, last.tabs, last.pilot], [{ a: "T-41" }, { "a/T-41": "questions" }, { open: true, host: "a", ticket: "T-41" }]);
  const again = setup({}, last).ticket;
  assert.deepEqual([again.lastOf("a"), again.pilot], ["T-41", { open: true, host: "a", ticket: "T-41" }]);
  again.openTicket("a", "T-41");
  assert.equal(again.tab, "questions");
  const garbage = setup({}, { ticket: [1], tabs: { "a/T-41": "nope" }, pilot: "yes" }).ticket;
  garbage.openTicket("a", "T-41");
  assert.deepEqual([garbage.lastOf("b"), garbage.tab, garbage.pilot.open], [null, "follow", false]);
});

test("« Demander des correctifs » opens the panel on the ticket and creates nothing; « Pilote » opens and closes it", async () => {
  const s = setup({ "issues.show": () => gestures({}) });
  s.ticket.openTicket("a", "T-41");
  s.ticket.askFixes();
  const p = ticketPageModel(s.ticket).pilot;
  assert.deepEqual([p.open, p.ticket, p.panel.ticket], [true, "T-41", "T-41"]);
  s.ticket.togglePilot();
  assert.equal(ticketPageModel(s.ticket).pilot.open, false);
  assert.deepEqual(s.calls.filter((c) => !["issues.show", "projects.list", "issues.list"].includes(c.action)), []);
});

test("cancelling the ticket asks first and names what is lost; a « non » sends nothing; a « oui » sends once", async () => {
  const s = setup({ "issues.show": () => gestures({ cancel: true }), "tickets.cancel": () => null });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  await s.ticket.readDetail(true);
  s.ticket.choose("cancel");
  assert.equal(s.ticket.panel?.kind, "cancel");
  assert.match(s.ticket.panel!.lines.join(" "), /branche/);
  s.ticket.no();
  assert.deepEqual([s.ticket.panel, s.calls.filter((c) => c.action === "tickets.cancel").length], [null, 0]);
  s.ticket.choose("cancel");
  await s.ticket.yes("");
  assert.deepEqual(s.calls.filter((c) => c.action === "tickets.cancel").map((c) => c.payload), [{ host: "a", issueKey: "T-41" }]);
});

test("a gesture the host no longer offers when it is sent sends nothing: the ticket is read again first", async () => {
  let offered = true;
  const s = setup({ "issues.show": () => gestures(offered ? { cancel: true } : {}), "tickets.cancel": () => null });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  await s.ticket.readDetail(true);
  s.ticket.choose("cancel");
  offered = false;
  await s.ticket.yes("");
  assert.equal(s.calls.filter((c) => c.action === "tickets.cancel").length, 0);
  assert.equal(s.ticket.panel, null);
  assert.match(s.notes.at(-1)!, /rien n’est parti/);
});

test("a change goes with the version the panel named, and a version that moved meanwhile is refused with nothing sent", async () => {
  let spec = 2;
  const s = setup({ "issues.show": () => gestures({ change: { spec } }), "spec.change": () => ({}) });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  await s.ticket.readDetail(true);
  s.ticket.choose("change");
  assert.deepEqual(s.ticket.panel!.choices.map((c) => c.label), ["Spec v2"]);
  await s.ticket.yes("   ");
  assert.equal(s.calls.filter((c) => c.action === "spec.change").length, 0, "an empty text is not sent");
  await s.ticket.yes("plus court");
  assert.deepEqual(s.calls.filter((c) => c.action === "spec.change").map((c) => c.payload), [{ host: "a", issueKey: "T-41", text: "plus court", revision: 2 }]);
  s.ticket.choose("change");
  spec = 3;
  await s.ticket.yes("encore");
  assert.equal(s.calls.filter((c) => c.action === "spec.change").length, 1, "version 3 is not the version 2 the panel showed");
  assert.match(s.notes.at(-1)!, /version a changé/);
});

test("« Faire passer maintenant » reads what the host would do, shows it, and only the « oui » sends the confirmed gesture", async () => {
  const s = setup({ "issues.show": () => gestures({ pass: { on: true } }), "tickets.pass": (p: any) => ({ ticket: "T-41", confirmed: p.confirm === true, effect: "la mission en cours est arrêtée" }) });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  await s.ticket.readDetail(true);
  s.ticket.choose("pass");
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([s.ticket.panel!.phase, s.ticket.panel!.lines], ["asking", ["la mission en cours est arrêtée"]]);
  assert.deepEqual(s.calls.filter((c) => c.action === "tickets.pass").map((c) => c.payload.confirm), [undefined]);
  await s.ticket.yes("");
  assert.deepEqual(s.calls.filter((c) => c.action === "tickets.pass").map((c) => c.payload.confirm), [undefined, true]);
});

test("one gesture at a time, and the one whose outcome is unknown is read back before another goes", async () => {
  let said = false;
  const s = setup({ "issues.show": () => gestures(said ? { resume: true } : { pause: true }), "tickets.pause": () => { said = true; return { __error: { code: "outcome_unknown", message: "?" } }; } });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  await s.ticket.readDetail(true);
  const first = s.ticket.send("pause", {});
  await s.ticket.send("pause", {});
  await first;
  assert.equal(s.calls.filter((c) => c.action === "tickets.pause").length, 1);
  assert.match(s.notes.at(-1)!, /n’a pas confirmé|un geste est déjà/i);
});

test("the priority goes through tickets.priority for the ticket shown, and a refusal says its sentence", async () => {
  const s = setup({ "issues.show": () => gestures({}), "tickets.priority": (p: any) => (p.priority === 4 ? refused("failed", "l’adaptateur ne le prend pas") : null) });
  await s.shell.refresh();
  s.ticket.openTicket("a", "T-41");
  await s.ticket.setPriority(1);
  assert.deepEqual(s.calls.filter((c) => c.action === "tickets.priority").map((c) => c.payload), [{ host: "a", issueKey: "T-41", priority: 1 }]);
  await s.ticket.setPriority(4);
  assert.match(s.notes.at(-1)!, /adaptateur/);
});
