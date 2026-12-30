// T-237 : un ticket retenu dont le dernier refus est accepté se lit « à relire » (`held` faux, `heldReason` nul, raison `review`),
// offre `relaunch` sans `accept` ; un nouveau refus le retient de nouveau. Règle 3 des tests (une machine à états) : l'hôte seul dit « retenu ».
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerLine } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { acceptanceNote } from "../../shared/src/ticket/accept.ts";
import { verdictText, type Outcome } from "../../shared/src/ticket/verdicts.ts";

useHome();
const rpc = async (f: { ctx: Parameters<typeof answerLine>[0] }, req: object) =>
  JSON.parse(await answerLine(f.ctx, JSON.stringify(req), { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));

let n = 0;
const note = (text: string, author = "orchestrator") => ({ id: `${String(++n).padStart(6, "0")}`, ticket: "T-1", author, kind: "note", at: "2026-12-02T10:00:00Z", text });
const refusal = (event: number) => note(verdictText(event, { verdict: "ko", defects: [{ subtask: "T-1.1", text: "empty" }], ran: [] }, "held for the human" as Outcome, 2));
const accept = (event: number, author = "orchestrator") => note(acceptanceNote(event, "alice", [{ subtask: "T-1.1", text: "empty" }]), author);

const read = async (comments: object[]) => {
  const ticket = {
    ticket: { id: "T-1", title: "Paginate", description: "d", status: "human-review", priority: 2, repositories: [{ name: "web", base: "main" }] },
    subtasks: [], requests: [], comments,
  };
  const f = project(inControl(), [
    { match: "forge-team ticket T-1 --json", stdout: JSON.stringify(ticket) },
    { match: "forge-team mission T-1 --json", stdout: JSON.stringify({ spec: null, answers: null, split: null }) },
  ]);
  const r = await rpc(f, { v: 1, verb: "ticket.read", params: { id: "T-1" } });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.data;
};

test("a held ticket that is not accepted stays held and offers relaunch and accept", async () => {
  const d = await read([refusal(3)]);
  assert.deepEqual([d.held, d.heldReason, d.state, d.stateReason.code, d.offered, d.accepted], [true, "two-kos", "you", "held", ["relaunch", "accept"], null]);
});

test("a held ticket whose last refusal is accepted reads as a review: not held, reason review, relaunch without accept, accepted given", async () => {
  const d = await read([refusal(3), accept(3)]);
  assert.deepEqual([d.held, d.heldReason, d.state, d.stateReason.code, d.offered], [false, null, "you", "review", ["relaunch"]]);
  assert.deepEqual([d.accepted.by, d.accepted.event], ["alice", 3]);
});

test("a new refusal after the acceptance holds the ticket again and offers accept again", async () => {
  const d = await read([refusal(3), accept(3), refusal(4)]);
  assert.deepEqual([d.held, d.heldReason, d.stateReason.code, d.offered, d.accepted], [true, "two-kos", "held", ["relaunch", "accept"], null]);
});

test("an acceptance note by another author, or for another verdict, changes nothing", async () => {
  for (const comments of [[refusal(3), accept(3, "human")], [refusal(3), accept(3, "qa")], [refusal(3), accept(2)]]) {
    const d = await read(comments);
    assert.deepEqual([d.held, d.stateReason.code, d.offered, d.accepted], [true, "held", ["relaunch", "accept"], null]);
  }
});
