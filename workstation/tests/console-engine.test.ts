// The console's engine on the protocol (docs/superpowers/plans/2026-12-07-host-rpc-part-2-engine.md):
// its mapping from the protocol's answers to the screen's model, and what it says when a host
// refuses, does not answer, or answers in doubt. The fake host is a fake `ssh` that records each
// request (tests/console-fixture.ts): no test asserts an argv.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { runtime, subtask, whole } from "./console-fixture.ts";
import { sections } from "../console/engine/from-runtime.ts";
import { missingDependencies } from "../console/engine/deps.ts";

// Each test of this file has its own fake host in its own folder (tests/console-fixture.ts) and calls the engine in the test's own
// process (`r.action`, tests/console-engine-host.ts): `command()`, as the daemon calls it, on an engine that remembers nothing at
// each gesture. The tests of the file run one after the other: the engine reads its environment (the folder of the test) at each call.
// What needs a process stays in its own file: the entry, the spacing of production (tests/console-engine-host.test.ts), `engine.sh serve`.
describe("console engine on the protocol", () => {
const line = (id: string, status: string) => ({ id, title: "Ticket " + id, status, priority: 0, waiting: 0, held: false, lastQa: null, prs: [], problems: [],
  subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } });
const refusal = (code: string, message = "m") => ({ v: 1, ok: false, error: { code, message } });
const told = (more: object = {}) => ({ ticket: "T-3", already: false, phase: "interview", pilot: "told", ...more });
const notTold = { ...told({ pilot: "not told" }), warnings: [{ code: "pilot-not-told", message: "T-3: the gesture is applied, but the Pilot was not told" }] };

// ---------------------------------------------------------------- the transport

test("a read the host does not answer says so; a write it does not answer is outcome_unknown", async (t) => {
  const r = runtime(t);
  writeFileSync(r.path("offline"), "");
  assert.match((await r.action("issues.list", {})).error.message, /ne répond pas/);
  const write = await r.action("tickets.retry", { issueKey: "T-3" });
  assert.equal(write.error.code, "outcome_unknown");
});

test("a host without forge rpc, or that answers another shape, says to update it", async (t) => {
  const r = runtime(t);
  writeFileSync(r.path("outdated"), "");
  const said = (await r.action("issues.list", {})).error;
  assert.match(said.message, /forge update --host/);
  assert.equal(said.code, "host_outdated"); // the screen says so in the projects list too, never "injoignable"
  const s = runtime(t);
  s.put("tickets.list", { tickets: "none" });
  const shape = (await s.action("issues.list", {})).error;
  assert.match(shape.message, /mis à jour/);
  assert.equal(shape.code, "host_outdated");
});

test("a refusal where nothing was written says refused; an unknown ticket too, and never shows data", async (t) => {
  const r = runtime(t);
  const unknown = await r.action("issues.show", { key: "T-9" });
  assert.equal(unknown.error.code, "ticket_not_found");
  assert.match(unknown.error.message, /ne connaît pas ce ticket/);
  assert.equal(unknown.data, undefined);
  r.put("ticket.retry", refusal("phase"));
  assert.match((await r.action("tickets.retry", { issueKey: "T-3" })).error.message, /refusé/);
  assert.match((await r.action("missions.show", { issueKey: "../x" })).error.message, /Ticket inconnu/);
});

test("each unknown outcome of the protocol is outcome_unknown for a gesture", async (t) => {
  for (const code of ["timeout", "connector", "internal"]) {
    const r = runtime(t);
    r.put("ticket.cancel", refusal(code));
    assert.equal((await r.action("tickets.cancel", { issueKey: "T-3" })).error.code, "outcome_unknown", code);
  }
});

test("a Pilot refusal keeps its sentence and its screen code; the Pilot's login and the agents' settings say what to repair", async (t) => {
  const r = runtime(t);
  r.put("pilot.open", refusal("pilot-busy"));
  const busy = await r.action("missions.create", { issueKey: "T-3", fresh: true });
  assert.equal(busy.error.code, "pilot_busy");
  assert.match(busy.error.message, /occupé/);
  r.put("pilot.open", refusal("pilot-agent-credential", "Run 'forge add codex' from your machine to store your Codex login."));
  assert.match((await r.action("missions.create", { issueKey: "T-3" })).error.message, /forge add codex/);
  r.put("agents.read", refusal("agent-settings", "agents.json: invalid JSON"));
  assert.match((await r.action("agents.read", {})).error.message, /réglages des agents.*agents\.json/);
});

// shared declares zod; Node finds it under shared/node_modules (a checkout, pnpm's isolated layout) or
// under the root's node_modules (a release, node-linker=hoisted). A stand-in package in each place, one
// folder per case (Node keeps the resolutions it made).
test("the engine finds zod in a checkout or a release; without it, it says to run pnpm install", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-checkout-"));
  const checkout = (name: string, zod: "shared" | "root" | null): string => {
    const root = join(dir, name);
    mkdirSync(join(root, "shared"), { recursive: true });
    mkdirSync(join(root, "workstation"), { recursive: true });
    writeFileSync(join(root, "shared", "package.json"), '{"dependencies": {"zod": "4.6.7"}}');
    writeFileSync(join(root, "workstation", "package.json"), '{"dependencies": {"fuse.js": "7.5.0"}}');
    const install = (project: string, name: string): void => {
      const at = join(zod === "shared" ? join(root, project) : root, "node_modules", name);
      mkdirSync(at, { recursive: true });
      writeFileSync(join(at, "package.json"), `{"name": "${name}", "main": "index.js"}`);
      writeFileSync(join(at, "index.js"), "module.exports = {};");
    };
    if (zod !== null) { install("shared", "zod"); if (!onlyZod) install("workstation", "fuse.js"); }
    return root;
  };
  let onlyZod = false;
  try {
    assert.equal(missingDependencies(checkout("checkout", "shared")), null);
    assert.equal(missingDependencies(checkout("release", "root")), null);
    onlyZod = true; // fuse.js is declared by workstation/ and missing: the engine imports it, the check says so
    const noFuse = checkout("no-fuse", "shared");
    assert.match(missingDependencies(noFuse) ?? "", /pnpm install/);
    onlyZod = false;
    const bare = checkout("bare", null);
    assert.match(missingDependencies(bare) ?? "", new RegExp(`pnpm install dans ${bare}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- the reads

test("the issues are the runtime's tickets, each at the stage its status gives", async (t) => {
  const r = runtime(t);
  r.put("tickets", { problems: [], tickets: [line("T-1", "todo"), line("T-2", "spec"), line("T-3", "dev"), line("T-4", "qa"), line("T-5", "pr-review")] });
  const { data } = await r.action("issues.list", {});
  assert.deepEqual(data.map((i: any) => [i.key, i.status, i.missionStage]),
    [["T-1", "À faire", undefined], ["T-2", "Préparation", "prepare"], ["T-3", "Développement", "develop"], ["T-4", "Test", "test"], ["T-5", "PR à fusionner", "validate"]]);
  assert.deepEqual((await r.action("missions.list", {})).data.map((m: any) => m.issueKey), ["T-2", "T-3", "T-4", "T-5"]);
  assert.deepEqual(r.calls().find((c) => c.verb === "tickets.list"), { host: "forge-dev", verb: "tickets.list", params: {}, forward: false });
});

// forge sync saw a stacked pull request merged into the branch below it: the ticket stays in pr-review, says why,
// and its mission lists each pull request as forge sync read it.
test("a pull request merged into another branch than the base shows as a problem of its ticket in pr-review only", async (t) => {
  const r = runtime(t);
  r.put("tickets", { problems: [], tickets: [line("T-3", "dev"), line("T-5", "pr-review")] });
  const note = (subtask: string) => ({ subtask, branch: `agent/${subtask}`, state: "elsewhere", url: "https://github.com/o/web/pull/2",
    mergedInto: ["agent/T-5.1"], base: "main" });
  mkdirSync(r.path("config/agent-forge/sync"), { recursive: true });
  writeFileSync(r.path("config/agent-forge/sync/forge-dev.json"),
    JSON.stringify({ version: 1, at: new Date().toISOString(), tickets: { "T-3": [note("T-3.2")], "T-5": [note("T-5.2")] } }));
  const { data } = await r.action("issues.list", {});
  assert.deepEqual(data.find((i: any) => i.key === "T-3").problems, []);
  const [problem] = data.find((i: any) => i.key === "T-5").problems;
  assert.match(problem.text, /^T-5\.2 : .*fusionnée dans agent\/T-5\.1, pas dans main.*agent\/T-5\.2 vers main/);
  const pending = whole("pr-review");
  r.put("ticket-T-5", { ...pending, ticket: { ...pending.ticket, id: "T-5" } });
  const shown = await r.action("missions.show", { issueKey: "T-5" });
  assert.equal(shown.error, undefined, JSON.stringify(shown.error));
  const mission = shown.data;
  assert.deepEqual(mission.pullRequests, [{ subtask: "T-5.2", state: "elsewhere", url: "https://github.com/o/web/pull/2", mergedInto: ["agent/T-5.1"], base: "main" }]);
  // A note no watch has rewritten for ten minutes is no longer shown.
  writeFileSync(r.path("config/agent-forge/sync/forge-dev.json"),
    JSON.stringify({ version: 1, at: new Date(Date.now() - 11 * 60_000).toISOString(), tickets: { "T-5": [note("T-5.2")] } }));
  assert.deepEqual((await r.action("issues.list", {})).data.find((i: any) => i.key === "T-5").problems, []);
});

test("the spec, then the split, show as Pilot writes them", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("spec", { mission: { spec: "# Recherche\n\nIntention.\n\n## Choix\n\nSans accents.\n\nInsensible à la casse.", answers: "…", split: null } }));
  let { data } = await r.action("missions.show");
  assert.equal(data.spec.validated, undefined);
  assert.deepEqual(data.spec.sections.map((s: any) => [s.title, s.passages.map((p: any) => p.text)]),
    [["Recherche", ["Intention."]], ["Choix", ["Sans accents.", "Insensible à la casse."]]]);
  assert.equal(data.plan, undefined);
  r.put("ticket-T-3", whole("spec", { mission: { spec: "Texte", answers: null, split: "…" }, subtasks: [subtask("T-3.1", "ready"), subtask("T-3.2", "ready"), subtask("T-3.3", "cancelled")] }));
  ({ data } = await r.action("missions.show"));
  assert.equal(data.spec.validated, true);
  assert.equal(data.plan.launched, true);
  assert.deepEqual(data.plan.tickets.map((x: any) => [x.id, x.title, x.change, x.after]),
    [["T-3.1", "Recherche T-3.1", "Filtrer les fiches.", []], ["T-3.2", "Recherche T-3.2", "Filtrer les fiches.", ["T-3.1"]]]);
  assert.equal(data.development, undefined);
  assert.deepEqual(sections("Sans titre", "Pilot"), [{ title: "", passages: [{ text: "Sans titre", source: "Pilot" }] }]);
});

test("the development follows the sub-tasks, with the times this machine saw them change", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { mission: { spec: "Texte", answers: null, split: "…" }, subtasks: [subtask("T-3.1", "in-dev"), subtask("T-3.2", "ready")] }));
  let { data } = await r.action("missions.show");
  assert.equal(data.stage, "develop");
  const [first] = data.development.tickets;
  assert.deepEqual([first.id, first.branch, first.steps.length, first.steps[0].kind, first.steps[0].endedAt], ["T-3.1", "agent/T-3.1", 1, "build", undefined]);
  r.put("ticket-T-3", whole("dev", { mission: { spec: "Texte", answers: null, split: "…" },
    subtasks: [subtask("T-3.1", "done", { pr: "https://github.com/o/web/pull/12" }),
      subtask("T-3.2", "in-dev", { kind: "fix", fixes: "T-3.1", branch: "agent/T-3.1", pr: "https://github.com/o/web/pull/12" })] }));
  ({ data } = await r.action("missions.show"));
  const [done, fix] = data.development.tickets;
  assert.equal(done.steps[0].startedAt, first.steps[0].startedAt); // the first time seen is kept
  assert.deepEqual(done.pr, { number: 12, url: "https://github.com/o/web/pull/12" });
  assert.equal(fix.steps[0].kind, "fix");
  assert.equal(fix.branch, done.branch);
});

test("QA runs keep the full report and verdict note in ticket order, even when either is missing", async (t) => {
  const r = runtime(t);
  const report = "Commande avec des espaces :\n  npm test\n\nDéfaut trouvé.\n";
  const ko = "[forge qa] ko event 7: fixes\nSub-tasks done when decided: 2.\n";
  const ok = "[forge qa] ok event 9: to human review\nSub-tasks done when decided: 3.\n";
  const at = (n: number) => `2026-12-01T10:00:0${n}Z`;
  const comment = (n: number, author: string, kind: string, text: string) => ({ id: String(n).padStart(6, "0"), author, kind, at: at(n), text });
  r.put("ticket-T-3", whole("qa", { comments: [
    comment(1, "agent-executor-1", "qa-report", report), comment(2, "agent-executor-1", "note", ok),
    comment(3, "orchestrator", "note", ko), comment(4, "orchestrator", "note", ok),
    comment(5, "agent-executor-2", "qa-report", "Nouveau passage, verdict à venir."),
  ] }));
  assert.deepEqual((await r.action("missions.show")).data.qaRuns, [
    { at: at(3), verdict: "ko", report, note: ko }, { at: at(4), verdict: "ok", note: ok }, { at: at(5), report: "Nouveau passage, verdict à venir." },
  ]);
});

test("delivery distinguishes human review, a QA hold and open PRs, with terminal commands for the displayed host", async (t) => {
  const r = runtime(t, ["forge-dev", "forge-local"]);
  const bin = r.path("forge console");
  renameSync(r.path("bin", "forge"), bin);
  r.put("settings", { forge: bin });
  for (const [status, held, delivery] of [["human-review", false, "human-review"], ["human-review", true, "held"], ["pr-review", false, "pr-review"], ["done", false, undefined]] as const) {
    r.put("forge-local/ticket-T-3", whole(status, { held }));
    const { data } = await r.action("missions.show", { issueKey: "T-3", host: "forge-local" });
    assert.equal(data.delivery, delivery, status);
    if (delivery) assert.deepEqual(data.deliveryCommands, { fetch: [bin, "fetch", "T-3", "--host", "forge-local"], ship: [bin, "ship", "T-3", "--host", "forge-local"] });
  }
});

test("the mission locates Pilot and matches each active sub-task to its current executor, and stays readable without the team", async (t) => {
  const r = runtime(t, "forge-local");
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev"), subtask("T-3.2", "in-dev"), subtask("T-3.3", "done")] }));
  const executor = (n: number, subtask: string) => ({ kind: "executor", name: `agent-executor-${n}`, present: true, session: "working", mission: { ticket: "T-3", kind: "dev", subtask } });
  r.put("status", { members: [executor(3, "T-3.2"), { kind: "control", name: "agent-control", present: true, session: "blocked", mission: null }, executor(2, "T-3.1"), executor(1, "T-3.3")], problems: null, tickets: null });
  const { data } = await r.action("missions.show");
  assert.deepEqual(data.development.tickets.map((s: any) => [s.id, s.executor]), [["T-3.1", "agent-executor-2"], ["T-3.2", "agent-executor-3"], ["T-3.3", undefined]]);
  assert.deepEqual(data.pilotTerminal, { machine: "forge-local-control", name: "agent" });
  assert.deepEqual(r.calls().map((c) => c.verb).slice(-2), ["ticket.read", "status"]);
  r.put("status", refusal("control-unreachable"));
  const unavailable = (await r.action("missions.show")).data;
  assert.equal(unavailable.team, "unavailable");
  assert.equal(unavailable.development.tickets[0].id, "T-3.1");
});

test("the list and the mission carry only the ticket's structured problems, each list naming its host", async (t) => {
  const hosts = ["forge-local", "forge-cloud"];
  const r = runtime(t, hosts);
  const problems = [{ text: "T-3: assign refused", retryAt: "2026-12-01T10:05:00Z" }, { text: "Base absente.", retryAt: null }];
  r.put("forge-local/tickets", { problems: ["T-4: illisible", " "], tickets: [{ ...line("T-3", "dev"), problems }] });
  r.put("forge-local/ticket-T-3", whole("dev", { problems }));
  // The host announces its alerts in `status` and has none: a host that said nothing would have its alerts "not read" (T-225), a line this test does not look at.
  r.put("forge-local/hello", { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities: ["status.host-alerts"] });
  r.put("forge-local/status", { members: [], problems: null, tickets: null, hostAlerts: { lines: [], computedAt: "2026-12-29T10:00:00Z" } });
  const list = await r.action("issues.list", { host: "forge-local" });
  assert.deepEqual(list.data[0].problems, problems);
  assert.deepEqual(list.problems, ["forge-local: T-4: illisible"]);
  assert.deepEqual((await r.action("missions.show", { host: "forge-local", issueKey: "T-3" })).data.problems, problems);
  assert.deepEqual((await r.action("issues.show", { host: "forge-local", key: "T-3" })).data.problems, problems);
});

test("projects are the checkout's hosts, read at once, a silent one listed with its reason and the others usable", async (t) => {
  const r = runtime(t, ["forge-dev", "forge-local"]);
  r.put("settings", { forge: r.path("bin", "forge"), hosts: [{ host: "forge-local", name: "Atelier" }] });
  writeFileSync(r.path("forge-dev", "offline"), "");
  r.put("forge-local/tickets", { problems: [], tickets: [line("T-3", "dev")] });
  const projects = (await r.action("projects.list", {})).data as { forge?: { host: string | null } }[];
  // The commit and date of the two sides come with a host that answered; the fake host does not say its own.
  assert.deepEqual(projects.map(({ forge, ...rest }) => rest), [
    { host: "forge-dev", name: "forge-dev", reachable: true, error: "L’hôte du runtime ne répond pas.", connection: "unreachable" },
    { host: "forge-local", name: "Atelier", reachable: true, connection: "connected" },
  ]);
  assert.equal(projects[0]!.forge, undefined);
  assert.equal(projects[1]!.forge!.host, null);
  assert.deepEqual(r.calls().filter((c) => c.verb !== "hello").map((c) => [c.host, c.verb]).sort(), [["forge-dev", "status"], ["forge-local", "project.read"], ["forge-local", "status"]]);
  assert.equal((await r.action("issues.list", { host: "forge-local" })).data[0].host, "forge-local");
  assert.match((await r.action("issues.list", { host: "forge-dev" })).error.message, /ne répond pas/);
  assert.deepEqual(await runtime(t, []).action("projects.list", {}), { data: [] });
});

test("the engine rejects ambiguous or malformed hosts, and a host this checkout does not know", async (t) => {
  const r = runtime(t, ["forge-local", "forge-dev"]);
  assert.match((await r.action("unknown.action", {})).error.message, /Action inconnue/);
  assert.match((await r.action("tickets.retry")).error.message, /Choisissez/);
  for (const host of ["../settings", "--host", "ai-dev", "forge-UPPER", 4, "forge-unknown"]) {
    assert.match((await r.action("tickets.retry", { host, issueKey: "T-3" })).error.message, /Hôte inconnu/);
  }
  assert.equal(r.calls().some((c) => c.verb === "ticket.retry"), false);
});

test("the Pilot's conversation, an unverifiable session, and the briefs of a set", async (t) => {
  const r = runtime(t);
  const conversation = "00000000-0000-4000-8000-000000000001";
  r.put("pilot.messages", { session: "idle", conversation, accepts: true, truncated: false, messages: [{ who: "human", at: "2026-12-01T10:00:00.000Z", text: "Bonjour" }] });
  assert.deepEqual((await r.action("pilot.messages", {})).data, { host: "forge-dev", session: "idle", conversation, accepts: true, truncated: false,
    messages: [{ who: "human", at: "2026-12-01T10:00:00.000Z", text: "Bonjour", shown: "Bonjour" }] });
  r.put("pilot.messages", refusal("pilot-session-unverified"));
  assert.equal((await r.action("pilot.messages", {})).error.code, "pilot_session_unverified");
  r.put("brief.read", { set: "shop", files: [{ path: "story.md", bytes: 8, text: true }] });
  assert.deepEqual((await r.action("briefs.list", { set: "shop" })).data, { host: "forge-dev", set: "shop", files: [{ path: "story.md", bytes: 8, text: true }] });
  assert.deepEqual(r.calls().at(-1)?.params, { path: "shop" });
});

test("the agents' settings are read and written through the protocol", async (t) => {
  const r = runtime(t);
  const profile = { agent: "claude", model: null, effort: null };
  const settings = { settings: { roles: { pilot: profile, dev: profile, qa: profile }, tickets: {} }, credentials: { claude: true, codex: false, opencode: false }, running: {} };
  r.put("agents.read", settings);
  r.put("agents.write", { ...settings, settings: { ...settings.settings, tickets: { "T-3": { qa: { agent: "codex", model: null, effort: "high" } } } } });
  assert.equal((await r.action("agents.read", { models: false })).data.roles.pilot.agent, "claude");
  const set = await r.action("agents.set", { target: "T-3/qa", profile: { agent: "codex", model: null, effort: "high" } });
  assert.equal(set.data.tickets["T-3"].qa.agent, "codex");
  assert.deepEqual(r.calls().filter((c) => c.verb.startsWith("agents.")).map((c) => [c.verb, c.params]), [
    ["agents.read", {}], ["agents.write", { target: "T-3/qa", profile: { agent: "codex", model: null, effort: "high" } }],
  ]);
});

// The launch list (the console's Paramètres page): the host's schema is checked before anything leaves this machine,
// and only an explicit null removes it.
const launch = { setup: [{ name: "install", run: "pnpm install" }], services: [{ name: "Web", dir: "apps/web", run: "pnpm dev", url: "http://localhost:3000/" }] };

test("the launch list is read and written through the protocol, for a repository of the project", async (t) => {
  const r = runtime(t);
  r.put("launch.read", { repository: "web", launch: null });
  r.put("launch.write", { repository: "web", launch });
  assert.deepEqual((await r.action("launch.read", { repository: "web" })).data, { repository: "web", launch: null });
  assert.deepEqual((await r.action("launch.write", { repository: "web", launch })).data.launch, launch);
  assert.deepEqual(r.calls().filter((c) => c.verb.startsWith("launch.")).map((c) => [c.verb, c.params]),
    [["launch.read", { repository: "web" }], ["launch.write", { repository: "web", launch }]]);
  // With a list, nothing offers the base branch's preview: it is gone.
  r.put("launch.read", { repository: "web", launch });
  assert.equal((await r.action("launch.read", { repository: "web" })).data.previewMain, undefined);
});

// Raison 3 : sans dépôt nommé, c'est le premier du projet (l'écran d'avant), jamais un dépôt que le projet ne dit pas.
test("a launch list asked without a repository is the project's first repository's", async (t) => {
  const r = runtime(t);
  r.put("project.read", { project: { repositories: { api: { repo: "o/api", deployKey: false, base: null }, web: { repo: "o/web", deployKey: false, base: null } },
    executors: { count: 1, memory: null }, control: { memory: null } }, vm: false, host: { memoryBytes: 1, cpus: 1, reserveBytes: 0 }, bases: {}, read: {}, studio: null });
  r.put("launch.read", { repository: "api", launch });
  assert.equal((await r.action("launch.read", {})).data.repository, "api");
  assert.deepEqual(r.calls().filter((c) => c.verb === "launch.read").map((c) => c.params), [{ repository: "api" }]);
});

test("a launch list the host's schema refuses, or a payload without one, never reaches the host", async (t) => {
  const r = runtime(t);
  r.put("launch.write", { repository: "web", launch: null });
  const outside = { ...launch, services: [{ ...launch.services[0], dir: "../elsewhere" }] };
  assert.match((await r.action("launch.write", { repository: "web", launch: outside })).error.message, /services\.0\.dir/);
  const twice = { setup: [], services: [{ name: "A", run: "a", ports: [4000] }, { name: "B", run: "b", ports: [4000] }] };
  assert.match((await r.action("launch.write", { repository: "web", launch: twice })).error.message, /same port/);
  assert.equal((await r.action("launch.write", { repository: "web" })).error.code, "failed"); // never read as a removal
  assert.equal(r.calls().filter((c) => c.verb === "launch.write").length, 0);
  assert.equal((await r.action("launch.write", { repository: "web", launch: null })).data.launch, null);
  assert.deepEqual(r.calls().filter((c) => c.verb === "launch.write").map((c) => c.params), [{ repository: "web", launch: null }]);
});

// The preview's variables (the console's Prévisualisation tab): the host's schema is checked before anything leaves this
// machine, a value is never repeated in a refusal, only an explicit null removes them, an older host is said to be one.
const previewEnv = { files: [{ path: "apps/api/.env", vars: [{ name: "API_URL", value: "${FORGE_PREVIEW_URL_4000}" }] }], vars: [{ name: "MODE", value: "test" }] };

test("the preview's variables are read and written through the protocol, for a repository, and what the host says of git comes back", async (t) => {
  const r = runtime(t);
  r.put("preview-env.read", { repository: "web", env: null, ignored: {} });
  r.put("preview-env.write", { repository: "web", env: previewEnv, ignored: { "apps/api/.env": false } });
  assert.deepEqual((await r.action("preview-env.read", { repository: "web" })).data, { repository: "web", env: null, ignored: {} });
  assert.deepEqual((await r.action("preview-env.write", { repository: "web", env: previewEnv })).data, { repository: "web", env: previewEnv, ignored: { "apps/api/.env": false } });
  assert.deepEqual(r.calls().filter((c) => c.verb.startsWith("preview-env.")).map((c) => [c.verb, c.params]),
    [["preview-env.read", { repository: "web" }], ["preview-env.write", { repository: "web", env: previewEnv }]]);
});

test("variables the host's schema refuses, a payload without them, or no repository never reach the host, and a value is never repeated", async (t) => {
  const r = runtime(t);
  r.put("preview-env.write", { repository: "web", env: null, ignored: {} });
  const bad = (vars: unknown, files: unknown = []) => ({ files, vars });
  for (const env of [bad([{ name: "FORGE_TOKEN", value: "s3cret" }]), bad([{ name: "A", value: "line\nbreak s3cret" }]), bad([], [{ path: "../out/.env", vars: [{ name: "A", value: "s3cret" }] }]),
    bad([], [{ path: ".git/config", vars: [] }]), bad([{ name: "A", value: "1" }, { name: "A", value: "s3cret" }])]) {
    const said = (await r.action("preview-env.write", { repository: "web", env })).error.message as string;
    assert.ok(said.length > 0 && !said.includes("s3cret"), said);
  }
  assert.equal((await r.action("preview-env.write", { repository: "web" })).error.code, "failed"); // never read as a removal
  assert.equal((await r.action("preview-env.write", { env: null })).error.code, "failed"); // nothing is guessed for a repository
  assert.equal((await r.action("preview-env.read", { repository: "../x" })).error.code, "failed");
  assert.equal(r.calls().filter((c) => c.verb === "preview-env.write").length, 0);
  assert.equal((await r.action("preview-env.write", { repository: "web", env: null })).data.env, null);
});

test("an older host does not know the variables' verbs, or answers another shape: host_outdated, nothing is shown as read", async (t) => {
  const r = runtime(t);
  r.put("preview-env.read", { v: 1, ok: false, error: { code: "unknown-verb", message: "unknown verb: preview-env.read" } });
  assert.equal((await r.action("preview-env.read", { repository: "web" })).error.code, "host_outdated");
  r.put("preview-env.read", { repository: "web", env: "not variables", ignored: {} });
  assert.equal((await r.action("preview-env.read", { repository: "web" })).error.code, "host_outdated");
  r.put("preview-env.read", { repository: "web", env: null });
  assert.equal((await r.action("preview-env.read", { repository: "web" })).error.code, "host_outdated");
});

// ---------------------------------------------------------------- the writes

// A ticket in preparation as ticket.read gives it: its Pilot's questions under `preparation.questions` (docs/reading.md).
const prepared = (questions: object[]) => ({
  phase: "interview", since: "2026-12-01T09:00:00.000Z", openedBy: "screen", interviewEnded: false,
  pilot: { state: "waiting", on: null, since: "2026-12-01T09:00:00.000Z" },
  questions: questions.map((q) => ({ context: null, recommended: null, answer: null, revision: 0, at: "2026-12-01T09:00:00.000Z", answeredAt: null, answeredBy: null, ...q })),
  spec: { revisions: [], text: null }, split: { revisions: [], items: null },
});

test("the Pilot's questions are the preparation's: context, recommendation, answer and revision; the executors' requests stay theirs", async (t) => {
  const r = runtime(t);
  const requests = [{ id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: "Un index trigram", answer: null }];
  r.put("ticket-T-3", whole("spec", { subtasks: [subtask("T-3.1", "ready")], requests, awaits: "question", preparation: prepared([
    { id: "4", text: "Avec les accents ?", context: "La recherche porte sur des noms", recommended: "Non", revision: 3 },
    { id: "5", text: "Combien de résultats ?", answer: "Vingt", answeredAt: "2026-12-01T09:05:00.000Z", answeredBy: "screen", revision: 2 },
  ]) }));
  const { data } = await r.action("missions.show", { issueKey: "T-3" });
  assert.deepEqual(data.questions, [
    { id: "4", text: "Avec les accents ?", context: "La recherche porte sur des noms", proposals: ["Non"], replies: [], revision: 3 },
    { id: "5", text: "Combien de résultats ?", context: "", proposals: [], replies: [], answer: "Vingt", revision: 2 },
  ]);
  // A preparation of another shape is an older or newer host, never questions guessed.
  r.put("ticket-T-3", whole("spec", { preparation: { ...prepared([]), questions: [{ id: "4", text: "?", revision: "3" }] } }));
  assert.equal((await r.action("missions.show", { issueKey: "T-3" })).error.code, "host_outdated");
});

const version = (revision: number, approvedAt: string | null = null) => ({ revision, writtenAt: "2026-12-01T10:00:00.000Z", note: "", approvedAt, approvedBy: approvedAt ? "screen" : null });
const items = [{ repository: "web", title: "L'index", text: "Un index trigram", covers: ["Recherche"] },
  { repository: "web", title: "La page", text: "La page de recherche", covers: [] }];

test("the spec and the split of a preparation show at their version, its step follows its phase, and its gestures are those of actions", async (t) => {
  const r = runtime(t);
  const changed = { id: "c1", author: "human", kind: "change-request", subtask: null, at: "2026-12-01T11:00:00.000Z", text: "[forge change] split 2\nUne seule sous-tâche", gesture: "g", by: null };
  r.put("ticket-T-3", whole("spec", { awaits: "split-approval", comments: [changed], preparation: { ...prepared([]), phase: "split-review",
    spec: { revisions: [version(1), version(2, "2026-12-01T10:30:00.000Z")], text: "# But\n\nChercher une fiche" },
    split: { revisions: [version(1), version(2)], items } },
    actions: [{ verb: "ticket.approve", params: { file: "split", revision: 2 } }, { verb: "ticket.request-change", params: { file: "split", revision: 2 } },
      { verb: "ticket.request-change", params: { file: "spec", revision: 2 } }, { verb: "ticket.cancel", params: {} }] }));
  const { data } = await r.action("missions.show", { issueKey: "T-3" });
  assert.equal(data.preparing, "plan");
  assert.deepEqual([data.spec.version, data.spec.validated, data.spec.sections[0].title, data.spec.changeAsked], [2, true, "But", undefined]);
  assert.deepEqual([data.plan.version, data.plan.validated, data.plan.launched, data.plan.changeAsked], [2, false, false, "Une seule sous-tâche"]);
  assert.deepEqual(data.plan.tickets.map((x: { id: string; title: string; after: string[]; covers: string[] }) => [x.id, x.title, x.after, x.covers]),
    [["1", "L'index", [], ["Recherche"]], ["2", "La page", ["1"], []]]);
  assert.deepEqual(data.offers, { approve: { split: 2 }, change: { split: 2, spec: 2 } });
  // The spec under review, before any split: its version 1, the questions' step behind it.
  r.put("ticket-T-3", whole("spec", { preparation: { ...prepared([]), phase: "spec-review", spec: { revisions: [version(1)], text: "Chercher" } },
    actions: [{ verb: "ticket.approve", params: { file: "spec", revision: 1 } }] }));
  const { data: spec } = await r.action("missions.show", { issueKey: "T-3" });
  assert.deepEqual([spec.preparing, spec.spec.version, spec.spec.validated, spec.plan], ["spec", 1, undefined, undefined]);
  assert.deepEqual(spec.offers, { approve: { spec: 1 }, change: {} });
});

test("approving or sending back the spec and the split goes with the version the screen saw; stale is said, an unknown outcome read back", async (t) => {
  const r = runtime(t);
  const reviewed = (approvedAt: string | null, comments: object[] = []) => ({ v: 1, ok: true, data: whole("spec", { comments,
    preparation: { ...prepared([]), phase: "split-review", spec: { revisions: [version(1, "2026-12-01T10:30:00.000Z")], text: "Chercher" },
      split: { revisions: [version(3, approvedAt)], items } } }) });
  r.put("ticket.read", [reviewed(null)]);
  r.put("ticket.approve", told());
  r.put("ticket.request-change", told());
  await r.action("spec.validate", { issueKey: "T-3", revision: 1 });
  await r.action("plan.launch", { issueKey: "T-3", revision: 3 });
  await r.action("plan.change", { issueKey: "T-3", revision: 3, text: "Une seule sous-tâche" });
  await r.action("plan.change", { issueKey: "T-3", revision: 3, text: "Une seule sous-tâche" });
  const sent = r.calls().filter((c) => c.verb === "ticket.approve" || c.verb === "ticket.request-change").map((c) => c.params);
  assert.deepEqual(sent.slice(0, 2), [{ id: "T-3", file: "spec", revision: 1 }, { id: "T-3", file: "split", revision: 3 }]);
  assert.deepEqual({ ...sent[2], gesture: undefined }, { id: "T-3", file: "split", revision: 3, text: "Une seule sous-tâche", gesture: undefined });
  assert.equal(sent[3]!.gesture, sent[2]!.gesture); // the same change sent again is the same gesture: the host answers already
  assert.match(String(sent[2]!.gesture), /^[A-Za-z0-9._-]{1,64}$/);
  assert.match((await r.action("spec.change", { issueKey: "T-3", revision: 1, text: " " })).error.message, /changement/);
  // A newer version at the host: refused as stale, sent once.
  const s = runtime(t);
  s.put("ticket.read", [reviewed(null)]);
  s.put("ticket.approve", refusal("stale", "T-3: the last split is revision 4, not 3: read it again"));
  assert.equal((await s.action("plan.launch", { issueKey: "T-3", revision: 3 })).error.code, "stale");
  assert.equal(s.calls().filter((c) => c.verb === "ticket.approve").length, 1);
  // An outcome in doubt: the version read back approved is a success; not approved stays outcome_unknown.
  for (const [approvedAt, ok] of [["2026-12-01T12:00:00.000Z", true], [null, false]] as const) {
    const u = runtime(t);
    u.put("ticket.read", [reviewed(approvedAt)]);
    u.put("ticket.approve", refusal("timeout"));
    const reply = await u.action("plan.launch", { issueKey: "T-3", revision: 3 });
    assert.equal(ok ? reply.data?.issueKey : reply.error.code, ok ? "T-3" : "outcome_unknown");
    assert.equal(u.calls().filter((c) => c.verb === "ticket.approve").length, 1);
  }
});

test("an executor's request and a Pilot's question are answered by request.answer, the question with the revision the screen saw", async (t) => {
  const r = runtime(t);
  const requests = [{ id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: "Un index trigram", answer: null }];
  r.put("ticket-T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests,
    preparation: prepared([{ id: "2", text: "Avec les accents ?", recommended: "Non", revision: 3 }]) }));
  r.put("request.answer", told({ phase: null }));
  await r.action("requests.answer", { issueKey: "T-3", requestId: "1", text: "GIN" });
  await r.action("questions.validate", { issueKey: "T-3", questionId: "2", revision: 3 });
  await r.action("questions.reply", { issueKey: "T-3", questionId: "2", text: "Oui", revision: 2 });
  assert.deepEqual(r.calls().filter((c) => c.verb === "request.answer").map((c) => c.params), [
    { id: "T-3", request: 1, text: "GIN" }, { id: "T-3", request: 2, accept: true, revision: 3 }, { id: "T-3", request: 2, text: "Oui", revision: 2 },
  ]);
  assert.match((await r.action("requests.answer", { issueKey: "T-3", requestId: "1", text: " " })).error.message, /vide/);
});

test("a question the host says changed since the screen read it is refused as stale, and never sent again", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("spec", { preparation: prepared([{ id: "2", text: "Avec les accents ?", recommended: "Non", revision: 4 }]) }));
  r.put("request.answer", refusal("stale", "T-3: question 2 is at revision 4, not 3: read it again"));
  const said = await r.action("questions.validate", { issueKey: "T-3", questionId: "2", revision: 3 });
  assert.equal(said.error.code, "stale");
  assert.equal(r.calls().filter((c) => c.verb === "request.answer").length, 1);
});

test("an answer in doubt is read back once: the same text is a success, another is said, nothing is outcome_unknown", async (t) => {
  for (const [stored, expected] of [["GIN", null], ["BRIN", /Une autre réponse/], [null, "outcome_unknown"]] as const) {
    const r = runtime(t);
    const after = whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests: [{ id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: stored, revision: 0 }] });
    r.put("ticket.read", [{ v: 1, ok: true, data: after }]); // the one reading after the write: nothing is read before it (T-247.2)
    r.put("request.answer", refusal("timeout"));
    const reply = await r.action("requests.answer", { issueKey: "T-3", requestId: "1", text: "GIN" });
    if (expected === null) assert.equal(reply.data.development.requests[0].answer, "GIN");
    else if (expected === "outcome_unknown") assert.equal(reply.error.code, "outcome_unknown");
    else assert.match(reply.error.message, expected);
    assert.equal(r.calls().filter((c) => c.verb === "request.answer").length, 1);
  }
});

test("the tickets of the briefs are asked in every status: a folder whose tickets are done keeps them", async (t) => {
  const r = runtime(t);
  r.put("tickets.list", { tickets: [{ ...line("T-1", "done"), briefs: ["shop/a.md"] }, { ...line("T-2", "dev"), briefs: [] }], problems: [] });
  assert.deepEqual((await r.action("briefs.tickets", {})).data, { host: "forge-dev", tickets: [{ key: "T-1", title: "Ticket T-1", status: "done", paths: ["shop/a.md"], problems: 0, phase: "done", missionStage: "validate" }], unread: 0 });
  assert.deepEqual(r.calls().at(-1)?.params.statuses, ["todo", "spec", "dev", "qa", "human-review", "pr-review", "done", "cancelled"]);
});

test("retry and cancel send their gesture once for the selected ticket and host", async (t) => {
  const r = runtime(t, ["forge-local", "forge-dev"]);
  assert.deepEqual(await r.action("tickets.retry", { issueKey: "T-7", host: "forge-dev" }), { data: null });
  assert.deepEqual(await r.action("tickets.cancel", { issueKey: "T-7", host: "forge-local" }), { data: null });
  assert.deepEqual(r.calls().map((c) => [c.host, c.verb, c.params]), [["forge-dev", "ticket.retry", { id: "T-7" }], ["forge-local", "ticket.cancel", { id: "T-7" }]]);
});

test("adding and removing a wait send their gesture once, with the ticket waited for", async (t) => {
  const r = runtime(t, ["forge-local"]);
  assert.deepEqual(await r.action("tickets.depend", { issueKey: "T-7", on: "T-2", host: "forge-local" }), { data: null });
  assert.deepEqual(await r.action("tickets.undepend", { issueKey: "T-7", on: "T-2", host: "forge-local" }), { data: null });
  assert.deepEqual(r.calls().map((c) => [c.verb, c.params]), [["ticket.depends-add", { id: "T-7", on: "T-2" }], ["ticket.depends-remove", { id: "T-7", on: "T-2" }]]);
});

test("cancelling a sub-task sends the human's gesture with its reason, and confirm only when it was given", async (t) => {
  const r = runtime(t, ["forge-local"]);
  assert.deepEqual(await r.action("tickets.cancelSubtask", { issueKey: "T-7", subtask: "T-7.2", reason: "Nothing to change.", host: "forge-local" }), { data: null });
  assert.deepEqual(await r.action("tickets.cancelSubtask", { issueKey: "T-7", subtask: "T-7.1", reason: "Gone.", confirm: true, host: "forge-local" }), { data: null });
  assert.deepEqual(r.calls().map((c) => [c.verb, c.params]), [
    ["ticket.cancel-subtask", { id: "T-7", subtask: "T-7.2", reason: "Nothing to change." }],
    ["ticket.cancel-subtask", { id: "T-7", subtask: "T-7.1", reason: "Gone.", confirm: true }],
  ]);
});

test("a message to the Pilot goes with its conversation, and a refusal keeps its code", async (t) => {
  const r = runtime(t);
  const conversation = "00000000-0000-4000-8000-000000000001";
  assert.deepEqual(await r.action("pilot.send", { text: "Plus court.", conversation }), { data: null });
  assert.deepEqual(r.calls().find((c) => c.verb === "pilot.send")!.params, { text: "Plus court.", conversation });
  assert.equal((await r.action("pilot.send", { text: "x", conversation: "nope" })).error.code, "pilot_conversation_invalid");
  r.put("pilot.send", refusal("pilot-conversation-changed"));
  assert.equal((await r.action("pilot.send", { text: "x", conversation })).error.code, "pilot_conversation_changed");
  r.put("pilot.send", refusal("pilot-send-unconfirmed"));
  const doubt = await r.action("pilot.send", { text: "x" });
  assert.equal(doubt.error.code, "outcome_unknown");
  assert.match(doubt.error.message, /conversation du Pilote/);
});

test("opening a ticket with the Pilot forwards the agent; restarting the Pilot is pilot.start with fresh", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("todo"));
  assert.match((await r.action("missions.create", { issueKey: "T-3", details: ["Sans les accents"] })).error.message, /précision/);
  assert.deepEqual((await r.action("missions.create", { issueKey: "T-3", fresh: true })).data, { issueKey: "T-3", title: "Recherche", stage: "prepare", host: "forge-dev" });
  assert.deepEqual(await r.action("agents.restartPilot", {}), { data: { working: false } });
  assert.deepEqual(await r.action("agents.restartPilot", { cut: true }), { data: { working: false } });
  assert.deepEqual(r.calls().filter((c) => c.verb.startsWith("pilot.")).map((c) => [c.verb, c.params, c.forward]),
    [["pilot.open", { id: "T-3", fresh: true, cut: true }, true], ["pilot.start", { fresh: true }, false], ["pilot.start", { fresh: true, cut: true }, false]]);
});

test("pilot-not-told: the Pilot is started, then the same gesture replayed once to wake it", async (t) => {
  const r = runtime(t);
  r.put("ticket.retry", [notTold, told({ already: true })]);
  assert.deepEqual(await r.action("tickets.retry", { issueKey: "T-3" }), { data: null });
  // The host is found first (one status), as for any action that names none.
  assert.deepEqual(r.calls().filter((c) => c.verb !== "status" && c.verb !== "hello").map((c) => [c.verb, c.params]), [["ticket.retry", { id: "T-3" }], ["pilot.start", {}], ["ticket.retry", { id: "T-3" }]]);
});

test("pilot-not-told whose replay is refused stays a success, the missed notice in its warnings, with no third call", async (t) => {
  const r = runtime(t);
  r.put("ticket.retry", [notTold, refusal("refused")]);
  const reply = await r.action("tickets.retry", { issueKey: "T-3" });
  assert.equal(reply.data, null);
  assert.deepEqual(reply.warnings.map((w: any) => w.code), ["pilot-not-told"]);
  assert.equal(r.calls().filter((c) => c.verb !== "status" && c.verb !== "hello").length, 3);
});

test("a warning of a gesture's answer comes back in the engine's reply", async (t) => {
  const r = runtime(t);
  r.put("ticket.retry", { ...told(), warnings: [{ code: "pilot-clone-stale", message: "the Pilot's clone /workspace/web was not brought up to date" }] });
  assert.deepEqual((await r.action("tickets.retry", { issueKey: "T-3" })).warnings,
    [{ code: "pilot-clone-stale", message: "the Pilot's clone /workspace/web was not brought up to date" }]);
});

test("what the runtime has no command for is refused with where to do it, and the agents' callbacks are closed", async (t) => {
  const r = runtime(t);
  for (const action of ["pilot.tell", "spec.write", "plan.team"]) {
    assert.match((await r.action(action)).error.message, /terminal de Pilot/, action);
  }
  for (const action of ["pilot.questions", "lead.build", "dev.done", "review.verdict", "request.ask"]) {
    assert.match((await r.action(action)).error.message, /pas autorisée/, action);
  }
  assert.equal(r.calls().length, 0);
});

test("briefs.push still runs the console's forge, and reads the set back after an unconfirmed deposit", async (t) => {
  const r = runtime(t);
  const folder = mkdtempSync(join(tmpdir(), "briefs-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const set = folder.split("/").at(-1)!.toLowerCase();
  assert.deepEqual((await r.action("briefs.push", { folder, name: "notes" })).data, { host: "forge-dev", set: "notes" });
  assert.deepEqual(r.forgeCalls()[0], ["briefs", "push", folder, "--name", "notes", "--host", "forge-dev"]);
  r.put("push-error", { message: "brief_receipt_failed: the host could not confirm" });
  r.put("brief.read", { set, files: [] });
  assert.equal((await r.action("briefs.push", { folder })).data.set, set);
});

// T-41: the host holds a version of a brief that this machine never saw: the deposit button says so, with the remedy.
test("briefs.push says a refusal for a version not seen as brief_stale, naming the brief and forge briefs pull", async (t) => {
  const r = runtime(t);
  const folder = mkdtempSync(join(tmpdir(), "briefs-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  r.put("push-error", { message: "Error: brief_push_refused: forge-dev refused the push: Error: the deposit is refused: story.md is at version 4 on the host, you last saw 3: forge briefs pull first, then push again" });
  const reply = await r.action("briefs.push", { folder, name: "notes" });
  assert.equal(reply.error.code, "brief_stale");
  assert.match(reply.error.message, /story\.md/);
  assert.match(reply.error.message, /forge briefs pull/);
  // Any other refusal stays the generic one.
  r.put("push-error", { message: "Error: brief_push_refused: the folder is not a folder" });
  assert.notEqual((await r.action("briefs.push", { folder, name: "notes" })).error.code, "brief_stale");
});

// The button runs the human's own `forge sync` (its agent forwarding is the command's, tested with it); the engine reads
// which repositories no background pass refreshes from what the last pass wrote.
test("sync.run runs forge sync for the host and names the repositories fetched with the agent; sync.mirrors reads the list a pass wrote", async (t) => {
  const r = runtime(t);
  assert.deepEqual((await r.action("sync.mirrors", {})).data, { manual: [] });
  const reply = await r.action("sync.run", {});
  assert.deepEqual(reply.data, { manual: ["web"], refreshed: ["web"], failed: [] });
  assert.deepEqual(r.forgeCalls()[0], ["sync", "--json", "--host", "forge-dev"]);
});

// ---------------------------------------------------------------- the mapping, moved from the old fixture unchanged

test("ticket QA never assigns sub-task verdicts, a fix targets its implementation, and the list shows what waits for the human", async (t) => {
  const r = runtime(t);
  const subtasks = [subtask("T-3.1", "done"), subtask("T-3.2", "done"), { ...subtask("T-3.3", "ready", { kind: "fix", fixes: "T-3.1" }), position: 1, rank: 2 }];
  r.put("ticket-T-3", whole("dev", { lastQa: "ko", subtasks }));
  let { data } = await r.action("missions.show");
  assert.deepEqual(data.plan.tickets.map((x: any) => [x.id, x.after]), [["T-3.1", []], ["T-3.3", ["T-3.1"]], ["T-3.2", ["T-3.1"]]]);
  assert.deepEqual(data.plan.tickets.map((s: any) => [s.status, s.kind, s.fixes]), [
    ["done", "implementation", undefined], ["ready", "fix", "T-3.1"], ["done", "implementation", undefined],
  ]);
  assert.deepEqual(data.development.tickets.map((s: any) => s.steps.map((step: any) => step.kind)), [["build"], ["build"]]);
  r.put("ticket-T-3", whole("human-review", { lastQa: "ok", subtasks: subtasks.map((s) => ({ ...s, status: "done" })) }));
  ({ data } = await r.action("missions.show"));
  assert.deepEqual(data.plan.tickets.map((s: any) => s.status), ["done", "done", "done"]);
  assert.deepEqual(data.development.tickets.map((s: any) => s.steps.map((step: any) => step.kind)), [["build"], ["fix"], ["build"]]);
  const base = { title: "Ticket", priority: 0, lastQa: null, prs: [], subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } };
  r.put("tickets", { version: 1, problems: [], tickets: [{ ...base, id: "T-1", status: "dev", waiting: 1, held: false },
    { ...base, id: "T-2", status: "human-review", waiting: 0, held: true }, { ...base, id: "../../settings", status: "todo", waiting: 0, held: false }] });
  ({ data } = await r.action("issues.list", {}));
  assert.deepEqual(data.map((i: any) => [i.key, i.status, i.missionStage]),
    [["T-1", "Attend votre réponse", "develop"], ["T-2", "Retenu : le test a échoué", "validate"], ["../../settings", "À faire", undefined]]);
});

test("current and older tickets keep the screen's problem, title and description fields", async t => {
  const r = runtime(t), host = "forge-dev";
  const problem = { text: "Base absente.", retryAt: null };
  const problems = [{ code: "branch-missing", ...problem }];
  r.put("tickets", { version: 1, problems: [], tickets: [{ ...line("T-3", "dev"), problems, updatedAt: null, waitingSince: null }] });
  assert.deepEqual((await r.action("issues.list", { host })).data[0].problems, [problem]);
  r.put("ticket-T-3", whole("dev", { subtasks: [
    subtask("T-3.1", "ready", { title: "Titre publié", text: "Première ligne\n\nSeconde ligne.", runs: [] }),
    subtask("T-3.2", "ready", { title: null, text: "Description historique" }),
    subtask("T-3.3", "ready"),
  ], problems }));
  const detail = (await r.action("missions.show", { host, issueKey: "T-3" })).data;
  assert.deepEqual(detail.problems, [problem]);
  assert.deepEqual((await r.action("issues.show", { host, key: "T-3" })).data.problems, [problem]);
  assert.deepEqual(detail.plan.tickets.map(({ title, change }: any) => [title, change]), [
    ["Titre publié", "Première ligne\n\nSeconde ligne."], ["T-3.2", "Description historique"], ["Recherche T-3.3", "Filtrer les fiches."],
  ]);
});

test("QA uses reportId when supplied, including an explicit absence of report", async t => {
  const r = runtime(t);
  const at = (n: number) => `2026-12-01T10:00:0${n}Z`;
  const ko = "[forge qa] ko event 7: fixes", ok = "[forge qa] ok event 8: to human review";
  r.put("ticket-T-3", whole("qa", {
    comments: [
      { id: "000001", at: at(1), kind: "qa-report", author: "qa", subtask: "T-3.1", text: "Premier" },
      { id: "000002", at: at(2), kind: "qa-report", author: "qa", subtask: null, text: "Second" },
      { id: "000003", at: at(3), kind: "note", author: "orchestrator", subtask: null, text: ko },
      { id: "000004", at: at(4), kind: "note", author: "orchestrator", text: ok },
    ],
    qa: [
      { event: 7, verdict: "ko", outcome: "fixes", at: at(3), subtask: null, ran: [], defects: [], fixes: [], reportId: null },
      { event: 8, verdict: "ok", outcome: "to human review", at: at(4), subtask: "T-3.1", ran: [], defects: [], fixes: [], reportId: "000001" },
      null, { event: 7, reportId: [] }, { event: 8, reportId: false }, { event: 8 },
    ],
  }));
  assert.deepEqual((await r.action("missions.show")).data.qaRuns, [
    { at: at(2), report: "Second" }, { at: at(3), verdict: "ko", note: ko },
    { at: at(4), verdict: "ok", note: ok, report: "Premier" },
  ]);
});

test("malformed optional QA metadata still allows a mission to pair its report and verdict from comments", async t => {
  const r = runtime(t), at = "2026-12-01T10:00:00Z", note = "[forge qa] ok event 8: to human review";
  for (const qa of [{}, "unknown", null, [null], [{ event: 8, reportId: 7 }], [{ event: 8, reportId: "invalid" }]]) {
    r.put("ticket-T-3", whole("qa", { qa, comments: [
      { id: "000001", at, author: "qa", kind: "qa-report", text: "Tests réussis." },
      { id: "000002", at, author: "orchestrator", kind: "note", text: note },
    ] }));
    const reply = await r.action("missions.show", { host: "forge-dev", issueKey: "T-3" });
    assert.equal(reply.data?.issueKey, "T-3", JSON.stringify(reply));
    assert.deepEqual(reply.data.qaRuns, [{ at, verdict: "ok", note, report: "Tests réussis." }]);
  }
});

test("what a ticket waits for is forge's own word: held first, then `awaits`; an older host says it by its answers and its status", async () => {
  const { issueOf, waitsOf } = await import("../console/engine/from-runtime.ts");
  assert.equal(waitsOf({ status: "in-dev", held: true, awaits: "answer" }), "held");
  assert.equal(waitsOf({ status: "spec", awaits: "spec-approval" }), "spec-approval");
  assert.equal(waitsOf({ status: "in-dev", awaits: "a-newer-word" }), "a-newer-word"); // kept as it is
  // forge's precedence when its fields disagree: the answers awaited, then the status, whatever `awaits` says of them.
  assert.equal(waitsOf({ status: "human-review", awaits: null }), "review");
  assert.equal(waitsOf({ status: "human-review", waiting: 1, awaits: "review" }), "answer");
  assert.equal(waitsOf({ status: "in-dev", waiting: 0, awaits: "answer" }), undefined);
  // forge's time belongs to its own `awaits`: not given to another reason.
  const mixed = issueOf({ id: "T-5", title: "Cinq", status: "human-review", waiting: 1, awaits: "review", waitingSince: "2026-12-01T09:00:00.000Z" } as any);
  assert.deepEqual([mixed.waits, mixed.waitingSince], ["answer", undefined]);
  assert.equal(waitsOf({ status: "in-dev", waiting: 2 }), "answer");
  assert.equal(waitsOf({ status: "human-review" }), "review");
  assert.equal(waitsOf({ status: "pr-review" }), "merge");
  assert.equal(waitsOf({ status: "in-dev", waiting: 0 }), undefined);
  const waiting = issueOf({ id: "T-1", title: "Un", status: "in-dev", waiting: 1, awaits: "answer", waitingSince: "2026-12-01T09:00:00.000Z" } as any);
  assert.deepEqual([waiting.waits, waiting.waitingSince], ["answer", "2026-12-01T09:00:00.000Z"]);
  // A host from before still says `proofsLeft`: it is read without a trace (T-115).
  assert.equal("proofsLeft" in issueOf({ id: "T-6", title: "Six", status: "human-review", proofsLeft: 2 } as any), false);
  const quiet = issueOf({ id: "T-2", title: "Deux", status: "in-dev", waitingSince: "2026-12-01T09:00:00.000Z" } as any);
  assert.equal("waits" in quiet || "waitingSince" in quiet, false);
  // The sprint and the rank pass to the screen as forge says them; outside a sprint, neither is set.
  const planned = issueOf({ id: "T-3", title: "Trois", status: "todo", sprint: { name: "S12", state: "active" }, rank: "0|a" } as any);
  assert.deepEqual([planned.sprint, planned.rank], [{ name: "S12", state: "active" }, "0|a"]);
  assert.equal("sprint" in quiet || "rank" in quiet, false);
});

test("two hosts can use the same ticket key without sharing its opened state or its actions", async (t) => {
  const r = runtime(t, ["forge-local", "forge-dev"]);
  const local = { host: "forge-local", issueKey: "T-3" }, remote = { host: "forge-dev", issueKey: "T-3" };
  for (const host of [local.host, remote.host]) {
    const t = whole("todo");
    t.ticket.title = host;
    r.put(host + "/ticket-T-3", t);
    r.put(host + "/tickets", { version: 1, problems: [], tickets: [line("T-3", "todo")] });
  }
  assert.equal((await r.action("issues.show", { host: remote.host, key: "T-3" })).data.title, remote.host);
  assert.equal((await r.action("missions.create", local)).data.host, local.host);
  assert.equal((await r.action("missions.show", local)).data.title, local.host);
  assert.match((await r.action("missions.show", remote)).error.message, /introuvable/);
  assert.equal((await r.action("missions.list", { host: local.host })).data[0].host, local.host);
  assert.deepEqual((await r.action("missions.list", { host: remote.host })).data, []);
  assert.deepEqual(await r.action("tickets.retry", remote), { data: null });
  assert.deepEqual(r.calls().filter(c => ["pilot.open", "ticket.retry"].includes(c.verb)).map(c => [c.host, c.verb]),
    [["forge-local", "pilot.open"], ["forge-dev", "ticket.retry"]]);
});

test("an implicit selection respects the legacy host while an explicit selection takes precedence", async (t) => {
  const r = runtime(t, "forge-local");
  r.put("settings", { runtimeHost: "ai-dev", forge: r.path("bin", "forge") });
  assert.match((await r.action("issues.list", {})).error.message, /hôte configuré/i);
  assert.deepEqual((await r.action("issues.list", { host: "forge-local" })).data, []);
});

test("the terminal receives the engine's absolute executable even with a relative or PATH setting", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("human-review"));
  for (const forge of ["bin/forge", "forge"]) {
    r.put("settings", { forge });
    const { data } = await r.action("missions.show");
    assert.equal(data.deliveryCommands.fetch[0], r.path("bin", "forge"));
    assert.equal(data.deliveryCommands.ship[0], r.path("bin", "forge"));
  }
});

test("Pilot is addressable on the configured host or the only installed host", async (t) => {
  for (const host of ["forge-dev", null]) {
    const r = runtime(t, host);
    r.put("ticket-T-3", whole("spec"));
    assert.deepEqual((await r.action("missions.show")).data.pilotTerminal, { machine: (host ?? "forge-local") + "-control", name: "agent" });
  }
});

test("briefs.push rejects missing folders, files, directory links and invalid set names before running forge", async (t) => {
  const host = "forge-dev", r = runtime(t);
  symlinkSync(r.path("bin"), r.path("linked-folder"));
  for (const folder of ["", r.path("absent"), r.path("settings.json"), r.path("linked-folder"), null]) {
    assert.match((await r.action("briefs.push", { host, folder })).error?.message ?? "", /dossier/i);
  }
  for (const name of ["--host", "jeu/fichier", "Jeu", null]) {
    assert.match((await r.action("briefs.push", { host, folder: r.path("bin"), name })).error?.message ?? "", /nom/i);
  }
  mkdirSync(r.path("Mes notes"));
  assert.equal((await r.action("briefs.push", { host, folder: r.path("Mes notes") })).error?.code, "invalid_brief_set_name");
  assert.deepEqual(r.forgeCalls(), []);
});

test("the detail of a ticket says what it waits for as its list does", async (t) => {
  const r = runtime(t);
  const since = "2026-12-01T09:00:00.000Z";
  r.put("tickets", { version: 1, problems: [], tickets: [{ ...line("T-3", "spec"), awaits: "spec-approval", waitingSince: since }] });
  r.put("ticket-T-3", { ...whole("spec"), awaits: "spec-approval", waitingSince: since });
  const { data: [listed] } = await r.action("issues.list", {});
  const { data: shown } = await r.action("issues.show", { key: "T-3" });
  assert.deepEqual([listed.waits, listed.waitingSince], ["spec-approval", since]);
  assert.deepEqual([shown.waits, shown.waitingSince], ["spec-approval", since]);
  // A request tied to no sub-task is not a developer's: the detail counts as the list.
  r.put("tickets", { version: 1, problems: [], tickets: [line("T-3", "spec")] });
  const quiet = whole("spec");
  r.put("ticket-T-3", { ...quiet, requests: [{ id: "r1", subtask: null, question: "?", answer: null, at: since }] });
  const again = await r.action("issues.show", { key: "T-3" });
  assert.equal(again.data?.key, "T-3", JSON.stringify(again)); // read, not an error
  assert.deepEqual([again.data.waits, (await r.action("issues.list", {})).data[0].waits], [undefined, undefined]);
});

test("control-unreachable on a write is an outcome in doubt; on a read it stays a host that does not answer", async (t) => {
  const r = runtime(t);
  r.put("ticket.retry", refusal("control-unreachable"));
  const write = await r.action("tickets.retry", { issueKey: "T-3" });
  assert.equal(write.error.code, "outcome_unknown");
  assert.match(write.error.message, /ne répond pas/);
  r.put("tickets.list", refusal("control-unreachable"));
  const read = await r.action("issues.list", {});
  assert.equal(read.error.code, "failed");
  assert.match(read.error.message, /ne répond pas/);
});

test("a refusal of an agents setting keeps the host's reason", async (t) => {
  const r = runtime(t);
  r.put("agents.write", refusal("usage", "profile: effort must be null or, for codex, one of low, medium, high, xhigh"));
  const reply = await r.action("agents.set", { target: "T-3/qa", profile: { agent: "codex", model: null, effort: "max" } });
  assert.match(reply.error.message, /effort must be null or, for codex/);
});

// Règle 5 : le geste de la console envoie ticket.priority pour le ticket et l'hôte choisis ; une valeur hors bornes n'envoie rien.
test("priority sends ticket.priority once for the selected ticket and host; a value outside 0 to 4 sends nothing", async (t) => {
  const r = runtime(t, ["forge-local", "forge-dev"]);
  assert.deepEqual(await r.action("tickets.priority", { issueKey: "T-7", host: "forge-dev", priority: 2 }), { data: null });
  assert.deepEqual(r.calls().map((c) => [c.host, c.verb, c.params]), [["forge-dev", "ticket.priority", { id: "T-7", priority: 2 }]]);
  assert.ok((await r.action("tickets.priority", { issueKey: "T-7", host: "forge-dev", priority: 5 })).error);
  assert.equal(r.calls().length, 1);
});

test("a ticket replaced on its base: the page's model says what each sub-task waits for, and where the replacement stands", async (t) => {
  const r = runtime(t);
  r.put("ticket-T-3", whole("dev", { mission: { spec: "Texte", answers: null, split: "…" }, subtasks: [
    subtask("T-3.1", "done", { reason: "rebase" }), subtask("T-3.2", "ready", { reason: "rebase" }), subtask("T-3.3", "done"),
  ] }));
  const { data } = await r.action("missions.show");
  assert.deepEqual(data.plan.tickets.map((x: any) => [x.id, x.waits]), [["T-3.1", undefined], ["T-3.2", "replace-waiting"], ["T-3.3", "to-replace"]]);
  assert.deepEqual(data.replacement, { state: "waiting-executor", current: "T-3.2", done: ["T-3.1"], next: ["T-3.3"], waitsForExecutor: true });
  // The same reading without a replacement under way says nothing of it (a host from before sends no reason at all).
  r.put("ticket-T-3", whole("dev", { mission: { spec: "Texte", answers: null, split: "…" }, subtasks: [subtask("T-3.1", "done"), subtask("T-3.2", "ready", { reason: null })] }));
  const plain = (await r.action("missions.show")).data;
  assert.equal(plain.replacement, undefined);
});

test("the engine strips invisible and control characters from a ticket's title before the screen sees it (the screen cleans nothing)", async () => {
  const { issueOf } = await import("../console/engine/from-runtime.ts");
  assert.equal(issueOf({ id: "T-1", title: "Un​ ti‮tre\u0007", status: "in-dev", problems: [] } as any).title, "Un titre");
});

// ---------------------------------------------------------------- the notebook (T-113)

const ENTRY = { id: "qa-1-0", ticket: "T-1", event: "1", at: "2026-12-20T10:00:00.000Z", kind: "idea", files: ["a.ts"], title: "An idea", text: "Detail.", urgent: false, author: "qa" };
const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });

test("a host without the notebook capability says to update it, and the notebook is not asked", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["ticket.merged"]));
  r.put("notebook.read", { entries: [ENTRY], truncated: false });
  const said = (await r.action("notebook.read", {})).error;
  assert.equal(said.code, "host_outdated");
  assert.match(said.message, /forge update --host/);
  assert.equal(r.calls().filter((c) => c.verb === "notebook.read").length, 0);
});

test("the notebook reaches the screen urgent first then the most recent, its agent texts cleaned and bounded", async (t) => {
  const r = runtime(t);
  r.put("hello", hello(["notebook.read"]));
  const old = { ...ENTRY, id: "qa-0-0", at: "2026-12-19T10:00:00.000Z" };
  const hole = { ...ENTRY, id: "qa-2-0", at: "2026-12-18T10:00:00.000Z", kind: "vulnerability", urgent: true, title: "Old\u200B hole\u202E\nhere\u001b[2J", text: "line one\r\nline\u0007 two\u200B" + "x".repeat(9000), files: Array.from({ length: 12 }, (_, i) => `f${i}\u001b.ts`) };
  r.put("notebook.read", { entries: [ENTRY, old, hole], truncated: true });
  const { data } = await r.action("notebook.read", {});
  assert.deepEqual(data.entries.map((e: any) => e.id), ["qa-2-0", "qa-1-0", "qa-0-0"]);
  assert.equal(data.truncated, true);
  const shown = data.entries[0];
  assert.equal(shown.title, "Old hole here[2J");
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u200B\u202E]/.test(shown.text), "no control or invisible character in the text");
  assert.ok(shown.text.startsWith("line one\nline two") && shown.text.length <= 8192);
  assert.equal(shown.files.length, 10);
  assert.ok(shown.files.every((f: string) => !f.includes("\u001b")));
});
}); // describe
