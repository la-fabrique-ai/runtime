// T-171.4: the Pilot's panel on a ticket's page. It keeps its state from one page to the next, names the ticket it is open on (never that the Pilot reads
// it), shows the host's session state in its closed words, and writes through the same guards as « À vous » (one send at a time, an unknown outcome read
// back first, a text for an earlier conversation never sent without consent). « Demander des correctifs » opens it on the ticket with an empty zone.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PilotChat, SHOWN_MESSAGES } from "../console/screen-next/store/pilot-chat.ts";
import { PilotWriter } from "../console/screen-next/store/pilot-writer.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { pilotPanelModel } from "../console/screen-next/ticket/pilot-model.ts";
import { ticketPageModel } from "../console/screen-next/ticket/page-model.ts";
import { WORDS } from "../console/screen-next/words.ts";
import { detail, engine, issue, make, refused } from "./console-next-fixture.ts";

const C1 = "11111111-1111-1111-1111-111111111111", C2 = "22222222-2222-2222-2222-222222222222";
const conv = (over: Record<string, unknown> = {}) => ({ host: "a", session: "idle", conversation: C1, accepts: true, truncated: false, messages: [{ who: "pilot", at: "t1", text: "hello", shown: "hello" }], ...over });

test("the panel's state is kept from one page to the next, and a value that is not of the form is ignored", async () => {
  const kept: unknown[] = [];
  const t = make({ "issues.list": () => [issue("T-41", null, null), issue("T-42", null, null)], "issues.show": () => detail("T-41", {}) });
  const first = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, (k) => kept.push(k.pilot), () => {});
  first.openTicket("a", "T-41");
  first.togglePilot();
  assert.deepEqual(kept.at(-1), { open: true, host: "a", ticket: "T-41" });
  const next = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, { pilot: kept.at(-1) }, () => {}, () => {});
  next.openTicket("a", "T-42");
  assert.equal(next.pilot.open, true, "a new page of the same console finds it open");
  assert.equal(new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, { pilot: { open: "yes" } }, () => {}, () => {}).pilot.open, false);
});

test("the panel says on which ticket it is open and nothing about the Pilot reading it; the session's state is said in its closed words", () => {
  const free = pilotPanelModel("T-36", conv() as any, false, false, false);
  assert.deepEqual([free.ticket, free.state, free.status], ["T-36", { word: "Libre", free: true }, "ready"]);
  for (const session of ["working", "done", "blocked", "exited", "lost", "none", "unknown"]) {
    const m = pilotPanelModel("T-36", conv({ session }) as any, false, false, false);
    assert.equal(m.state?.free, false, session);
    assert.equal(m.state?.word, WORDS.ticket.pilotPanel.states[session], session);
  }
  assert.equal(pilotPanelModel("T-36", conv({ session: "something-new" }) as any, false, false, false).state?.word, "something-new", "a state of a newer host is said as it is");
  assert.doesNotMatch(JSON.stringify(WORDS.ticket.pilotPanel), /lit ce ticket|reads this ticket/);
});

test("the conversation shows the last messages only, a reading that fails keeps the old one marked old, and a reading of another host is not shown", async () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ who: "pilot", at: `t${i}`, text: `m${i}`, shown: `m${i}` }));
  let answer: any = conv({ messages: many });
  const e = engine({ "pilot.messages": () => answer });
  const writer = new PilotWriter(e.reader, e.reader, () => 0, () => {});
  const chat = new PilotChat(writer, () => 100_000, () => {});
  await chat.read("a");
  const shown = pilotPanelModel("T-1", chat.of("a"), chat.failed, false, false);
  assert.deepEqual([shown.messages.length, shown.more, shown.messages.at(-1)!.text], [SHOWN_MESSAGES, true, "m79"]);
  answer = refused("failed");
  await chat.read("a");
  const old = pilotPanelModel("T-1", chat.of("a"), chat.failed, false, false);
  assert.deepEqual([old.status, old.messages.length], ["failed", SHOWN_MESSAGES]);
  assert.equal(chat.of("b"), null);
  assert.equal(pilotPanelModel("T-1", null, false, false, false).status, "reading");
});

test("the panel writes with the guards of « À vous »: the conversation is named by a reading right before the send, a text typed for an earlier conversation waits for consent, and each field has its own draft", async () => {
  let current = C1;
  const e = engine({ "pilot.messages": () => conv({ conversation: current }), "pilot.send": () => null });
  const w = new PilotWriter(e.reader, e.reader, () => 0, () => {});
  await w.refresh("a");
  w.draftChanged("a", "panel text", "panel");
  w.draftChanged("a", "other", "you");
  w.draftChanged("a", "", "you"); // emptying the other field leaves the panel's draft bound
  current = C2;
  const r = await w.send("a", "panel text", false, "panel");
  assert.equal(r.kind, "consent");
  assert.equal(e.count("pilot.send"), 0);
  assert.equal(w.consent?.slot, "panel", "the consent belongs to the field it was typed in");
  assert.equal((await w.send("a", "panel text", true, "panel")).kind, "sent");
  assert.equal(e.calls.filter((c) => c.action === "pilot.send").at(-1)!.payload.conversation, C2);
});

test("one send at a time across both fields, and an unknown outcome is read back before any other send, whichever field sends next", async () => {
  const e = engine({ "pilot.messages": () => conv(), "pilot.send": () => refused("outcome_unknown", "no ack") });
  const w = new PilotWriter(e.reader, e.reader, () => 0, () => {});
  assert.equal((await w.send("a", "from the page", false, "you")).kind, "unknown");
  const next = await w.send("a", "from the panel", false, "panel");
  assert.equal(next.kind, "unknown", "read back first; the new text did not go");
  assert.equal(e.count("pilot.send"), 1);
});

test("« Demander des correctifs » opens the panel on the ticket and creates nothing: the zone is the human's, and what is written goes by `pilot.send` like any message", async () => {
  const t = make({ "issues.list": () => [issue("T-41", null, null)], "issues.show": () => detail("T-41", {}), "pilot.messages": () => conv(), "pilot.send": () => null });
  const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, () => {});
  ticket.openTicket("a", "T-41");
  ticket.askFixes();
  const page = ticketPageModel(ticket);
  assert.deepEqual([page.pilot.open, page.pilot.panel.ticket], [true, "T-41"]);
  assert.deepEqual(t.calls.map((c) => c.action).filter((a) => /fix|create|cancel|comment|send/.test(a)), []);
  const w = new PilotWriter(t.reader, t.reader, t.now, () => {});
  await w.send("a", "the comment on the thumbnail?", false, "panel");
  assert.deepEqual(t.calls.filter((c) => c.action === "pilot.send").map((c) => c.payload.text), ["the comment on the thumbnail?"]);
});
