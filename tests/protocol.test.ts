import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUEST_MAX, RpcError, okLine, failLine, parseAnswer } from "../cli/lib/protocol/envelope.ts";
import { VERBS } from "../cli/lib/protocol/verbs.ts";
import { answerLine, type RpcDeps } from "../cli/lib/rpc/server.ts";
import { HANDLERS } from "../cli/lib/rpc/handlers.ts";
import type { ProjectConfig } from "../cli/lib/project-config.ts";
import { fakeContext } from "./lib/fake-context.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeIncus } from "./lib/fake-incus.ts";
import { home, inControl, project, useHome } from "./lib/control-fixture.ts";
import { loadConfig } from "../cli/lib/config.ts";
import { configPath } from "../cli/lib/paths.ts";

// Le protocole d'un écran (docs/superpowers/specs/2026-12-06-host-rpc-design.md).

test("every verb of the spec is in the table, and no other", () => {
  assert.deepEqual(Object.keys(VERBS).sort(), [
    "brief.read", "hello", "pilot.messages", "pilot.open", "pilot.send", "pilot.start", "request.answer", "status",
    "ticket.approve", "ticket.cancel", "ticket.new", "ticket.note", "ticket.prepare", "ticket.read", "ticket.request-change",
    "ticket.retry", "ticket.revision", "ticket.spec-request", "ticket.tell", "tickets.list",
  ]);
});
test("no verb of the reserved channel that belongs to ship, comments, sync or the brief deposit", () => {
  for (const v of Object.keys(VERBS)) assert.doesNotMatch(v, /shipped|merged|peer|pr-states|brief-changed/);
});
test("params are strict: an unknown field is refused", () => {
  assert.equal(VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "spec", revision: 1, extra: 1 }).success, false);
  assert.equal(VERBS["ticket.approve"].params.safeParse({ id: "T-1", file: "spec", revision: 1 }).success, true);
});
test("an answer line round-trips, with its id", () => {
  assert.deepEqual(parseAnswer(okLine({ a: 1 }, "x")), { v: 1, id: "x", ok: true, data: { a: 1 } });
  assert.deepEqual(parseAnswer(failLine(new RpcError("stale", "read it again", 4))), { v: 1, ok: false, error: { code: "stale", message: "read it again", current: 4 } });
  assert.equal(parseAnswer("not json"), null);
  assert.equal(parseAnswer('{"version":1,"tickets":[]}'), null);
});
test("only pilot.open asks for the SSH agent", () => {
  assert.deepEqual(Object.entries(VERBS).filter(([, s]) => "forwardAgent" in s).map(([v]) => v), ["pilot.open"]);
});

// Le serveur : un projet quelconque, `hello` réel, `status` remplacé par chaque test.
const someProject = {} as ProjectConfig;
const deps: RpcDeps = { handlers: HANDLERS, project: () => someProject, commit: () => null };
const line = async (input: unknown, over: Partial<RpcDeps> = {}) =>
  JSON.parse(await answerLine(fakeContext(), typeof input === "string" ? input : JSON.stringify(input), { ...deps, ...over }));

test("hello answers the protocol, the commit and the verbs, without a project", async () => {
  const a = await line({ v: 1, verb: "hello" }, { project: () => null, commit: () => "abc" });
  assert.deepEqual(a, { v: 1, ok: true, data: { protocol: 1, commit: "abc", verbs: Object.keys(VERBS) } });
});
test("a malformed request is usage, another version is version, an unknown verb is unknown-verb", async () => {
  for (const bad of ["", "not json", "[]", '{"v":1}', JSON.stringify({ v: 1, verb: "hello", extra: 1 }), JSON.stringify({ v: 1, verb: "hello", params: "x" })]) {
    assert.equal((await line(bad)).error.code, "usage", bad);
  }
  assert.equal((await line({ v: 2, verb: "hello" })).error.code, "version");
  assert.equal((await line({ v: 1, verb: "Hello" })).error.code, "unknown-verb");
  assert.equal((await line("x".repeat(REQUEST_MAX + 1))).error.code, "usage");
});
test("the id of a request is echoed", async () => {
  assert.equal((await line({ v: 1, id: "r-7", verb: "hello" })).id, "r-7");
  assert.equal((await line({ v: 1, id: "r-8", verb: "nope" })).id, "r-8");
});
test("a verb other than hello needs a project", async () => {
  assert.equal((await line({ v: 1, verb: "status" }, { project: () => null })).error.code, "refused");
});
test("a handler that outlives its budget answers timeout, once", async () => {
  const handlers = { ...deps.handlers, status: () => new Promise<never>(() => {}) };
  const a = await line({ v: 1, verb: "status" }, { handlers, budgetMs: () => 20 });
  assert.equal(a.error.code, "timeout");
});
test("an RpcError keeps its code and current; anything else is internal", async () => {
  const thrower = (e: unknown) => ({ ...deps.handlers, status: async () => { throw e; } });
  assert.deepEqual((await line({ v: 1, verb: "status" }, { handlers: thrower(new RpcError("stale", "again", 4)) })).error, { code: "stale", message: "again", current: 4 });
  assert.equal((await line({ v: 1, verb: "status" }, { handlers: thrower(new Error("boom")) })).error.code, "internal");
});

// Les verbes réels, par answerLine, sur le projet du test et son faux contrôle.
useHome();
const rpc = async (f: { ctx: ReturnType<typeof fakeContext> }, req: object) =>
  JSON.parse(await answerLine(f.ctx, JSON.stringify(req), { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));
const stoppedControl = () => {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-control", { status: "Stopped", config: { "user.forge.role": "control" } });
  return fake;
};
const TICKET = {
  ticket: { id: "T-1", title: "Paginate", description: "d", status: "spec", priority: 2, repositories: [{ name: "web", base: "main" }] },
  subtasks: [], requests: [], comments: [],
  revisions: [{ ticket: "T-1", file: "spec", revision: 1, text: "# Spec\n", items: null, note: "n", at: "2026-12-04T09:12:00.000Z", approvedAt: null, approvedBy: null }],
};
const readsOf = (ticket: object = TICKET) => [
  { match: "forge-team ticket T-1 --json", stdout: JSON.stringify(ticket) },
  { match: "forge-team mission T-1 --json", stdout: JSON.stringify({ spec: null, answers: null, split: null }) },
  { match: "forge-team ticket T-404 --json", code: 1, stdout: '{"ok":false,"error":"ticket not found: T-404","code":"not-found"}\n', stderr: "forge-team: ticket not found: T-404\n" },
];

test("tickets.list: the tickets and the problems; a stopped control is control-unreachable", async () => {
  const ok = await rpc(project(inControl(), [{ match: "forge-team tickets", stdout: '{"tickets":[],"problems":[]}' }]), { v: 1, verb: "tickets.list" });
  assert.equal(ok.ok, true);
  assert.deepEqual(Object.keys(ok.data).sort(), ["problems", "tickets"]);
  assert.equal((await rpc(project(stoppedControl()), { v: 1, verb: "tickets.list" })).error.code, "control-unreachable");
});
test("ticket.read: today's fields and the actions; an unknown ticket is not-found", async () => {
  const ok = await rpc(project(inControl(), readsOf()), { v: 1, verb: "ticket.read", params: { id: "T-1" } });
  assert.ok(Array.isArray(ok.data.actions), JSON.stringify(ok));
  assert.equal(VERBS["ticket.read"].result.safeParse(ok.data).success, true);
  assert.equal((await rpc(project(inControl(), readsOf()), { v: 1, verb: "ticket.read", params: { id: "T-404" } })).error.code, "not-found");
});
test("ticket.revision, brief.read and status: one accepted, one refused each", async () => {
  const v = await rpc(project(inControl(), readsOf()), { v: 1, verb: "ticket.revision", params: { id: "T-1", file: "spec", revision: 1 } });
  assert.equal(v.data.text, "# Spec\n");
  assert.equal((await rpc(project(inControl(), readsOf()), { v: 1, verb: "ticket.revision", params: { id: "T-1", file: "spec", revision: 2 } })).error.code, "not-found");
  const store = join(home, ".local", "share", "agent-forge", "briefs");
  mkdirSync(join(store, "shop"), { recursive: true });
  writeFileSync(join(store, "shop", "story.md"), "a story\n");
  assert.deepEqual((await rpc(project(), { v: 1, verb: "brief.read", params: { path: "shop/story.md" } })).data, { path: "shop/story.md", bytes: 8, text: "a story\n" });
  assert.equal((await rpc(project(), { v: 1, verb: "brief.read", params: { path: "gone" } })).error.code, "not-found");
  const s = await rpc(project(stoppedControl()), { v: 1, verb: "status" });
  assert.equal(s.ok, true);
  assert.equal(s.data.members.find((m: { name: string }) => m.name === "agent-control").session, "none");
});

// Les gestes, par le canal réservé du faux contrôle. `wake` reste dans les données :
// le design garde les champs de la ligne d'aujourd'hui (§4).
test("ticket.tell: the text travels in the request, unchanged, and the Pilot is told", async () => {
  const body = `He said: "no".\n-- two lines, a leading dash --`;
  const f = project(inControl({ human: { ok: true, already: false, phase: "interview", wake: true } }));
  const a = await rpc(f, { v: 1, verb: "ticket.tell", params: { id: "T-1", text: body, gesture: "g-1" }, by: "Ada" });
  assert.deepEqual(a.data, { ticket: "T-1", already: false, phase: "interview", wake: true, pilot: "told" });
  assert.deepEqual(f.humanRequests[0], { op: "tell", id: "T-1", text: body, gesture: "g-1", by: "Ada" });
  assert.ok(f.ctx.calls.every((argv) => !argv.join(" ").includes("two lines")), "the text is never in an argv");
});
test("a refusal of the channel keeps its code and current", async () => {
  const f = project(inControl({ human: { ok: false, error: "T-1: the spec is at revision 4", code: "stale", current: 4 } }));
  assert.deepEqual((await rpc(f, { v: 1, verb: "ticket.approve", params: { id: "T-1", file: "spec", revision: 3 } })).error,
    { code: "stale", message: "T-1: the spec is at revision 4", current: 4 });
});
test("a refusal without a code, from an orchestrator not yet converged, is refused", async () => {
  const f = project(inControl({ human: { ok: false, error: "T-1 is cancelled" } }));
  assert.equal((await rpc(f, { v: 1, verb: "ticket.cancel", params: { id: "T-1" } })).error.code, "refused");
});
test("a reserved channel that does not answer is control-unreachable", async () => {
  assert.equal((await rpc(project(inControl({ humanExit: 2 })), { v: 1, verb: "ticket.retry", params: { id: "T-1" } })).error.code, "control-unreachable");
});
test("a gesture applied whose wake-up fails is ok, with a warning", async () => {
  const a = await rpc(project(inControl({ human: { ok: true, already: false, phase: "interview", wake: true }, hcSendFails: true })),
    { v: 1, verb: "ticket.tell", params: { id: "T-1", text: "x", gesture: "g-2" } });
  assert.equal(a.ok, true);
  assert.equal(a.data.pilot, "not told");
  assert.equal(a.data.warnings[0].code, "pilot-not-told");
});
test("each write verb sends its op", async () => {
  const sent = async (verb: string, params: object) => {
    const f = project(inControl({ human: { ok: true, ticket: "T-9", already: false, phase: null, wake: false, cleared: 1 } }));
    await rpc(f, { v: 1, verb, params });
    return f.humanRequests[0]!.op;
  };
  assert.equal(await sent("ticket.new", { title: "t", text: "x", gesture: "g", repository: "web" }), "new");
  assert.equal(await sent("ticket.prepare", { id: "T-1" }), "prepare");
  assert.equal(await sent("ticket.note", { id: "T-1", text: "x", gesture: "g" }), "note");
  assert.equal(await sent("ticket.spec-request", { id: "T-1" }), "spec-request");
  assert.equal(await sent("ticket.request-change", { id: "T-1", file: "spec", revision: 1, text: "x", gesture: "g" }), "request-change");
  assert.equal(await sent("ticket.approve", { id: "T-1", file: "split", revision: 1 }), "approve");
  assert.equal(await sent("ticket.cancel", { id: "T-1" }), "cancel");
  assert.equal(await sent("ticket.retry", { id: "T-1" }), "retry");
  assert.equal(await sent("request.answer", { id: "T-1", request: 2, text: "x" }), "answer");
});
