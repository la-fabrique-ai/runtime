// Le menu d'un ticket dans la boucle de forge : ses entrées sont les actions que l'hôte renvoie, et
// ce qui manque à chacune est demandé avant l'envoi (plan de la petite CLI, tâche 3 ; design §5 et §6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ticketMenu } from "../src/commands/guide/ticket.ts";
import type { LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcFails, rpcRefuses } from "../../tests/lib/fake-rpc.ts";

const HOST: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [],
};
// ticket.read for T-1: its status, the actions the host offers, and anything else.
function whole(status: string, actions: { verb: string; params: Record<string, unknown> }[] | undefined, more: object = {}) {
  return {
    ticket: { id: "T-1", title: "Export", description: "Export a CSV.", status, priority: 2, repositories: [{ name: "web", base: "main" }] },
    held: false, lastQa: null, briefs: [], subtasks: [], requests: [], comments: [], problems: [],
    mission: { spec: null, answers: null, split: null }, ...(actions === undefined ? {} : { actions }), ...more,
  };
}
const verbs = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).map((r) => r.verb);
const said = (ctx: ReturnType<typeof fakeContext>) => [...ctx.out_lines, ...ctx.err_lines].join("\n");
const OK = (ticket = "T-1") => ({ ticket, already: false, phase: null, pilot: null });

test("a confirmed gesture is sent, then the ticket is read again", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.cancel", params: {} }])),
    rpcAnswers("ticket.cancel", OK())], answers: [2, true, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.cancel", "ticket.read"]);
  assert.deepEqual(requests(ctx)[1]!.params, { id: "T-1" });
});

test("a no sends nothing", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.cancel", params: {} }])),
    rpcAnswers("ticket.cancel", OK())], answers: [2, false, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.read"]);
});

test("Ctrl-C while typing sends nothing", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.tell", params: {} }])),
    rpcAnswers("ticket.tell", OK())], answers: [2, null, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.ok(!verbs(ctx).includes("ticket.tell"), verbs(ctx).join(" "));
});

test("an empty text sends nothing", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.tell", params: {} }])),
    rpcAnswers("ticket.tell", OK())], answers: [2, "  ", 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.ok(!verbs(ctx).includes("ticket.tell"), verbs(ctx).join(" "));
});

test("a typed text carries a fresh gesture", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.note", params: {} }])),
    rpcAnswers("ticket.note", OK())], answers: [2, "Check the totals", 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  const sent = requests(ctx).find((r) => r.verb === "ticket.note")!;
  assert.equal(sent.params.id, "T-1");
  assert.equal(sent.params.text, "Check the totals");
  // The text is asked under the action's label, not its key.
  assert.ok(ctx.err_lines.includes("Add a note> "), ctx.err_lines.join("\n"));
  assert.match(String(sent.params.gesture), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(sent.by, undefined);
});

test("a developer's request only takes a text", async () => {
  const request = { id: "5", subtask: "T-1.1", text: "Which database?", recommended: "Postgres", answer: null };
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "request.answer", params: { request: 5 } }], { requests: [request] })),
    rpcAnswers("request.answer", OK())], answers: [2, "SQLite", 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(requests(ctx).find((r) => r.verb === "request.answer")!.params, { id: "T-1", request: 5, text: "SQLite" });
  assert.match(said(ctx), /Which database\?/);
  assert.match(said(ctx), /Postgres/);
});

test("a question of the Pilot may be accepted", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("spec", [{ verb: "request.answer", params: { request: 2, revision: 4 } }])),
    rpcAnswers("request.answer", OK())], answers: [2, 1, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(requests(ctx).find((r) => r.verb === "request.answer")!.params, { id: "T-1", request: 2, accept: true, revision: 4 });
});

test("stale: its message, the ticket read again", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("spec", [{ verb: "ticket.approve", params: { file: "spec", revision: 3 } }])),
    rpcRefuses("ticket.approve", "stale", "the spec has a newer version", { current: 4 })], answers: [2, true, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.match(said(ctx), /stale: the spec has a newer version/);
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.approve", "ticket.read"]);
});

test("outcome-unknown: said, read again, sent once", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.cancel", params: {} }])),
    rpcFails("ticket.cancel", 255)], answers: [2, true, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.cancel", "ticket.read"]);
  assert.match(said(ctx), /did not say whether it was done/);
});

test("a verb of a newer host is not sent", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.teleport", params: {} }]))], answers: [2, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.read"]);
  assert.match(said(ctx), /forge update/);
});

// An older host answers ticket.read without `actions`: the protocol's schema refuses the answer (results.ts,
// which this work does not change), and the loop says so instead of throwing.
test("an older host: no actions", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", undefined))], answers: [] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.match(said(ctx), /forge update/);
});

test("a ticket in human review offers fetch, preview and ship", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("human-review", []))], answers: [5] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.match(ctx.err_lines.join("\n"), /Read the ticket \| Fetch its stack \| Preview it \| Ship it \| Back/);
});
