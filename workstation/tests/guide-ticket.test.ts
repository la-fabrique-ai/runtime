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
const OK = (ticket = "T-1") => ({ ticket, already: false, phase: null, pilot: null });

test("a confirmed gesture is sent, then the ticket is read again", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.cancel", params: {} }])),
    rpcAnswers("ticket.cancel", OK())], answers: [2, true, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  // T-221: a cancellation that went through asks hello once (can the host say which pull requests to close?).
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.cancel", "hello", "ticket.read"]);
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
  assert.match(String(sent.params.gesture), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(sent.by, undefined);
});

test("a developer's request only takes a text", async () => {
  const request = { id: "5", subtask: "T-1.1", text: "Which database?", recommended: "Postgres", answer: null };
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "request.answer", params: { request: 5 } }], { requests: [request] })),
    rpcAnswers("request.answer", OK())], answers: [2, 1, "SQLite", true, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(requests(ctx).find((r) => r.verb === "request.answer")!.params, { id: "T-1", request: 5, text: "SQLite" });
});

test("a question of the Pilot may be accepted", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("spec", [{ verb: "request.answer", params: { request: 2, revision: 4 } }])),
    rpcAnswers("request.answer", OK())], answers: [2, 1, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(requests(ctx).find((r) => r.verb === "request.answer")!.params, { id: "T-1", request: 2, accept: true, revision: 4 });
});

// Two questions of the Pilot, open; the menu: Read, Answer question 2, Answer question 3, Back.
const asking = (extra: object) => {
  const request = { id: "5", subtask: "T-1.1", text: "Which database?", recommended: null, answer: null };
  return { rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "request.answer", params: { request: 5 } }], { requests: [request] })),
    rpcAnswers("request.answer", OK())], ...extra };
};
const answersSent = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).filter((r) => r.verb === "request.answer");

test("an answer read and refused is not sent: back to the menu, then skipped", async () => {
  const ctx = fakeContext(asking({ answers: [2, 1, "SQLite", false, 2, 3] }));
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.equal(answersSent(ctx).length, 0);
});

test("an answer written in the editor reaches the host whole, after its confirmation", async () => {
  const text = "first line\n\nsecond line, with more";
  const ctx = fakeContext(asking({ editor: true, answers: [2, 2, text, true, 3] }));
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(answersSent(ctx).map((r) => r.params), [{ id: "T-1", request: 5, text }]);
  assert.ok(ctx.out_lines.some((l) => l.includes("second line, with more")));
});

const questions = () => whole("spec", [{ verb: "request.answer", params: { request: 2, revision: 1 } }, { verb: "request.answer", params: { request: 3, revision: 1 } }],
  { awaits: "question" });

test("after an answer the next open question follows; a skipped question sends nothing", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", questions()), rpcAnswers("request.answer", OK())], answers: [2, 3, 1, 4] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(requests(ctx).filter((r) => r.verb === "request.answer").map((r) => r.params), [{ id: "T-1", request: 3, accept: true, revision: 1 }]);
});

test("the executors' requests follow one another too, and skipping each sends nothing", async () => {
  const asked = (id: string) => ({ id, subtask: "T-1.1", text: "Which database?", recommended: null, answer: null });
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "request.answer", params: { request: 5 } }, { verb: "request.answer", params: { request: 6 } }],
    { requests: [asked("5"), asked("6")] })), rpcAnswers("request.answer", OK())], answers: [2, 2, 2, 4] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.ok(!verbs(ctx).includes("request.answer"), verbs(ctx).join(" "));
  assert.equal(verbs(ctx).filter((v) => v === "ticket.read").length, 4); // the menu, after each one, the menu again
});

test("stale: its message, the ticket read again", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("spec", [{ verb: "ticket.approve", params: { file: "spec", revision: 3 } }])),
    rpcAnswers("ticket.revision", version("spec", 3)),
    rpcRefuses("ticket.approve", "stale", "the spec has a newer version", { current: 4 })], answers: [2, 1, true, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.revision", "ticket.approve", "ticket.read"]);
});

// One version as ticket.revision gives it: a spec's text, or a split's items.
function version(file: "spec" | "split", revision: number) {
  return { ticket: "T-1", file, revision, note: "", at: "2026-12-01T10:00:00.000Z", approvedAt: null, approvedBy: null,
    text: file === "spec" ? "# Goal\nExport a CSV." : null,
    items: file === "split" ? [{ repository: "web", title: "The export", text: "A CSV of the orders.", covers: ["Goal"] }] : null };
}
const review = (file: "spec" | "split", revision: number) => whole("spec", [{ verb: "ticket.approve", params: { file, revision } },
  { verb: "ticket.request-change", params: { file, revision } }, { verb: "ticket.cancel", params: {} }]);

test("a version waiting for approval is one entry: its review shows it, then approving sends the version shown", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", review("split", 2)), rpcAnswers("ticket.revision", version("split", 2)),
    rpcAnswers("ticket.approve", OK())], answers: [2, 1, true, 4] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(requests(ctx).find((r) => r.verb === "ticket.revision")!.params, { id: "T-1", file: "split", revision: 2 });
  assert.deepEqual(requests(ctx).find((r) => r.verb === "ticket.approve")!.params, { id: "T-1", file: "split", revision: 2 });
});

test("asking a change from the review sends the version shown, with the text typed", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", review("spec", 3)), rpcAnswers("ticket.revision", version("spec", 3)),
    rpcAnswers("ticket.request-change", OK())], answers: [2, 2, "Add the totals", 4] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  const sent = requests(ctx).find((r) => r.verb === "ticket.request-change")!.params;
  assert.deepEqual({ ...sent, gesture: undefined }, { id: "T-1", file: "spec", revision: 3, text: "Add the totals", gesture: undefined });
});

test("Back from the review sends nothing", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", review("spec", 3)), rpcAnswers("ticket.revision", version("spec", 3))], answers: [2, 3, 4] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.revision", "ticket.read"]);
});

test("outcome-unknown: said, read again, sent once", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.cancel", params: {} }])),
    rpcFails("ticket.cancel", 255)], answers: [2, true, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.cancel", "ticket.read"]);
});

test("a verb of a newer host is not sent", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.teleport", params: {} }]))], answers: [2, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "ticket.read"]);
});

// An older host answers ticket.read without `actions`: the protocol's schema refuses the answer (results.ts,
// which this work does not change), and the loop says so instead of throwing.
test("an older host: no actions", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", undefined))], answers: [] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  assert.deepEqual(verbs(ctx), ["ticket.read", "hello"]);
});

test("a ticket in human review offers fetch, preview and ship", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("human-review", []))], answers: [6] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  const menu = ctx.err_lines.join("\n");
  for (const entry of [/Fetch/, /Preview/, /Ship/]) assert.match(menu, entry);
});

// T-188: the channel takes a gesture with the decision "change" only; the loop sends none with "continue".
test("continuing with a changed brief is sent without a gesture", async () => {
  const ctx = fakeContext({ rules: [rpcAnswers("ticket.read", whole("dev", [{ verb: "ticket.decide-brief", params: { decision: "continue" } }])),
    rpcAnswers("ticket.decide-brief", OK())], answers: [2, true, 3] });
  assert.equal(await ticketMenu(ctx, HOST, "T-1"), "back");
  const sent = requests(ctx).find((r) => r.verb === "ticket.decide-brief")!;
  assert.deepEqual(sent.params, { id: "T-1", decision: "continue" });
});
