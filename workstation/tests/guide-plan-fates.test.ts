// L'approbation d'une version du plan d'un ticket lancé dans la boucle de forge (T-164) : le sort montré, la confirmation
// qui reprend le résumé, un non qui n'envoie rien ; un hôte sans la capacité donne l'affichage d'avant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readRevision } from "../src/services/host/reading.ts";
import { ticketMenu } from "../src/commands/guide/ticket.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

const HOST: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [],
};
const subtask = (id: string, more: object = {}) => ({ id, repository: "web", position: Number(id.split(".")[1]), rank: Number(id.split(".")[1]), status: "done", kind: "dev", fixes: null, reason: null, branch: `agent/${id}`, pr: null, text: "t", ...more });
const whole = (status = "dev") => ({
  ticket: { id: "T-1", title: "Export", description: "d", status, priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: null, briefs: [], subtasks: [subtask("T-1.1"), subtask("T-1.2", { status: "in-dev" })], requests: [], comments: [], problems: [],
  mission: { spec: null, answers: null, split: null }, changing: { by: "Ada", at: "2026-12-01T00:00:00.000Z", file: "split", revision: 1 },
  actions: [{ verb: "ticket.approve", params: { file: "split", revision: 2 } }],
});
const item = (title: string, more: object = {}) => ({ repository: "web", title, text: "text", covers: [], ...more });
const version = (items: object[]) => ({ ticket: "T-1", file: "split", revision: 2, text: null, items, note: "n", at: "2026-12-02T00:00:00.000Z", approvedAt: null, approvedBy: null });
const verbs = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).map((r) => r.verb);
const OK = { ticket: "T-1", already: false, phase: null, pilot: null };
// Menu entry 1 is "Read the ticket"; the review is entry 2; in the review, Approve is 1.
const run = (items: object[], answers: (string | number | boolean | null)[], status = "dev") => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole(status)), rpcAnswers("ticket.revision", version(items)), rpcAnswers("ticket.approve", OK)], answers: [2, 1, ...answers, 3] });
  return ticketMenu(ctx, HOST, "T-1").then(() => ctx);
};

test("an approval that redoes or removes asks first, and a no sends nothing", async () => {
  const items = [item("A", { subtask: "T-1.1", fate: "keep" }), item("B", { subtask: "T-1.2", fate: "redo" })];
  const ctx = await run(items, [false]);
  assert.match(ctx.err_lines.join("\n"), /Approve the split, version 2: .*T-1\.2/);
  assert.ok(!verbs(ctx).includes("ticket.approve"), verbs(ctx).join(" "));
  const yes = await run(items, [true]);
  assert.deepEqual(requests(yes).find((r) => r.verb === "ticket.approve")!.params, { id: "T-1", file: "split", revision: 2 });
  assert.ok(!verbs(yes).includes("ticket.discard"));
});

test("an approval that keeps and adds is asked once, with the generic yes", async () => {
  const ctx = await run([item("A", { subtask: "T-1.1", fate: "keep" }), item("B", { subtask: "T-1.2", fate: "keep" }), item("C")], [true]);
  assert.ok(verbs(ctx).includes("ticket.approve"));
  assert.ok(!/Approve the split, version 2: /.test(ctx.err_lines.join("\n")));
});

test("a plan without fates (an older host) is shown and approved as before, with no summary", async () => {
  const ctx = await run([item("A"), item("B")], [true]);
  const out = ctx.out_lines.join("\n");
  assert.ok(!/Approving this version/.test(out));
  assert.ok(verbs(ctx).includes("ticket.approve"));
});

test("a reading with a fate or a sub-task alone is refused", async () => {
  for (const bad of [{ fate: "keep" }, { subtask: "T-1.1" }, { subtask: "T-1.1", fate: "burn" }]) {
    const ctx = fakeContext({ rules: [rpcAnswers("ticket.revision", version([item("A", bad)]))] });
    
    await assert.rejects(readRevision(ctx, HOST, "T-1", "split", "2"), JSON.stringify(bad));
  }
});
