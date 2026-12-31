import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUEST_MAX, RpcError, okLine, failLine, parseAnswer } from "../../shared/src/workstation-api/envelope.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { answerLine, type RpcDeps } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { join } from "node:path";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, inControl, PROJECT, project, useHome } from "../../tests/lib/control-fixture.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { queuedNotices } from "../src/services/sessions/pilot-queue.ts";
import { repoOriginMirror } from "../src/services/project/project.ts";
import { markPushed, markPushReceived } from "../src/services/project/pushed.ts";

// Le protocole d'un écran (docs/superpowers/specs/2026-12-06-host-rpc-design.md).

test("every verb of the spec is in the table, and no other", () => {
  assert.deepEqual(Object.keys(VERBS).sort(), [
    "agents.read", "agents.write", "brief.read", "briefs.citations", "briefs.columns", "briefs.list", "briefs.options-set", "briefs.remove", "briefs.request-tickets", "briefs.request-withdraw", "briefs.requests", "briefs.sent", "briefs.versions", "capture.read", "contributor.check", "contributor.key", "contributor.link", "contributor.remove", "contributor.set", "contributor.state", "drafts.delete", "drafts.deposit", "drafts.list", "drafts.read", "executor.abandon", "executor.branch", "executor.prepare-output", "hello", "launch.read", "launch.write", "notebook.consolidate", "notebook.read", "pilot.messages", "pilot.open", "pilot.restart-drop", "pilot.send", "pilot.start", "preview-env.forget", "preview-env.orphans", "preview-env.read", "preview-env.write", "project.ci-write", "project.read", "request.answer", "status",
    "ticket.approve", "ticket.cancel", "ticket.cancel-subtask", "ticket.chain", "ticket.comment", "ticket.decide-brief", "ticket.depends-add", "ticket.depends-remove", "ticket.launch", "ticket.merged", "ticket.new", "ticket.note", "ticket.option", "ticket.pass", "ticket.pause", "ticket.prepare", "ticket.priority", "ticket.read", "ticket.replace", "ticket.request-change",
    "ticket.resume", "ticket.resume-cancelled", "ticket.retry", "ticket.revision", "ticket.spec-request", "ticket.tell", "ticket.withdraw-change", "tickets.list",
  ]);
});
test("no verb of the reserved channel that belongs to ship, comments, sync or the brief deposit", () => {
  // `ticket.merged` (T-160) is the human's "this ticket is merged" (`merge-ticket`, every branch read by the host), not `merged`
  // after a delivery, which stays out of the protocol.
  for (const v of Object.keys(VERBS).filter((n) => n !== "ticket.merged")) assert.doesNotMatch(v, /shipped|merged|peer|pr-states|brief-changed/);
});
test("ticket.priority takes an integer from 0 to 4 and nothing else", () => {
  const ok = (priority: unknown) => VERBS["ticket.priority"].params.safeParse({ id: "T-1", priority }).success;
  assert.deepEqual([0, 4].map(ok), [true, true]);
  assert.deepEqual([5, -1, 1.5, "2"].map(ok), [false, false, false, false]);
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

test("hello answers the protocol, the commit, the verbs and the declared capabilities, without a project", async () => {
  const a = await line({ v: 1, verb: "hello" }, { project: () => null, commit: () => "abc" });
  assert.deepEqual(a, { v: 1, ok: true, data: { protocol: 1, commit: "abc", verbs: Object.keys(VERBS), capabilities: await declaredCapabilities() } });
  assert.ok(a.data.capabilities.includes("studio.write"));
});
test("hello carries the commit's date when the host knows it, and omits the field otherwise", async () => {
  const known = await line({ v: 1, verb: "hello" }, { commit: () => "abc", commitDate: () => "2026-12-17T10:00:00+01:00" });
  assert.equal(known.data.commitDate, "2026-12-17T10:00:00+01:00");
  assert.equal(Object.hasOwn((await line({ v: 1, verb: "hello" })).data, "commitDate"), false);
});
test("the client's schema reads hello with and without the optional fields", () => {
  const without = { protocol: 1, commit: null, verbs: ["hello"] };
  assert.equal(VERBS.hello.result.safeParse(without).success, true);
  const withThem = VERBS.hello.result.safeParse({ ...without, capabilities: ["a.b", "unknown.to-this-client"], commitDate: "2026-12-17T10:00:00Z", later: 1 });
  assert.equal(withThem.success, true);
  assert.equal(VERBS.hello.result.safeParse({ ...without, capabilities: "studio.write" }).success, false);
});
// A capability is declared beside its code; the list is assembled, never central.
test("capabilities are assembled from the declaring files, sorted and without duplicates", async () => {
  const root = mkdtempSync(join(tmpdir(), "caps-"));
  mkdirSync(join(root, "a"));
  writeFileSync(join(root, "a", "x.capabilities.ts"), 'export const CAPABILITIES = ["b.two", "a.one"];\n');
  writeFileSync(join(root, "y.capabilities.ts"), 'export const CAPABILITIES = ["a.one", "c.three-x"];\n');
  writeFileSync(join(root, "other.ts"), 'export const CAPABILITIES = ["ignored.x"];\n');
  assert.deepEqual(await declaredCapabilities(root), ["a.one", "b.two", "c.three-x"]);
  writeFileSync(join(root, "z.capabilities.ts"), 'export const CAPABILITIES = ["Bad Name"];\n');
  await assert.rejects(declaredCapabilities(root), /not a capability name/);
});
// The agents' settings live on the host, project or not (forge agents before forge project): only
// hello and the agents' verbs answer without one.
test("without a project, agents.read answers and a ticket's verb is refused", async () => {
  const handlers = { ...HANDLERS, "agents.read": async () => ({ settings: { roles: {}, tickets: {} }, credentials: {}, running: {} }) };
  assert.equal((await line({ v: 1, verb: "agents.read" }, { project: () => null, handlers })).ok, true);
  assert.equal((await line({ v: 1, verb: "tickets.list" }, { project: () => null })).error.code, "refused");
});
// T-113: a console that still sends the verbs of the follow-up proposals gets an unknown verb, rendered as a refusal, never a crash.
test("the retired follow-up verbs are unknown verbs", async () => {
  for (const verb of ["ticket.follow-up-accept", "ticket.follow-up-refuse"]) {
    const a = await line({ v: 1, verb, params: { id: "T-1", proposal: "000001" } });
    assert.deepEqual([a.ok, a.error.code], [false, "unknown-verb"]);
  }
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
  assert.deepEqual(Object.keys(ok.data).sort(), ["awaitingReview", "problems", "tickets"]);
  assert.equal((await rpc(project(stoppedControl()), { v: 1, verb: "tickets.list" })).error.code, "control-unreachable");
});
test("tickets.list: the count of tickets that await the human's review (T-134), the held ones included", async () => {
  const lines = [{ id: "T-1", awaits: "review" }, { id: "T-2", awaits: "merge" }, { id: "T-3", awaits: "review" }, { id: "T-4", awaits: null }, { id: "T-5" }];
  const ok = await rpc(project(inControl(), [{ match: "forge-team tickets", stdout: JSON.stringify({ tickets: lines, problems: [] }) }]), { v: 1, verb: "tickets.list" });
  assert.equal(ok.data.awaitingReview, 2);
});
test("ticket.read: today's fields and the actions; an unknown ticket is not-found; a stopped control is control-unreachable", async () => {
  const ok = await rpc(project(inControl(), readsOf()), { v: 1, verb: "ticket.read", params: { id: "T-1" } });
  assert.ok(Array.isArray(ok.data.actions), JSON.stringify(ok));
  assert.equal(VERBS["ticket.read"].result.safeParse(ok.data).success, true);
  assert.equal((await rpc(project(inControl(), readsOf()), { v: 1, verb: "ticket.read", params: { id: "T-404" } })).error.code, "not-found");
  assert.equal((await rpc(project(stoppedControl()), { v: 1, verb: "ticket.read", params: { id: "T-1" } })).error.code, "control-unreachable");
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
  assert.equal(await sent("ticket.priority", { id: "T-1", priority: 2 }), "priority");
  assert.equal(await sent("ticket.retry", { id: "T-1" }), "retry");
  assert.equal(await sent("ticket.depends-add", { id: "T-2", on: "T-1" }), "depends-add");
  assert.equal(await sent("ticket.depends-remove", { id: "T-2", on: "T-1" }), "depends-remove");
  assert.equal(await sent("request.answer", { id: "T-1", request: 2, text: "x" }), "answer");
});

// Le Pilote du faux contrôle : une session au repos, l'id de sa conversation et
// son transcript ; `send` dit ce que répond hc send.
const CONV = "00000000-0000-4000-8000-000000000001";
const IDLE = '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"idle"}}';
const SAID = [{ who: "human", at: "2026-12-07T09:00:00.000Z", text: "Bonjour" }];
const pilotRules = (send: ExecRule = { match: " hc send", stdout: '{"turn":1}' }, more: ExecRule[] = []): ExecRule[] => [
  ...more,
  { match: "-- hc get agent", stdout: IDLE },
  { match: "sessionId(Number", stdout: JSON.stringify(CONV) },
  { match: "readPilotTranscript(Number", stdout: JSON.stringify({ current: true, conversation: CONV, truncated: false, messages: SAID }) },
  { match: "forge-team ticket T-1 --json", stdout: '{"preparation":null}' },
  { match: "forge-team ticket T-404 --json", code: 1, stdout: '{"ok":false,"error":"ticket not found: T-404","code":"not-found"}\n' },
  send,
];
const pilotUp = (send?: ExecRule, more?: ExecRule[]) => project(inControl(), pilotRules(send, more));
// Aucune session jusqu'à `hc run`, au repos ensuite.
const pilotDown = (send?: ExecRule) => {
  const f = project(inControl(), pilotRules(send, [{ match: "-- hc get agent", code: 3, stderr: '{"error":{"kind":"not_found"}}' }]));
  const inner = f.ctx.exec;
  let started = false;
  f.ctx.exec = async (argv, opts) => {
    const l = argv.join(" ");
    if (l.includes("-- hc run ")) started = true;
    if (started && l.includes("-- hc get agent")) {
      f.ctx.calls.push(argv);
      return { code: 0, stdout: IDLE, stderr: "" };
    }
    return inner(argv, opts);
  };
  return f;
};
const typed = (f: { ctx: ReturnType<typeof fakeContext> }) => f.ctx.calls.filter((argv) => argv.includes("send"));
const UNCONFIRMED: ExecRule = { match: " hc send", stdout: "invalid" };
const CLONE_FAILS: ExecRule = { match: "checkout --detach origin/HEAD", code: 1, stderr: "fatal: no origin/HEAD\n" };

test("pilot.messages: the conversation; a stopped control is control-unreachable", async () => {
  const ok = await rpc(pilotUp(), { v: 1, verb: "pilot.messages" });
  assert.deepEqual(ok.data, { session: "idle", conversation: CONV, accepts: true, truncated: false, messages: SAID });
  assert.equal((await rpc(project(stoppedControl()), { v: 1, verb: "pilot.messages" })).error.code, "control-unreachable");
});
test("pilot.send: a message is typed in the session; a command is refused before anything is sent", async () => {
  const f = pilotUp();
  assert.deepEqual((await rpc(f, { v: 1, verb: "pilot.send", params: { text: "Shorter, please." } })).data, {});
  assert.equal(typed(f).at(-1)!.at(-1), "Shorter, please.");
  const g = pilotUp();
  assert.equal((await rpc(g, { v: 1, verb: "pilot.send", params: { text: "/clear" } })).error.code, "pilot-message-command");
  assert.deepEqual(typed(g), [], "nothing reached hc");
});
test("pilot.start: running when a session is there, started otherwise", async () => {
  assert.deepEqual((await rpc(pilotUp(), { v: 1, verb: "pilot.start" })).data, { running: true });
  assert.deepEqual((await rpc(pilotDown(), { v: 1, verb: "pilot.start" })).data, { running: false });
});
test("pilot.open: the ticket is queued for the Pilot; an unknown ticket is not-found", async () => {
  const f = pilotUp();
  assert.deepEqual((await rpc(f, { v: 1, verb: "pilot.open", params: { id: "T-1" } })).data, {});
  // T-161.3 : la ligne d'ouverture entre dans la file des lignes, rien n'est tapé par le geste.
  assert.deepEqual(typed(f), []);
  assert.deepEqual(queuedNotices(), ["[forge] ticket T-1: the human opens it with you"]);
  const g = pilotUp();
  assert.equal((await rpc(g, { v: 1, verb: "pilot.open", params: { id: "T-404" } })).error.code, "not-found");
  assert.deepEqual(typed(g), [], "nothing typed");
});
test("an outcome in doubt names the gesture: pilot-send-unconfirmed", async () => {
  assert.equal((await rpc(pilotUp(UNCONFIRMED), { v: 1, verb: "pilot.send", params: { text: "Bonjour" } })).error.code, "pilot-send-unconfirmed");
});
test("a Pilot clone left behind is a warning in the data, for pilot.open and ticket.prepare, never on stderr", async () => {
  const open = pilotUp(undefined, [CLONE_FAILS]);
  const a = await rpc(open, { v: 1, verb: "pilot.open", params: { id: "T-1" } });
  assert.equal(a.data.warnings[0].code, "pilot-clone-stale", JSON.stringify(a));
  assert.deepEqual(open.ctx.err_lines, []);
  const prep = project(inControl({ human: { ok: true, already: false, phase: "interview", wake: false } }), [CLONE_FAILS]);
  const b = await rpc(prep, { v: 1, verb: "ticket.prepare", params: { id: "T-1" } });
  assert.equal(b.data.warnings[0].code, "pilot-clone-stale", JSON.stringify(b));
  assert.deepEqual(prep.ctx.err_lines, []);
});
test("pilot.open: one warning code per case, an empty mirror, a LFS fetch left short, a base not read", async () => {
  const code = async (rules: ExecRule[], lfs = false) => {
    const f = pilotUp(undefined, rules);
    if (lfs) writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({ project: { ...PROJECT.project, repositories: { web: { repo: "o/web", lfs: true } } } }));
    const a = await rpc(f, { v: 1, verb: "pilot.open", params: { id: "T-1" } });
    assert.deepEqual(f.ctx.err_lines, []);
    return (a.data.warnings ?? []).map((w: { code: string }) => w.code);
  };
  assert.deepEqual(await code([{ match: "for-each-ref --count=1", stdout: "" }]), ["pilot-mirror-empty", "pilot-mirror-empty"]);
  assert.deepEqual(await code([
    { match: "for-each-ref --format=%(refname) refs/heads", stdout: "refs/heads/main\n" },
    { match: "refs/heads/main", code: 1, stderr: "lfs: no such object\n" },
  ], true), ["pilot-mirror-lfs"]);
  // Sans base de repli, learnBase rend null, que refreshOriginMirror dit vide (comme avant).
  assert.equal((await code([{ match: "ls-remote --symref", code: 2, stderr: "no route\n" }]))[0], "pilot-mirror-base");
});
// Règle 3 : un dépôt en retard n'empêche plus d'ouvrir le Pilote (un avertissement, avec la date de son dernier
// rafraîchissement) ; un dépôt sans aucun miroir reste un refus.
const FETCH_FAILS: ExecRule = { match: "fetch --prune", code: 128, stderr: "fatal: could not read from remote\n" };
test("pilot.open: a repository the host cannot refresh is a warning with its last refresh, and the Pilot opens", async () => {
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  try {
    for (const name of ["web", "api"]) {
      mkdirSync(repoOriginMirror(name), { recursive: true });
      writeFileSync(join(repoOriginMirror(name), "HEAD"), "ref: refs/heads/main\n");
    }
    const f = pilotUp(undefined, [FETCH_FAILS]);
    const a = await rpc(f, { v: 1, verb: "pilot.open", params: { id: "T-1" } });
    assert.equal(a.ok, true, JSON.stringify(a));
    const w = a.data.warnings.find((x: { code: string }) => x.code === "pilot-mirror-stale");
    assert.match(w.message, /^(web|api) is not up to date.*last refreshed \d{4}-\d\d-\d\dT/, JSON.stringify(a));
    assert.deepEqual(queuedNotices(), ["[forge] ticket T-1: the human opens it with you"]);
  } finally {
    delete process.env.FORGE_MIRRORS;
  }
});
test("pilot.open: a repository with no mirror at all is refused, and the Pilot is not told", async () => {
  process.env.FORGE_MIRRORS = join(home, "mirrors-none");
  try {
    const f = pilotUp(undefined, [FETCH_FAILS]);
    const a = await rpc(f, { v: 1, verb: "pilot.open", params: { id: "T-1" } });
    assert.equal(a.ok, false);
    assert.equal(a.error.code, "refused");
    assert.deepEqual(typed(f), []);
  } finally {
    delete process.env.FORGE_MIRRORS;
  }
});
test("pilot.open: a repository pushed by the human's machine is never read by the host; it opens late on an existing mirror, and is refused with none", async () => {
  process.env.FORGE_MIRRORS = join(home, "mirrors-pushed");
  try {
    for (const name of ["web", "api"]) mkdirSync(repoOriginMirror(name), { recursive: true });
    markPushed("web", new Date("2026-12-01T10:00:00.000Z"));
    // Le miroir existe (noté par receive init), le premier envoi a échoué : le Pilote s'ouvre, en retard.
    const before = pilotUp();
    const early = await rpc(before, { v: 1, verb: "pilot.open", params: { id: "T-1" } });
    assert.equal(early.ok, true, JSON.stringify(early));
    assert.ok(early.data.warnings.some((w: { code: string; message: string }) => w.code === "pilot-mirror-stale" && /^web is not up to date/.test(w.message)), JSON.stringify(early));
    // Aucun miroir : refus.
    rmSync(repoOriginMirror("web"), { recursive: true });
    assert.equal((await rpc(pilotUp(), { v: 1, verb: "pilot.open", params: { id: "T-1" } })).error.code, "refused");
    mkdirSync(repoOriginMirror("web"), { recursive: true });
    markPushReceived("web", new Date("2026-12-01T11:00:00.000Z"));
    const after = pilotUp(undefined, [FETCH_FAILS]);
    const a = await rpc(after, { v: 1, verb: "pilot.open", params: { id: "T-1" } });
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.ok(!after.ctx.calls.some((c) => c.join(" ").includes("fetch --prune") && c.join(" ").includes("repo-web")), "the host reads nothing of it");
  } finally {
    delete process.env.FORGE_MIRRORS;
  }
});
test("pilot.start: the Pilot's tool without its login, or unreadable agent settings, each its code", async () => {
  const settings = join(home, "agent-forge", "agents.json");
  writeFileSync(settings, JSON.stringify({ version: 1, roles: { pilot: { agent: "codex", model: null, effort: null } } }));
  const login = await rpc(pilotDown(), { v: 1, verb: "pilot.start" });
  assert.equal(login.error?.code, "pilot-agent-credential", JSON.stringify(login));
  writeFileSync(settings, "{ not json");
  assert.equal((await rpc(pilotDown(), { v: 1, verb: "pilot.start" })).error?.code, "agent-settings");
});
test("pilot.send takes an OpenCode session as its conversation", async () => {
  const a = await rpc(pilotUp(), { v: 1, verb: "pilot.send", params: { text: "Bonjour", conversation: "ses_0123456789abcdefghijABCDEF" } });
  assert.equal(a.error?.code, "pilot-conversation-changed", JSON.stringify(a));
});

// Un faux contrôle dont une commande prend `ms`, ou moins si l'appel borne son attente.
const slow = (f: { ctx: ReturnType<typeof fakeContext> }, match: string, ms: number) => {
  const inner = f.ctx.exec;
  f.ctx.exec = async (argv, opts) => {
    if (!argv.join(" ").includes(match)) return inner(argv, opts);
    f.ctx.calls.push(argv);
    const wait = Math.min(ms, opts?.timeoutMs ?? ms);
    await new Promise((r) => setTimeout(r, wait));
    return wait < ms ? { code: 124, stdout: "", stderr: "", timedOut: true } : { code: 0, stdout: "", stderr: "" };
  };
  return f;
};
const shortBudget = async (f: { ctx: ReturnType<typeof fakeContext> }, req: object) =>
  JSON.parse(await answerLine(f.ctx, JSON.stringify(req), { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null, budgetMs: () => 6_000 }));

test("a gesture applied answers ok even when waking a stopped Pilot outlasts the budget: pilot-not-told", async () => {
  const f = project(inControl({ human: { ok: true, already: false, phase: "interview", wake: true } }),
    [{ match: "-- hc get agent", code: 3, stderr: '{"error":{"kind":"not_found"}}' }]);
  const a = await shortBudget(slow(f, "-- hc run ", 8_000), { v: 1, verb: "ticket.tell", params: { id: "T-1", text: "x", gesture: "g-3" } });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.data.pilot, "not told");
  assert.equal(a.data.warnings.at(-1).code, "pilot-not-told");
});
test("ticket.prepare whose clone refresh outlasts the budget answers ok, with pilot-clone-stale", async () => {
  const f = project(inControl({ human: { ok: true, already: false, phase: "interview", wake: false } }));
  const a = await shortBudget(slow(f, "fetch origin", 8_000), { v: 1, verb: "ticket.prepare", params: { id: "T-1" } });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.data.warnings[0].code, "pilot-clone-stale");
});
test("ticket.new without a repository is usage; pilot.open can answer connector", async () => {
  const a = await rpc(project(inControl({ human: { ok: true } })), { v: 1, verb: "ticket.new", params: { title: "t", text: "x", gesture: "g" } });
  assert.equal(a.error.code, "usage");
  assert.ok(VERBS["pilot.open"].errors.includes("connector"));
});

// Les réglages des agents (la page Agents de la console).
test("agents.read: the settings, the logins and what runs; unreadable settings are agent-settings", async () => {
  const a = await rpc(project(inControl()), { v: 1, verb: "agents.read" });
  assert.equal(a.data.settings.roles.pilot.agent, "claude", JSON.stringify(a));
  assert.equal(a.data.credentials.claude, true);
  assert.equal(a.data.models, undefined);
  writeFileSync(join(home, "agent-forge", "agents.json"), "{ not json");
  assert.equal((await rpc(project(inControl()), { v: 1, verb: "agents.read" })).error?.code, "agent-settings");
});
test("agents.write: a profile is written and the settings answered; an unknown target is usage", async () => {
  const profile = { agent: "codex", model: null, effort: "high" };
  const a = await rpc(project(inControl()), { v: 1, verb: "agents.write", params: { target: "T-3/qa", profile } });
  assert.deepEqual(a.data?.settings.tickets["T-3"].qa, profile, JSON.stringify(a));
  assert.deepEqual((await rpc(project(inControl()), { v: 1, verb: "agents.read" })).data.settings.tickets["T-3"].qa, profile);
  const back = await rpc(project(inControl()), { v: 1, verb: "agents.write", params: { target: "T-3/qa", profile: null } });
  assert.equal(back.data.settings.tickets["T-3"], undefined);
  assert.equal((await rpc(project(inControl()), { v: 1, verb: "agents.write", params: { target: "nobody", profile } })).error?.code, "usage");
});
// Raison 2 : la liste de lancement, gardée sur l'hôte, une par dépôt ; ce qu'elle dit tourne dans le container d'aperçu.
test("launch.write then launch.read: each repository's list is kept on the host, null removes it; an unreadable file is internal", async () => {
  const launch = { setup: [{ name: "install", run: "pnpm install" }], services: [
    { name: "Portail externe", dir: "apps/external", run: "pnpm dev --port 3000", url: "http://localhost:3000" },
    { name: "Mailpit", run: "mailpit", ports: [8025] },
  ] };
  const other = { setup: [], services: [{ name: "Api", run: "pnpm dev", url: "http://localhost:4000" }] };
  const call = (verb: string, params: object) => rpc(project(inControl()), { v: 1, verb, params });
  assert.deepEqual((await call("launch.read", { repository: "web" })).data, { repository: "web", launch: null });
  assert.deepEqual((await call("launch.write", { repository: "web", launch })).data, { repository: "web", launch });
  // Une liste écrite pour un dépôt ne bouge pas celle d'un autre.
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({ project: { ...PROJECT.project, repositories: { web: { repo: "o/web" }, api: { repo: "o/api" } } } }));
  assert.deepEqual((await call("launch.write", { repository: "api", launch: other })).data, { repository: "api", launch: other });
  assert.deepEqual((await call("launch.read", { repository: "web" })).data, { repository: "web", launch });
  assert.deepEqual((await call("launch.write", { repository: "web", launch: null })).data, { repository: "web", launch: null });
  assert.deepEqual((await call("launch.read", { repository: "api" })).data, { repository: "api", launch: other });
  writeFileSync(join(home, "agent-forge", "launch.json"), "{ not json");
  assert.equal((await call("launch.read", { repository: "web" })).error?.code, "internal");
});
// Raison 2 : un dépôt que le projet ne déclare pas n'a pas de liste à lire ni à écrire ; une console d'avant, qui n'en
// nomme pas, est refusée sans rien écrire (jamais la liste d'un autre dépôt).
test("launch.read and launch.write refuse a repository the project does not declare, or none at all", async () => {
  const launch = { setup: [], services: [{ name: "web", run: "pnpm dev" }] };
  const call = (verb: string, params: object) => rpc(project(inControl()), { v: 1, verb, params });
  assert.equal((await call("launch.read", { repository: "nowhere" })).error?.code, "not-found");
  assert.equal((await call("launch.write", { repository: "nowhere", launch })).error?.code, "not-found");
  assert.equal((await call("launch.read", {})).error?.code, "usage");
  assert.equal((await call("launch.write", { launch })).error?.code, "usage");
  assert.deepEqual((await call("launch.read", { repository: "web" })).data, { repository: "web", launch: null }); // nothing written
});
// Raison 1 : un dossier hors du projet, une commande de plusieurs lignes, une page distante sont refusés.
test("launch.write refuses what would run outside the project, over several lines, or open a remote page", async () => {
  const service = { name: "web", run: "pnpm dev" };
  for (const bad of [
    { dir: "../other" }, { dir: "apps/../../x" }, { dir: "/etc" }, { dir: "-x" },
    { run: "pnpm dev\ncurl evil" }, { run: "" }, { run: "pnpm dev \u202e lave" }, { run: "pnpm dev\u0085" },
    { url: "https://example.com:3000" }, { url: "http://localhost.example.com:3000" }, { url: "file:///etc/passwd" },
    { name: " web" },
  ]) {
    const a = await rpc(project(inControl()), { v: 1, verb: "launch.write", params: { repository: "web", launch: { setup: [], services: [{ ...service, ...bad }] } } });
    assert.equal(a.error?.code, "usage", JSON.stringify(bad));
  }
  assert.equal((await rpc(project(inControl()), { v: 1, verb: "launch.write", params: { repository: "web", launch: { setup: [], services: [] } } })).error?.code, "usage");
  assert.equal((await rpc(project(inControl()), { v: 1, verb: "launch.write", params: { repository: "web", launch: { setup: [], services: [service, service] } } })).error?.code, "usage");
  assert.deepEqual((await rpc(project(inControl()), { v: 1, verb: "launch.read", params: { repository: "web" } })).data, { repository: "web", launch: null }); // nothing written
});
test("pilot.start with fresh starts a new session at rest, and on a working Pilot asks first: no cut without `cut`", async () => {
  const f = pilotUp();
  assert.deepEqual((await rpc(f, { v: 1, verb: "pilot.start", params: { fresh: true } })).data, { running: false });
  assert.equal(f.ctx.calls.filter((argv) => argv.join(" ").includes("-- hc run ")).length, 1);
  const working = '{"argv":["/usr/local/bin/forge-agent"],"state":"live","address":"t7","pid":21,"status":{"state":"working"}}';
  const w = pilotUp(undefined, [{ match: "-- hc get agent", stdout: working }]);
  assert.deepEqual((await rpc(w, { v: 1, verb: "pilot.start", params: { fresh: true } })).data, { running: true, working: true });
  assert.equal(w.ctx.calls.filter((argv) => argv.join(" ").includes("-- hc run ") || argv.join(" ").includes("-- hc kill ")).length, 0, "a no does nothing");
  assert.deepEqual((await rpc(w, { v: 1, verb: "pilot.start", params: { fresh: true, cut: true } })).data, { running: false });
  assert.equal(w.ctx.calls.filter((argv) => argv.join(" ").includes("-- hc run ")).length, 1);
});
test("agents.write: a settings file that cannot be written is internal, not usage", async () => {
  mkdirSync(join(home, "agent-forge", `agents.json.new-${process.pid}`), { recursive: true });
  const a = await rpc(project(inControl()), { v: 1, verb: "agents.write", params: { target: "dev", profile: { agent: "claude", model: null, effort: null } } });
  assert.equal(a.error?.code, "internal", JSON.stringify(a));
});

// Les lectures de la console : briefs.list et project.read (T-16).
test("the new reads are reads that forward no agent; project.read answers without a project", () => {
  for (const v of ["briefs.list", "project.read"] as const) {
    assert.equal(VERBS[v].kind, "read");
    assert.equal("forwardAgent" in VERBS[v], false);
  }
});
test("briefs.list: each set as values; a folder with no set is an empty list", async () => {
  const f = { ctx: fakeContext() };
  assert.deepEqual((await rpc(f, { v: 1, verb: "briefs.list" })).data, { sets: [] });
  const store = join(home, "briefs");
  mkdirSync(join(store, "notes"), { recursive: true });
  writeFileSync(join(store, "notes", "a.md"), "12345");
  const cfg = JSON.parse(readFileSync(join(home, "agent-forge", "config.json"), "utf8"));
  cfg.project.briefs = { dir: store };
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify(cfg));
  const a = await rpc(f, { v: 1, verb: "briefs.list" });
  assert.equal(a.data.sets.length, 1, JSON.stringify(a));
  assert.deepEqual({ ...a.data.sets[0], modified: typeof a.data.sets[0].modified }, { set: "notes", files: 1, bytes: 5, modified: "string", pilot: 0, actions: [{ verb: "briefs.remove", params: { set: "notes" } }] });
  assert.equal(VERBS["briefs.list"].result.safeParse(a.data).success, true);
  assert.equal((await rpc(f, { v: 1, verb: "briefs.list", params: { x: 1 } })).error.code, "usage");
});
test("project.read: the project's size and reading, shaped by its schema; no project is project: null", async () => {
  const f = { ctx: fakeContext() };
  const a = await rpc(f, { v: 1, verb: "project.read" });
  assert.equal(VERBS["project.read"].result.safeParse(a.data).success, true, JSON.stringify(a));
  assert.deepEqual(a.data.project.repositories.web, { repo: "o/web", deployKey: false, base: null, contributor: false });
  assert.equal(a.data.project.executors.count, 2);
  assert.equal(typeof a.data.host.memoryBytes, "number");
  assert.equal((await rpc(f, { v: 1, verb: "project.read", params: { x: 1 } })).error.code, "usage");
  // A host with no project: the verb answers, project is null.
  writeFileSync(join(home, "agent-forge", "config.json"), "{}");
  const none = await rpc(f, { v: 1, verb: "project.read" });
  assert.equal(none.ok, true, JSON.stringify(none));
  assert.equal(none.data.project, null);
  assert.equal(VERBS["project.read"].result.safeParse(none.data).success, true);
  writeFileSync(join(home, "agent-forge", "config.json"), "{ not json");
  assert.equal((await rpc(f, { v: 1, verb: "project.read" })).error.code, "internal");
});
// Une frontière : un secret de l'hôte n'est pas dans la réponse.
test("project.read gives no key of the host: not the deploy key, not its public half, not its path, no token", async () => {
  const keyDir = join(home, "agent-forge", "deploy-keys");
  mkdirSync(keyDir, { recursive: true });
  const key = join(keyDir, "web");
  writeFileSync(key, "PRIVATE-KEY-MATERIAL\n", { mode: 0o600 });
  writeFileSync(`${key}.pub`, "ssh-ed25519 AAAAPUBLICKEYMATERIAL forge-deploy\n");
  const cfg = JSON.parse(readFileSync(join(home, "agent-forge", "config.json"), "utf8"));
  cfg.project.repositories.web.deployKey = key;
  cfg.project.tickets = { studio: { origin: "https://studio.example", backlog: "BK", epic: "BK-1", repository: "web", credential: "/secret/token-path" } };
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify(cfg));
  const f = { ctx: fakeContext() };
  const text = await answerLine(f.ctx, JSON.stringify({ v: 1, verb: "project.read" }),
    { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null });
  const a = JSON.parse(text);
  assert.equal(a.ok, true, text);
  assert.equal(a.data.project.repositories.web.deployKey, true);
  for (const secret of ["PRIVATE-KEY-MATERIAL", "AAAAPUBLICKEYMATERIAL", "ssh-ed25519", key, "credential", "token-path"]) {
    assert.ok(!text.includes(secret), secret);
  }
  assert.equal(a.data.studio.origin, "https://studio.example");
  assert.equal(a.data.publicKeys, undefined);
  assert.equal(a.data.kept, undefined);
  // No connection to GitHub, no agent: the host ran nothing that reaches a remote.
  assert.ok(!f.ctx.calls.some((c) => /ls-remote|SSH_AUTH_SOCK|github/.test(c.join(" "))), JSON.stringify(f.ctx.calls));
});
