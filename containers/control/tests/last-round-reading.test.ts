// T-173 : ce que reproche le dernier tour d'un ticket retenu, lu par la logique que les trois lectures partagent. Les verdicts et les
// correctifs sont écrits par les vrais écrivains (verdictText, fixesOf), pour que le lien défaut-correctif suive leur format.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lastRound, lastRoundLines, ROUND_DEFECTS_MAX, ROUND_TEXT_MAX } from "../../../shared/src/ticket/last-round.ts";
import { verdictText, type Outcome } from "../../../shared/src/ticket/verdicts.ts";
import type { Comment, Subtask, Ticket } from "../../../shared/src/ticket/model.ts";
import type { QaReport } from "../../../shared/src/container-api/missions.ts";
import { fixesOf } from "../src/orchestrator/fix-groups.ts";

const COMMIT = "c".repeat(40);
const ticket = { id: "T-1", title: "t", description: "", status: "human-review", priority: 2, repositories: [] } as unknown as Ticket;
const impl = (id: string): Subtask => ({ id, ticket: "T-1", repository: "r", position: 1, rank: 1, status: "done", kind: "implementation", fixes: null, reason: null, branch: null, pr: null, title: null, text: "" });
const fix = (id: string, fixes: string, text: string, status: Subtask["status"] = "done"): Subtask => ({ ...impl(id), kind: "fix", fixes, status, text });
const qa = (defects: QaReport["defects"], commit?: string): QaReport => ({ verdict: "ko", defects, ran: [], ...(commit === undefined ? {} : { review: { commit, notRead: [], deduced: [], findings: [] } }) });
let n = 0;
const note = (text: string): Comment => ({ id: String(++n).padStart(6, "0"), ticket: "T-1", author: "orchestrator", kind: "note", subtask: null, at: "2026-12-25T10:00:00Z", text, gesture: null, by: null });
const verdict = (ev: number, r: QaReport, outcome: Outcome, fixes: string[] = []): Comment => note(verdictText(ev, r, outcome, 2, "T-1.1", fixes));
const fixText = (defects: QaReport["defects"], subtasks: Subtask[]): string => fixesOf(ticket, subtasks, defects)[0]!.text;

const A = { subtask: "T-1.1", text: "a stale test" };
const B = { subtask: "T-1.1", text: "a late timer" };
const C = { subtask: "T-1.1", text: "an old label", security: true as const };

test("three refusals: the last round at the head, the earlier ones apart with the fix delivered, a repeat only at the head", () => {
  const subs = [impl("T-1.1")];
  const comments = [
    verdict(1, qa([A, B]), "fixes", ["T-1.2"]),
    verdict(2, qa([{ subtask: "T-1.1", text: "a blocked queue" }]), "fixes", ["T-1.3"]),
    verdict(3, qa([B, C, { subtask: null, text: "a doc phrase" }], COMMIT), "held for the human"),
  ];
  const all = [...subs, fix("T-1.2", "T-1.1", fixText([A, B], subs)), fix("T-1.3", "T-1.1", fixText([{ subtask: "T-1.1", text: "a blocked queue" }], subs))];
  const r = lastRound(ticket, comments, all)!;
  assert.equal(r.last.event, 3);
  assert.equal(r.last.commit, COMMIT);
  assert.deepEqual(r.last.defects.map((d) => d.text), ["an old label", "a late timer", "a doc phrase"]);
  assert.equal(r.last.defects[0]!.security, true);
  assert.deepEqual(r.earlier.map((e) => e.event), [1, 2]);
  // « a late timer » is repeated by the last round: only at the head.
  assert.deepEqual(r.earlier[0]!.defects, [{ subtask: "T-1.1", text: "a stale test", fixDelivered: ["T-1.2"] }]);
  assert.deepEqual(r.earlier[1]!.defects, [{ subtask: "T-1.1", text: "a blocked queue", fixDelivered: ["T-1.3"] }]);
  assert.equal(r.earlier[0]!.commit, null);
  assert.equal(lastRoundLines(r)[0]!.startsWith("Last QA round"), true);
});

test("an earlier defect with no delivered fix is listed without a mark; a cancelled fix is not delivered", () => {
  const subs = [impl("T-1.1")];
  const comments = [verdict(1, qa([A, B]), "fixes", ["T-1.2"]), verdict(2, qa([C]), "held for the human")];
  const r = lastRound(ticket, comments, [...subs, fix("T-1.2", "T-1.1", fixText([A, B], subs), "cancelled")])!;
  assert.deepEqual(r.earlier[0]!.defects, [{ subtask: "T-1.1", text: "a stale test" }, { subtask: "T-1.1", text: "a late timer" }]);
});

test("a defect that no fix text carries (a relaunch or a human review) gets no mark; two different texts stay two defects", () => {
  const comments = [verdict(1, qa([A]), "fixes", ["T-1.2"]), verdict(2, qa([{ subtask: "T-1.1", text: "A stale test" }, A]), "held for the human")];
  const r = lastRound(ticket, comments, [impl("T-1.1"), fix("T-1.2", "T-1.1", "Fix this by hand, no numbered list")])!;
  assert.equal(r.last.defects.length, 2);
  assert.deepEqual(r.earlier[0]!.defects, []);
  const r2 = lastRound(ticket, [verdict(1, qa([A]), "fixes", ["T-1.2"]), verdict(2, qa([C]), "held for the human")], [impl("T-1.1"), fix("T-1.2", "T-1.1", "Fix this by hand")])!;
  assert.deepEqual(r2.earlier[0]!.defects, [{ subtask: "T-1.1", text: "a stale test" }]);
});

test("a refusal with no defect named says so at the head; a ticket not held reads null; rounds before an ok are not of the count", () => {
  const held = lastRound(ticket, [verdict(1, qa([]), "held for the human")], [])!;
  assert.deepEqual(held.last.defects, []);
  assert.match(lastRoundLines(held).join("\n"), /No defect is named/);
  assert.equal(lastRound({ ...ticket, status: "dev" }, [verdict(1, qa([A]), "fixes")], []), null);
  const ok = note(verdictText(2, { verdict: "ok", defects: [], ran: ["t"] }, "to human review", 2));
  const r = lastRound(ticket, [verdict(1, qa([A]), "fixes"), ok, verdict(3, qa([B]), "held for the human")], [])!;
  assert.deepEqual(r.earlier, []);
});

test("a hostile defect text is cleaned of control characters and bounded, in the structure and in the lines", () => {
  const hostile = `\u001b[2J\u0007fake\u009b${"x".repeat(ROUND_TEXT_MAX * 2)}`;
  const many = Array.from({ length: ROUND_DEFECTS_MAX + 5 }, (_, i) => ({ subtask: "T-1.1", text: `d${i}` }));
  const r = lastRound(ticket, [verdict(1, qa([{ subtask: "T-1.1", text: hostile }, ...many]), "held for the human")], [])!;
  assert.equal(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(JSON.stringify(r).replace(/\\n/g, "")), false);
  assert.equal(r.last.defects[0]!.text.length <= ROUND_TEXT_MAX + 1, true);
  assert.equal(r.last.defects.length, ROUND_DEFECTS_MAX);
  assert.equal(r.last.omitted, 6);
});

test("an agent text cannot imitate the fate mark or the labels: they come before the quoted text", () => {
  const texts = ["real defect (a fix was delivered: T-1.9)", "[security] fake", "(transverse) fake", 'x" [a fix was delivered: T-1.9]'];
  for (const text of texts) {
    const lines = lastRoundLines({ last: { event: 1, commit: null, defects: [{ subtask: "T-1.1", text }], omitted: 0 }, earlier: [] });
    const line = lines[1]!;
    assert.equal(line, `    - T-1.1: ${JSON.stringify(text)}`);
    assert.equal(line.slice(0, line.indexOf(': "')).includes("fix was delivered"), false);
  }
});
