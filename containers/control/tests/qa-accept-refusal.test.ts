// T-155, sous-tâche 2 : « accepter malgré le refus », le geste de l'humain seul. Règles 1 (le geste n'est qu'à l'humain, un verdict
// qui n'est plus le dernier est refusé), 4 (il demande : sans `confirm`, rien n'est écrit) et 3 (un oui : trace, carnet rejouable,
// pull request complétée par le programme, compte rendu). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { fileNotebook } from "../src/orchestrator/notebook.ts";
import { ACCEPTED_PR_SENTENCE, acceptanceOfLast, acceptancesOf } from "../../../shared/src/ticket/accept.ts";
import { proposalsOf, reviewOf } from "../../../shared/src/ticket/review.ts";
import { backInQa, inQa, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const SECRET_DEFECT = "the token endpoint answers without checking the caller";
const KO = (text: string) => ({
  verdict: "ko" as const,
  defects: [
    { subtask: "T-2.1", text, reason: "unmet" as const },
    { subtask: "T-2.1", text: SECRET_DEFECT, reason: "introduced" as const, security: true as const },
    { subtask: "T-2.2", text: `${text}, on the list` },
  ],
});
const PIECES = {
  summary: "Adds a column.", deliveryNotes: [], humanTests: [{ run: "forge tickets", expect: "a column" }], frameGap: "Nothing.",
  // The QA copied the security defect in the text of the first pull request: the program must not let it through.
  prs: [{ subtask: "T-2.1", title: "feat: one", body: `Body one. Also: ${SECRET_DEFECT}.` }, { subtask: "T-2.2", title: "feat: two", body: "Body two" }],
};
const comments = async (tickets: Connector) => (await tickets.listComments({ ticket: "T-2" })).comments;

async function held() {
  const f = await inQa();
  await f.tickets.setTicketStatus({ id: "T-1", status: "todo" });
  for (const text of ["one", "two"]) {
    f.host.qaDone("a", KO(text));
    await turn(f);
    await backInQa(f.tickets, f.host);
  }
  f.host.qaDone("a", { ...KO("three"), ...PIECES });
  await turn(f);
  const notebook = fileNotebook(mkdtempSync(join(tmpdir(), "forge-accept-")));
  const d = { tickets: f.tickets, problems: () => [], log: () => {}, host: f.host, notebook } as unknown as ChannelDeps;
  return { ...f, d, notebook };
}

test("neither the Pilot nor a mission API has the verb to accept a refusal", async () => {
  const f = await held();
  const r = await as(f.d, "pilot", { op: "accept-refusal", id: "T-2" });
  assert.equal(r.ok, false);
  assert.equal(acceptancesOf(await comments(f.tickets)).length, 0);
});

test("without confirm the gesture only reads: the verdict and its defects, security first; nothing is written", async () => {
  const f = await held();
  const before = (await comments(f.tickets)).length;
  const r = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.confirmed, false);
  const defects = r.defects as { security: boolean }[];
  assert.deepEqual(defects.map((x) => x.security), [true, false, false]);
  assert.equal((await comments(f.tickets)).length, before);
  assert.equal(f.notebook.list().length, 0);
});

test("a verdict that is not the last one is refused, and so is a ticket that is not held; nothing is written", async () => {
  const f = await held();
  const read = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  const stale = await as(f.d, "human", { op: "accept-refusal", id: "T-2", verdict: (read.event as number) - 1, confirm: true });
  assert.deepEqual([stale.ok, stale.code], [false, "stale"]);
  const none = await as(f.d, "human", { op: "accept-refusal", id: "T-2", confirm: true });
  assert.equal(none.ok, false);
  assert.equal(acceptancesOf(await comments(f.tickets)).length, 0);
  assert.equal(f.notebook.list().length, 0);
  const g = await inQa();
  const d = { tickets: g.tickets, problems: () => [], log: () => {}, host: g.host, notebook: fileNotebook(mkdtempSync(join(tmpdir(), "forge-accept-"))) } as unknown as ChannelDeps;
  const r = await as(d, "human", { op: "accept-refusal", id: "T-2" });
  assert.deepEqual([r.ok, r.code], [false, "phase"]);
});

test("a yes keeps who accepted, files the defects in the notebook grouped by sub-task, and a replay adds nothing", async () => {
  const f = await held();
  const read = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  const go = () => as(f.d, "human", { op: "accept-refusal", id: "T-2", verdict: read.event, confirm: true, by: "alice" });
  const r = await go();
  assert.equal(r.ok, true, r.error);
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "human-review");
  const kept = acceptanceOfLast(await comments(f.tickets))!;
  assert.deepEqual([kept.by, kept.event, kept.defects.length, kept.defects.filter((x) => x.security).length], ["alice", read.event, 3, 1]);
  assert.ok(kept.at.length > 0);
  // One entry for the security defect (vulnerability), one per sub-task for the others; the author stays in the existing list.
  const entries = f.notebook.list();
  assert.deepEqual(entries.map((e) => e.kind).sort(), ["old-defect", "old-defect", "vulnerability"]);
  assert.ok(entries.every((e) => e.author === "qa" && e.ticket === "T-2"));
  const after = (await comments(f.tickets)).length;
  assert.equal((await go()).ok, true);
  assert.equal(f.notebook.list().length, 3);
  assert.equal((await comments(f.tickets)).length, after);
  // The review report says it, under Needs your attention.
  assert.match(reviewOf(await comments(f.tickets))!.text.split("## ")[1]!, /Accepted by the human despite the QA's refusal/);
});

test("the pull request text of a sub-task with an accepted defect carries the fixed sentence, and never the security defect", async () => {
  const f = await held();
  const read = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  assert.equal((await as(f.d, "human", { op: "accept-refusal", id: "T-2", verdict: read.event, confirm: true })).ok, true);
  const texts = proposalsOf(await comments(f.tickets));
  assert.deepEqual(texts.map((t) => t.subtask).sort(), ["T-2.1", "T-2.2"]);
  for (const t of texts) {
    assert.ok(t.body.includes(ACCEPTED_PR_SENTENCE), t.subtask);
    assert.ok(!`${t.title}\n${t.body}`.includes(SECRET_DEFECT), t.subtask);
  }
});
