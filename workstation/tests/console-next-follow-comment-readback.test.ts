// T-171.2: a comment whose outcome is unknown is read back from the ticket, where the engine has cleaned its text: the typed text is
// compared under the same cleaning, so a comment with joiners (a ZWJ emoji, Persian ZWNJ) is recognised as sent and is not sent twice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FollowStore } from "../console/screen-next/store/follow-store.ts";
import { TicketStore } from "../console/screen-next/store/ticket-store.ts";
import { detail, issue, make, refused } from "./console-next-fixture.ts";

const typed = "ok 👨‍👩‍👧 fine می‌خواهم";
const stored = typed.replace(/[\u200c\u200d]/g, "");

for (const [name, host, said] of [["is recognised as sent", stored, /bien eu lieu/], ["is not found when the host never stored it", "autre", /pas eu lieu/]] as const) {
  test(`a comment with joiners, outcome unknown, read back cleaned: ${name}`, async () => {
    const t = make({
      "issues.list": () => [issue("T-41", "spec-approval", 1, { ticketStage: "development" })],
      "issues.show": () => detail("T-41", { gestures: { comment: true }, comments: [{ id: "1", author: "h", at: "2026-01-01T00:00:00Z", text: host }] }, { ticketStage: "development" }),
      "tickets.comment": () => refused("outcome_unknown", "no ack"),
    } as any);
    const notes: string[] = [];
    const ticket = new TicketStore(t.shell, t.reader, t.reader, t.now, () => {}, undefined, () => {}, (text) => notes.push(text));
    const follow = new FollowStore(ticket, t.now);
    await t.shell.refresh(); ticket.openTicket("a", "T-41"); await ticket.readDetail(true);
    await follow.comment(typed);
    await follow.comment(typed); // the human tries again: the read-back comes first, nothing is sent twice
    assert.match(notes.at(-1)!, said);
    assert.equal(t.count("tickets.comment"), 1);
  });
}
