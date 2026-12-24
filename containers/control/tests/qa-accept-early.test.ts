// T-155, sous-tâche 3 : accepter plus tôt (après un premier ou un second refus) et la mission courte de QA qui produit le dossier.
// Règle 3 (machine à états : les correctifs arrêtés, le ticket qui attend le dossier, le compte des refus qui ne bouge pas), règle 1
// (ni le Pilote ni un exécuteur ne déclenchent la mission courte) et règle 4 (accepter demande : sans `confirm`, rien n'est écrit).
// Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connector } from "../src/tickets/connector.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { fileNotebook } from "../src/orchestrator/notebook.ts";
import { ACCEPTED_PR_SENTENCE, acceptancesOf, awaitsDossier, dossierDoneFor, stoppedOf, WIP_COMMIT_MESSAGE } from "../../../shared/src/ticket/accept.ts";
import { dossierOf } from "../../../shared/src/ticket/dossier.ts";
import { proposalsOf, reviewOf } from "../../../shared/src/ticket/review.ts";
import { koStreak, verdictsOf } from "../../../shared/src/ticket/verdicts.ts";
import { FakeHost, inQa, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; code?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const SECRET_DEFECT = "the token endpoint answers without checking the caller";
const KO = {
  verdict: "ko" as const,
  defects: [
    { subtask: "T-2.1", text: "the column is empty", reason: "unmet" as const },
    { subtask: "T-2.2", text: SECRET_DEFECT, reason: "introduced" as const, security: true as const },
  ],
};
const comments = async (tickets: Connector) => (await tickets.listComments({ ticket: "T-2" })).comments;
const fixesOf = async (tickets: Connector) => (await tickets.listSubtasks({ ticket: "T-2" })).filter((s) => s.kind === "fix");

// Un premier refus : les correctifs sont créés, le ticket est en `dev`, et l'exécuteur `b` tient le premier correctif.
async function afterOneRefusal() {
  const f = await inQa(["a", "b"]);
  await f.tickets.setTicketStatus({ id: "T-1", status: "todo" });
  f.host.qaDone("a", KO);
  await turn(f);
  const fixes = await fixesOf(f.tickets);
  assert.ok(fixes.length >= 1);
  const first = fixes[0]!;
  await f.tickets.setSubtaskStatus({ id: first.id, status: "in-dev" });
  f.host.executors[1]!.mission = { kind: "dev", ticket: "T-2", subtask: first.id, repository: "web", branch: `agent/${first.fixes}`, base: "agent/T-2.1" };
  f.host.executors[1]!.session = "working";
  const notebook = fileNotebook(mkdtempSync(join(tmpdir(), "forge-accept-early-")));
  const d = { tickets: f.tickets, problems: () => [], log: () => {}, host: f.host, notebook } as unknown as ChannelDeps;
  return { ...f, d, notebook, first, fixes };
}

async function accept(f: Awaited<ReturnType<typeof afterOneRefusal>>, by = "alice") {
  const read = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  return { read, done: await as(f.d, "human", { op: "accept-refusal", id: "T-2", verdict: read.event, confirm: true, by }) };
}

test("without confirm the gesture only reads, and says what it would stop; nothing is written", async () => {
  const f = await afterOneRefusal();
  const before = (await comments(f.tickets)).length;
  const r = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual([r.confirmed, r.early, (r.stopping as string[]).includes(f.first.id)], [false, true, true]);
  assert.equal((await comments(f.tickets)).length, before);
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.equal(f.notebook.list().length, 0);
  assert.ok(!f.host.calls.some((c) => c.startsWith("stop")));
});

test("neither the Pilot nor the mission API accepts early", async () => {
  const f = await afterOneRefusal();
  const r = await as(f.d, "pilot", { op: "accept-refusal", id: "T-2" });
  assert.equal(r.ok, false);
  assert.equal(acceptancesOf(await comments(f.tickets)).length, 0);
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "dev");
});

test("accepting after a first refusal stops the fixes under way, files their sub-tasks as cancelled, and waits for the dossier", async () => {
  const f = await afterOneRefusal();
  const { done } = await accept(f);
  assert.equal(done.ok, true, done.error);
  // The executor is stopped by the stop operation; the sub-tasks are cancelled, neither deleted nor resumed.
  assert.ok(f.host.calls.includes("stop b cancelled"));
  const after = await fixesOf(f.tickets);
  assert.equal(after.length, f.fixes.length);
  assert.ok(after.every((s) => s.status === "cancelled"));
  // The ticket is in QA, not in review: it waits for the dossier, and it is not "held".
  const t = await f.tickets.getTicket({ id: "T-2" });
  const cs = await comments(f.tickets);
  assert.equal(t.status, "qa");
  assert.equal(awaitsDossier(t, cs), true);
  assert.equal(acceptancesOf(cs).length, 1);
  // The stopped fix and the branch it fixes are kept, for the short mission to name.
  const event = verdictsOf(cs).at(-1)!.event;
  assert.deepEqual(stoppedOf(cs, event), [{ fix: f.first.id, branch: `agent/${f.first.fixes}` }]);
  // The defects go to the notebook as for the third refusal.
  assert.deepEqual(f.notebook.list().map((e) => e.kind).sort(), ["old-defect", "vulnerability"]);
  // A replay writes nothing more.
  const n = cs.length;
  assert.equal((await accept(f)).done.ok, true);
  assert.equal((await comments(f.tickets)).length, n);
  assert.equal(f.notebook.list().length, 2);
});

test("the gesture sent again after a stop that failed stops the executor that still holds the cancelled fix", async () => {
  const f = await afterOneRefusal();
  f.host.failStop = true;
  const first = await accept(f);
  assert.deepEqual([first.done.ok, first.done.code], [false, "refused"]);
  f.host.failStop = false;
  const again = await accept(f);
  assert.equal(again.done.ok, true, again.done.error);
  assert.ok(f.host.calls.includes("stop b cancelled"));
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "qa");
});

test("a verdict that is not the last one is refused, and nothing is stopped", async () => {
  const f = await afterOneRefusal();
  const read = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  const stale = await as(f.d, "human", { op: "accept-refusal", id: "T-2", verdict: (read.event as number) - 1, confirm: true });
  assert.deepEqual([stale.ok, stale.code], [false, "stale"]);
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.ok(!f.host.calls.some((c) => c.startsWith("stop")));
});

test("a ticket whose next QA is running cannot be accepted: its verdict is on its way", async () => {
  const f = await afterOneRefusal();
  for (const s of await fixesOf(f.tickets)) await f.tickets.setSubtaskStatus({ id: s.id, status: "done" });
  await f.tickets.setTicketStatus({ id: "T-2", status: "qa" });
  f.host.executors[1]!.mission = null;
  f.host.executors[0]!.mission = { kind: "qa", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  const { done } = await accept(f);
  assert.deepEqual([done.ok, done.code], [false, "refused"]);
  assert.equal(acceptancesOf(await comments(f.tickets)).length, 0);
});

test("the short mission carries the dossier-only mark, names the stopped fix and its work-in-progress commit, and no verdict is written", async () => {
  const f = await afterOneRefusal();
  await accept(f);
  // The stopped fix's executor is released by the host (its `stopped` event); the tick then gives the ticket its short QA.
  f.host.stopped("b", "interim", true, "cancelled");
  f.host.executors[0]!.mission = null;
  f.host.executors[0]!.session = "idle";
  const verdictsBefore = verdictsOf(await comments(f.tickets)).length;
  await turn(f);
  const mission = f.host.assigned.at(-1)!.mission;
  assert.equal(mission.kind, "qa");
  assert.equal(mission.dossierOnly, true);
  assert.equal(mission.lastTry, undefined);
  assert.match(mission.instruction, new RegExp(f.first.id.replace(".", "\\.")));
  assert.ok(mission.instruction.includes(WIP_COMMIT_MESSAGE));
  assert.ok(mission.instruction.includes(`agent/${f.first.fixes}`));
  // The security defect is counted in the mission text, never named: the QA could copy it in a piece.
  assert.ok(!mission.instruction.includes(SECRET_DEFECT));
  assert.match(mission.instruction, /1 more with the security mark/);
  // The ticket still waits: not in review, and no verdict was written by launching.
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal(verdictsOf(await comments(f.tickets)).length, verdictsBefore);
});

test("the dossier comes back: the ticket goes to review, with the sentence, the dossier and the line; no verdict, the count does not move", async () => {
  const f = await afterOneRefusal();
  await accept(f);
  f.host.stopped("b", "interim", true, "cancelled");
  f.host.executors[0]!.mission = null;
  await turn(f);
  const holder = f.host.executors.find((e) => e.mission?.kind === "qa")!;
  const before = await comments(f.tickets);
  const streak = koStreak(verdictsOf(before));
  const verdicts = verdictsOf(before).length;
  // The short report: the pieces, the pull request texts, one of them copying the security defect.
  f.host.qaDone(holder.name, {
    verdict: "ok", defects: [], dossierOnly: true,
    summary: "A column.", deliveryNotes: [], humanTests: [{ run: "forge tickets", expect: "a column" }], frameGap: "Nothing.",
    prs: [{ subtask: "T-2.1", title: "feat: one", body: "Body one" }, { subtask: "T-2.2", title: "feat: two", body: `Body two. Also: ${SECRET_DEFECT}.` }],
  });
  await turn(f);
  const t = await f.tickets.getTicket({ id: "T-2" });
  const cs = await comments(f.tickets);
  assert.equal(t.status, "human-review");
  // Neither an accord nor a refusal: no verdict line, the streak is where it was.
  assert.equal(verdictsOf(cs).length, verdicts);
  assert.equal(koStreak(verdictsOf(cs)), streak);
  assert.equal(dossierDoneFor(cs, verdictsOf(cs).at(-1)!.event), true);
  assert.equal(awaitsDossier(t, cs), false);
  assert.equal(dossierOf(cs)?.summary, "A column.");
  for (const p of proposalsOf(cs)) {
    assert.ok(p.body.includes(ACCEPTED_PR_SENTENCE), p.subtask);
    assert.ok(!`${p.title}\n${p.body}`.includes(SECRET_DEFECT), p.subtask);
  }
  assert.match(reviewOf(cs)!.text, /Accepted by the human despite the QA's refusal/);
  // The executor is released, and no second QA starts on its own.
  assert.equal(f.host.executors.find((e) => e.name === holder.name)!.mission, null);
});

test("pieces the QA could not produce are told under Needs your attention, and never keep the ticket", async () => {
  const f = await afterOneRefusal();
  await accept(f);
  f.host.stopped("b", "interim", true, "cancelled");
  f.host.executors[0]!.mission = null;
  await turn(f);
  const holder = f.host.executors.find((e) => e.mission?.kind === "qa")!;
  f.host.qaDone(holder.name, { verdict: "ok", defects: [], dossierOnly: true, prs: [] });
  await turn(f);
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.match(reviewOf(await comments(f.tickets))!.text.split("## ")[1]!, /could not produce/);
});

test("a short report that no acceptance waits for is left aside: the ticket does not move", async () => {
  const f = await afterOneRefusal();
  // The fixes are done and the ticket is in QA, nobody accepted: an executor returns a short report all the same.
  for (const s of await fixesOf(f.tickets)) await f.tickets.setSubtaskStatus({ id: s.id, status: "done" });
  await f.tickets.setTicketStatus({ id: "T-2", status: "qa" });
  const host: FakeHost = f.host;
  host.executors[0]!.mission = { kind: "qa", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.qaDone("a", { verdict: "ok", defects: [], dossierOnly: true, summary: "x" });
  await turn(f);
  assert.equal((await f.tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal(dossierOf(await comments(f.tickets)), null);
});
