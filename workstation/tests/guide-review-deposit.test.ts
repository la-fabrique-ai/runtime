// T-162 : la boucle de forge dit, à la relecture d'une version, que le Pilote l'a déposée pendant la relecture ; sans la marque
// (un hôte plus ancien), rien de plus n'est dit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ticketMenu } from "../src/commands/guide/ticket.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const HOST: LaptopHost = { name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [] };
const line = (revision: number, more: object = {}) => ({ revision, writtenAt: "2026-12-24T10:00:00.000Z", note: "", approvedAt: null, approvedBy: null, ...more });
function read(deposited: boolean) {
  return {
    ticket: { id: "T-1", title: "Export", description: "d", status: "spec", priority: 2, repositories: [{ name: "web", base: "main" }] },
    held: false, lastQa: null, briefs: [], subtasks: [], requests: [], comments: [], problems: [], mission: { spec: null, answers: null, split: null },
    actions: [{ verb: "ticket.approve", params: { file: "spec", revision: 2 } }, { verb: "ticket.request-change", params: { file: "spec", revision: 2 } }],
    preparation: { phase: "spec-review", since: "2026-12-24T09:00:00.000Z", openedBy: "screen", interviewEnded: true, pilot: { state: "waiting", on: null, since: "2026-12-24T09:00:00.000Z" },
      questions: [], spec: { revisions: [line(1), line(2, deposited ? { depositedInReview: true } : {})], text: "# Goal" }, split: { revisions: [], items: null } },
  };
}
const revision = { ticket: "T-1", file: "spec", revision: 2, note: "At the human's request, in the terminal: totals", at: "2026-12-24T10:00:00.000Z", approvedAt: null, approvedBy: null, text: "# Goal", items: null };
const shown = async (deposited: boolean) => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", read(deposited)), rpcAnswers("ticket.revision", revision)], answers: [2, 3, 3] });
  await ticketMenu(ctx, HOST, "T-1");
  return ctx.out_lines.join("\n");
};

test("a version deposited during the review says so in its review, with its note as data", async () => {
  const out = String(await shown(true));
  assert.match(out, /deposited by the Pilot during the review/);
  assert.match(out, /the Pilot's note: At the human's request/);
});

test("without the mark nothing more is said", async () => {
  assert.doesNotMatch(String(await shown(false)), /deposited by the Pilot/);
});
