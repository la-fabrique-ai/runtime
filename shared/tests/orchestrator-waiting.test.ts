// Depuis quand un ticket attend l'humain (#240, lot 3, PR B), relu des notes de forge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shipText, waitingSince } from "../cli/lib/orchestrator/waiting.ts";
import { verdictText } from "../cli/lib/orchestrator/verdicts.ts";
import type { Comment, Request } from "../cli/lib/tickets/model.ts";

let n = 0;
const note = (text: string, at: string, author = "orchestrator"): Comment =>
  ({ id: String(++n).padStart(6, "0"), ticket: "T-1", author, kind: "note", subtask: null, at, text, gesture: null, by: null });
const ok = (at: string) => note(verdictText(1, { verdict: "ok", defects: [], ran: [] }, "to human review", 1), at);
const ship = (at: string) => note(shipText(1), at);
const req = (at: string): Request => ({ id: String(++n), ticket: "T-1", subtask: "T-1.1", text: "?", recommended: null, answer: null, at, context: null, revision: 0, answeredAt: null, answeredBy: null });

test("a status set by hand after a later step of forge: no time from an earlier cycle", () => {
  // QA ok, shipped, then set back to human-review by hand: the verdict is from before the shipping.
  assert.equal(waitingSince("review", [], [ok("2026-12-01T10:00:00Z"), ship("2026-12-01T11:00:00Z")]), null);
  // Shipped, sent back by a QA, then set to pr-review by hand: the ship note is from before.
  assert.equal(waitingSince("merge", [], [ship("2026-12-01T11:00:00Z"), ok("2026-12-01T12:00:00Z")]), null);
  assert.equal(waitingSince("review", [], [ok("2026-12-01T10:00:00Z"), note("[forge qa] x", "2026-12-01T13:00:00Z", "agent-executor-1")]), "2026-12-01T10:00:00Z");
});

test("the oldest request by time, not by text; a date that is not one gives null", () => {
  assert.equal(waitingSince("answer", [req("2026-12-01T10:30:00+02:00"), req("2026-12-01T09:00:00Z")], []), "2026-12-01T10:30:00+02:00");
  assert.equal(waitingSince("review", [], [ok("yesterday")]), null);
  assert.equal(waitingSince("answer", [req("soon")], []), null);
});
