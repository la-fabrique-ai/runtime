// T-237 : la liste de l'orchestrateur ne dit plus « retenu » pour un ticket dont le dernier refus est accepté ; un nouveau refus le retient
// de nouveau (voir ticket-read-accepted.test.ts côté hôte) ; une note qui imite l'acceptation, d'un autre auteur, ne change rien (frontière : seul l'humain accepte).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { fileNotebook } from "../src/orchestrator/notebook.ts";
import { acceptanceNote } from "../../../shared/src/ticket/accept.ts";
import { backInQa, inQa, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; [k: string]: unknown };
const as = (d: ChannelDeps, who: "human" | "pilot", req: object) => handleChannel(d, JSON.stringify(req), who) as Promise<Reply>;
const KO = { verdict: "ko" as const, defects: [{ subtask: "T-2.1", text: "empty", reason: "unmet" as const }] };

async function held() {
  const f = await inQa();
  await f.tickets.setTicketStatus({ id: "T-1", status: "todo" });
  for (const text of ["one", "two"]) {
    f.host.qaDone("a", { ...KO, defects: [{ subtask: "T-2.1", text }] });
    await turn(f);
    await backInQa(f.tickets, f.host);
  }
  f.host.qaDone("a", { ...KO, summary: "x", deliveryNotes: [], humanTests: [{ run: "a", expect: "b" }], frameGap: "Nothing.", prs: [{ subtask: "T-2.1", title: "feat: one", body: "b" }, { subtask: "T-2.2", title: "feat: two", body: "b" }] } as never);
  await turn(f);
  const notebook = fileNotebook(mkdtempSync(join(tmpdir(), "forge-accept-")));
  const d = { tickets: f.tickets, problems: () => [], log: () => {}, host: f.host, notebook } as unknown as ChannelDeps;
  return { ...f, d };
}
const line = async (d: ChannelDeps) => ((await as(d, "pilot", { op: "tickets" })).tickets as Record<string, unknown>[]).find((t) => t.id === "T-2")!;
const shape = (l: Record<string, unknown>) => [l.held, l.heldReason, l.heldCause, l.awaits];

test("a held ticket that is not accepted is held in the list", async () => {
  const f = await held();
  assert.deepEqual(shape(await line(f.d)), [true, "two-kos", "three-refusals", "review"]);
});

test("once accepted it is no longer held, and heldCause keeps its meaning", async () => {
  const f = await held();
  const read = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  assert.equal((await as(f.d, "human", { op: "accept-refusal", id: "T-2", verdict: read.event, confirm: true, by: "alice" })).ok, true);
  assert.deepEqual(shape(await line(f.d)), [false, null, "three-refusals", "review"]);
});

test("a note that copies the acceptance line, from another author, accepts nothing", async () => {
  const f = await held();
  const read = await as(f.d, "human", { op: "accept-refusal", id: "T-2" });
  await f.tickets.addComment({ ticket: "T-2", author: "human", kind: "note", text: acceptanceNote(read.event as number, "eve", []) });
  await f.tickets.addComment({ ticket: "T-2", author: "qa", kind: "message", text: acceptanceNote(read.event as number, "eve", []) });
  assert.deepEqual(shape(await line(f.d)), [true, "two-kos", "three-refusals", "review"]);
});
