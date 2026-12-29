// T-221 : les pull requests sans objet que le poste ferme. Un geste irréversible plus loin sur le poste : ici, ce que l'hôte et le contrôle
// disent de ce qui est à fermer, et ce qu'ils notent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import type { Connector } from "../containers/control/src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import { closedOf, closedText, inBaseReason, prsToClose } from "../shared/src/ticket/pr-closing.ts";
import { mergedText } from "../shared/src/ticket/merged.ts";
import { noObjectText } from "../shared/src/ticket/review.ts";
import type { Comment, Subtask } from "../shared/src/ticket/model.ts";

const url = (n: number) => `https://github.com/o/web/pull/${n}`;
const sub = (n: number, over: Partial<Subtask> = {}): Subtask => ({
  id: `T-1.${n}`, ticket: "T-1", repository: "web", position: n, rank: n, status: "done", kind: "implementation", fixes: null, reason: null,
  branch: `agent/T-1.${n}`, pr: url(n), title: null, text: "", ...over,
});
const note = (text: string, author = "orchestrator"): Comment => ({ id: "c", ticket: "T-1", author, kind: "note", subtask: null, at: "2026-12-29T00:00:00Z", text }) as Comment;
const ids = (r: { subtask: string }[]) => r.map((x) => x.subtask);

test("a cancelled sub-task's pull request is to close, in a live ticket, for each path that cancels (the reason is only the status)", () => {
  assert.deepEqual(prsToClose("dev", [sub(1), sub(2, { status: "cancelled" })], []).map((x) => [x.subtask, x.reason, x.url]), [["T-1.2", "subtask-cancelled", url(2)]]);
  // Without a gesture of the human: closed without object by the replacement, its content carried by the branch below.
  const closed = [sub(1), sub(2, { status: "cancelled" })];
  const notes = [note(noObjectText("T-1.2", inBaseReason("agent/T-1.2", "team/agent/T-1.1")))];
  assert.deepEqual(prsToClose("qa", closed, notes), [{ subtask: "T-1.2", url: url(2), branch: "agent/T-1.2", reason: "subtask-cancelled", carriedBy: "T-1.1" }]);
  // A reason an agent wrote does not say who carries a content, nor one written by anyone but the orchestrator.
  assert.equal(prsToClose("qa", closed, [note(noObjectText("T-1.2", inBaseReason("agent/T-1.2", "team/agent/T-1.1")), "T-1.2-agent")])[0]!.carriedBy, undefined);
});

test("a finished ticket gives only its cancelled sub-tasks; a cancelled ticket every pull request not merged", () => {
  const subs = [sub(1), sub(2, { status: "cancelled" }), sub(3)];
  assert.deepEqual(ids(prsToClose("done", subs, [])), ["T-1.2"]);
  const out = prsToClose("cancelled", subs, [note(mergedText(["T-1.3"]))]);
  assert.deepEqual(out.map((x) => [x.subtask, x.reason]), [["T-1.1", "ticket-cancelled"], ["T-1.2", "ticket-cancelled"]]);
});

test("never a merged pull request, a live sub-task's, a live same branch or address, a sub-task without a pull request or one not on agent/<id>", () => {
  const cancelled = sub(2, { status: "cancelled" });
  assert.deepEqual(ids(prsToClose("dev", [cancelled], [note(mergedText(["T-1.2"]))])), []);
  assert.deepEqual(ids(prsToClose("dev", [cancelled, sub(3, { pr: url(2) })], [])), []);
  assert.deepEqual(ids(prsToClose("dev", [cancelled, sub(3, { branch: "agent/T-1.2" })], [])), []);
  // A fix of a live sub-task sits on that branch; the one of a cancelled sub-task is itself set aside.
  assert.deepEqual(ids(prsToClose("dev", [cancelled, sub(4, { kind: "fix", fixes: "T-1.2", pr: null, branch: "agent/T-1.2" })], [])), ["T-1.2"]);
  assert.deepEqual(ids(prsToClose("dev", [sub(2, { status: "cancelled", pr: null })], [])), []);
  assert.deepEqual(ids(prsToClose("dev", [sub(2, { status: "cancelled", branch: "agent/other" })], [])), []);
  assert.deepEqual(ids(prsToClose("dev", [sub(2, { status: "cancelled", kind: "fix", fixes: "T-1.1" })], [])), []);
});

test("a noted closure is no longer asked, whatever the state; it is read once per sub-task and address", () => {
  const cancelled = sub(2, { status: "cancelled" });
  for (const state of ["closed", "already-closed", "merged"] as const) {
    const notes = [note(closedText("T-1.2", url(2), "subtask-cancelled", state))];
    assert.deepEqual(prsToClose("done", [cancelled], notes), []);
    assert.equal(closedOf(notes).get(`T-1.2 ${url(2)}`), state);
  }
  // A note of someone else, or for another address, is not a closure.
  assert.equal(prsToClose("done", [cancelled], [note(closedText("T-1.2", url(2), "subtask-cancelled", "closed"), "pilot")]).length, 1);
  assert.equal(prsToClose("done", [cancelled], [note(closedText("T-1.2", url(9), "subtask-cancelled", "closed"))]).length, 1);
});

async function setup(status: "done" | "cancelled" | "dev"): Promise<{ d: ChannelDeps; tickets: Connector; logs: string[] }> {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-closing-")));
  const t = await tickets.createTicket({ title: "Close", description: "d", repositories: [{ name: "web", base: "main" }] });
  for (const n of [1, 2]) {
    const s = await tickets.createSubtask({ ticket: t.id, repository: "web", position: n, rank: n, kind: "implementation", title: "S", text: "s" });
    await tickets.setSubtaskLinks({ id: s.id, branch: `agent/${s.id}`, pr: url(n) });
    await tickets.setSubtaskStatus({ id: s.id, status: n === 2 ? "cancelled" : "done" });
  }
  await tickets.setTicketStatus({ id: t.id, status: status === "dev" ? "dev" : status });
  const logs: string[] = [];
  return { d: { tickets, problems: () => [], log: (l: string) => void logs.push(l), host: null } as unknown as ChannelDeps, tickets, logs };
}
const human = (d: ChannelDeps, req: unknown) => handleChannel(d, JSON.stringify(req), "human") as Promise<Record<string, unknown>>;
const result = (subtask: string, state: string, reason = "subtask-cancelled") => ({ subtask, state, reason });

test("pr-closed on a finished ticket notes the closure with the control's own address; sent again, it writes nothing more", async () => {
  const { d, tickets } = await setup("done");
  assert.deepEqual(await human(d, { op: "pr-closed", id: "T-1", closed: [result("T-1.2", "closed")] }), { ok: true, noted: 1, already: 0 });
  const { comments } = await tickets.listComments({ ticket: "T-1" });
  assert.equal(comments.find((c) => c.text.startsWith("[forge pr] closed:"))!.text.split("\n")[0], `[forge pr] closed: T-1.2 ${url(2)} subtask-cancelled`);
  assert.deepEqual(await human(d, { op: "pr-closed", id: "T-1", closed: [result("T-1.2", "closed")] }), { ok: true, noted: 0, already: 1 });
  assert.equal((await tickets.listComments({ ticket: "T-1" })).comments.length, comments.length);
});

test("pr-closed refuses a sub-task the host does not list: a live one, a merged one, a wrong reason; nothing is written", async () => {
  const { d, tickets } = await setup("done");
  const before = (await tickets.listComments({ ticket: "T-1" })).comments.length;
  for (const bad of [result("T-1.1", "closed"), result("T-9.9", "closed"), result("T-1.2", "closed", "ticket-cancelled"), result("T-1.2", "reopened")]) {
    const r = await human(d, { op: "pr-closed", id: "T-1", closed: [result("T-1.2", "closed"), bad] });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal((await tickets.listComments({ ticket: "T-1" })).comments.length, before);
  }
});

test("pr-closed on a cancelled ticket accepts each pull request not merged; the list says how many are to close, and none once noted", async () => {
  const { d, tickets } = await setup("cancelled");
  const line = async () => (((await handleChannel(d, JSON.stringify({ op: "tickets", status: ["cancelled"] }))) as unknown as { tickets: unknown }).tickets as { prsToCloseCount?: number }[])[0]!.prsToCloseCount;
  assert.equal(await line(), 2);
  assert.equal((await human(d, { op: "pr-closed", id: "T-1", closed: [result("T-1.1", "already-closed", "ticket-cancelled"), result("T-1.2", "merged", "ticket-cancelled")] })).noted, 2);
  assert.equal(await line(), undefined);
  assert.deepEqual(prsToClose("cancelled", await tickets.listSubtasks({ ticket: "T-1" }), (await tickets.listComments({ ticket: "T-1" })).comments), []);
});

test("pr-closed is the human's verb: the Pilot's channel does not have it", async () => {
  const { d } = await setup("done");
  const r = await handleChannel(d, JSON.stringify({ op: "pr-closed", id: "T-1", closed: [] })) as { ok: boolean };
  assert.equal(r.ok, false);
});
