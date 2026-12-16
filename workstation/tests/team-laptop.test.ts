import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { cmdTeamLaptop } from "../src/commands/team/index.ts";
import { remoteAttachForwarding } from "../src/services/host/remote.ts";
import { viaCommand } from "../src/services/herdr/machines.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { HC_MIN_VERSION } from "../src/services/herdr/hc.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "node:test";
import { requests, rpcAnswers } from "../../tests/lib/fake-rpc.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "forge-team-laptop-"));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  saveHost(host("forge-local"));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const host = (name: string, kind: LaptopHost["kind"] = "remote"): LaptopHost => ({
  name, kind, address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
});
const HC: ExecRule = { match: "hc --version", stdout: `hc ${HC_MIN_VERSION}\n` };

test("assign forwards the instruction as stdin, with the host's own command and no agent forwarding", async () => {
  const ctx = fakeContext({ rules: [{ match: "'forge-host' 'team' 'assign'", stdout: "Assigned T-3.1 to agent-executor-1 (web, from origin/main).\n" }] });
  const code = await cmdTeamLaptop(ctx, ["assign", "agent-executor-1", "T-3.1"], { stdin: async () => "X" });
  assert.equal(code, 0);
  assert.deepEqual(ctx.calls[0], ["ssh", "-o", "BatchMode=yes", "-o", "ForwardAgent=no", "forge-local", "--",
    "'forge-host' 'team' 'assign' 'agent-executor-1' 'T-3.1'"]);
  assert.equal(ctx.execOptions[0]?.input, "X");
});

test("assign relays --repository and --base", async () => {
  const ctx = fakeContext({ rules: [{ match: "'forge-host' 'team' 'assign'", stdout: "ok\n" }] });
  await cmdTeamLaptop(ctx, ["assign", "agent-executor-1", "T-3.2"], { stdin: async () => "X", repository: "api", base: "agent/T-3.1" });
  assert.equal(ctx.calls[0].at(-1), "'forge-host' 'team' 'assign' 'agent-executor-1' 'T-3.2' '--repository' 'api' '--base' 'agent/T-3.1'");
});

test("up checks hc, converges with the agent forwarded, then registers the machines of every declared container", async () => {
  const rows = JSON.stringify({ members: [{ name: "agent-control" }, { name: "agent-executor-1" }] });
  const ctx = fakeContext({ rules: [
    HC, { match: "'forge-host' 'team' 'status' '--json'", stdout: rows },
    { match: "hc machine ls --json", stdout: JSON.stringify({ machines: [] }) },
  ] });
  assert.equal(await cmdTeamLaptop(ctx, ["up"]), 0);
  // Hors de la connexion partagée : une connexion maître ouverte sans agent ne
  // transmettrait pas l'agent à cette session.
  assert.deepEqual(ctx.attachCalls[0].argv,
    ["ssh", "-A", "-o", "ControlPath=none", "forge-local", "--", "'forge-host' 'team' 'converge'"]);
  const adds = ctx.calls.filter((c) => c[0] === "hc" && c[2] === "add");
  assert.deepEqual(adds.map((c) => c[4]), ["forge-local-control", "forge-local-executor-1"]);
  assert.equal(adds[0][6], viaCommand("forge-local", "agent-control"));
});

test("up on a project host registers one machine per member, from the project's status rows", async () => {
  const rows = JSON.stringify({ members: ["agent-control", "agent-executor-1", "agent-executor-2"].map((name) =>
    ({ name, kind: name === "agent-control" ? "control" : "executor", present: true, mission: null, session: "none" })) });
  const ctx = fakeContext({ rules: [
    HC, { match: "'forge-host' 'team' 'status' '--json'", stdout: rows },
    { match: "hc machine ls --json", stdout: JSON.stringify({ machines: [] }) },
  ] });
  assert.equal(await cmdTeamLaptop(ctx, ["up"]), 0);
  const adds = ctx.calls.filter((c) => c[0] === "hc" && c[2] === "add");
  assert.deepEqual(adds.map((c) => c[4]), ["forge-local-control", "forge-local-executor-1", "forge-local-executor-2"]);
});

test("a Mac whose hc is not the pinned version converges nothing", async () => {
  const ctx = fakeContext({ rules: [{ match: "hc --version", stdout: "hc 0.1.20\n" }] });
  await assert.rejects(() => cmdTeamLaptop(ctx, ["up"]), /hc 0\.1\.21/);
  assert.deepEqual(ctx.attachCalls, []);
});

test("a cloud host never gets the forwarded agent", () => {
  assert.throws(() => remoteAttachForwarding(fakeContext(), host("forge-dev", "cloud"), ["forge", "team", "sync", "web"]), /cloud host/);
});

// Le même `forge team status --json`, avant puis après la convergence de l'hôte.
// Le nouvel objet de l'hôte, ou le tableau d'un hôte plus ancien (`asArray`).
function upContext(before: unknown[], after: unknown[], machines: unknown[], asArray = false) {
  const base = fakeContext({ rules: [HC, { match: "hc machine ls --json", stdout: JSON.stringify({ machines }) }] });
  let statuses = 0;
  const ctx = { ...base, exec: async (argv: string[], o?: Parameters<typeof base.exec>[1]) => argv.join(" ").includes("'team' 'status' '--json'")
    ? { code: 0, stderr: "", stdout: JSON.stringify(((rows) => asArray ? rows : { members: rows })(statuses++ === 0 ? before : after)) } : base.exec(argv, o) };
  return { base, ctx };
}
const row = (name: string, present: boolean) => ({ name, present });
const machine = (container: string, extra: Record<string, unknown> = {}) =>
  ({ name: `forge-local-${container.replace(/^agent-/, "")}`, target: viaCommand("forge-local", container), ...extra });
const REBUILT = { state: "unreachable", why: 'a different core answers there ("abc")' };

test("up replaces the machine of a container it has just created", async () => {
  const { base, ctx } = upContext(
    [row("agent-executor-1", false), row("agent-executor-2", true)],
    [row("agent-executor-1", true), row("agent-executor-2", true)],
    [machine("agent-executor-1", REBUILT), machine("agent-executor-2")]);
  assert.equal(await cmdTeamLaptop(ctx, ["up"]), 0);
  const hc = base.calls.filter((c) => c[0] === "hc" && c[1] === "machine" && c[2] !== "ls").map((c) => c.slice(0, 5).join(" "));
  assert.deepEqual(hc, ["hc machine rm forge-local-executor-1", "hc machine add --name forge-local-executor-1"]);
});

test("up never re-pins a machine whose container it did not recreate", async () => {
  const both = [row("agent-executor-1", true)];
  const { base, ctx } = upContext(both, both, [machine("agent-executor-1", REBUILT)]);
  assert.equal(await cmdTeamLaptop(ctx, ["up"]), 0);
  assert.deepEqual(base.calls.filter((c) => c[0] === "hc" && c[1] === "machine" && c[2] !== "ls"), []);
});

test("up assumes nothing about what converge created when the host cannot say (no `present`)", async () => {
  const old = [{ name: "agent-executor-1" }];
  const { base, ctx } = upContext(old, old, [machine("agent-executor-1")], true);
  await cmdTeamLaptop(ctx, ["up"]);
  assert.deepEqual(base.calls.filter((c) => c[0] === "hc" && c[1] === "machine" && c[2] !== "ls"), []);
});

test("status relays --json and --quick to the host's own command", async () => {
  const ctx = fakeContext({ rules: [{ match: "'forge-host' 'team' 'status'", stdout: "{}\n" }] });
  assert.equal(await cmdTeamLaptop(ctx, ["status"], { json: true, quick: true }), 0);
  assert.ok(String(ctx.calls[0].at(-1)).endsWith("'forge-host' 'team' 'status' '--json' '--quick'"), ctx.calls[0].join(" "));
});

// `forge team summary --json` : une ligne de JSON, un hôte injoignable est une entrée en erreur.
test("summary answers one line of JSON for every installed host; an unreachable one has its error and empty counts", async () => {
  saveHost({ ...host("forge-local"), done: ["setup"] });
  saveHost({ ...host("forge-two"), done: ["setup"] });
  const mission = { kind: "dev", ticket: "T-1", subtask: "T-1.1", repository: "web", branch: "agent/T-1.1", base: "origin/main" };
  const status = { members: [
    { name: "agent-control", kind: "control", present: true, mission: null, session: "none", orchestrator: "act\u001bive" },
    { name: "agent-executor-1", kind: "executor", present: true, mission, session: "working" },
    { name: "agent-executor-2", kind: "executor", present: true, mission, session: "idle" },
    { name: "agent-executor-3", kind: "executor", present: true, mission: null, session: "none" },
    { name: "agent-executor-4", kind: "executor", present: false, mission: null, session: "none" },
  ] };
  const ctx = fakeContext({ rules: [
    { match: "forge-local -- ", stdout: JSON.stringify(status) },
    { match: "forge-two -- ", code: 255, stderr: "ssh: connect to host: Connection refused\n" },
  ] });
  assert.equal(await cmdTeamLaptop(ctx, ["summary"], { json: true }), 0);
  assert.equal(ctx.out_lines.length, 1);
  const report = JSON.parse(ctx.out_lines[0]);
  assert.deepEqual(report.hosts[0], { host: "forge-local", executors: { working: 1, idle: 1, free: 1 }, orchestrator: "active", error: null });
  assert.equal(report.hosts[1].error, "ssh: connect to host: Connection refused");
  assert.deepEqual(report.hosts[1].executors, { working: 0, idle: 0, free: 0 });
  assert.ok(ctx.execOptions.every((o) => o?.timeoutMs === 20000));
});

// forge init's team step (relecture finale) : prête quand chaque container est
// là, l'orchestrateur actif, et chaque machine dans Herdr App.
import { teamReady } from "../src/commands/team/up.ts";
import { forgeCommand } from "../src/services/install/paths.ts";
import { shellQuote } from "../../shared/src/safe-text/shell.ts";

test("teamReady needs every container present, the orchestrator active and each Herdr App machine", async () => {
  const host = { name: "forge-local", kind: "remote" as const, address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public" as const, done: [] };
  const status = (orchestrator: string) => JSON.stringify({ members: [
    { name: "agent-control", kind: "control", present: true, orchestrator },
    { name: "agent-executor-1", kind: "executor", present: true },
  ] });
  const machine = (c: string) => ({ name: `forge-local-${c.replace(/^agent-/, "")}`, target: `${shellQuote(forgeCommand())} hc-via forge-local ${c}`, state: "ok" });
  const ls = (names: string[]) => ({ match: "hc machine ls --json", stdout: JSON.stringify({ machines: names.map(machine) }) });
  const ready = (o: string, names: string[]) => teamReady(fakeContext({ rules: [{ match: "'status'", stdout: status(o) }, ls(names)] }), host);
  assert.equal(await ready("active", ["agent-control", "agent-executor-1"]), true);
  assert.equal(await ready("active", ["agent-control"]), false);
  assert.equal(await ready("inactive", ["agent-control", "agent-executor-1"]), false);
});

test("status --json relays the host's diagnostic as the one diagnostic line at the end of stderr", async () => {
  const { runWithDiagnostic } = await import("../src/ui/diagnostic.ts");
  const said = "agent-control is not running: forge team up";
  const diagnostic = JSON.stringify({ version: 1, error: { code: "unreachable", message: said } });
  const ctx = fakeContext({ rules: [{ match: "'forge-host' 'team' 'status' '--json'", code: 2, stderr: `${said}\n${diagnostic}\n` }] });
  assert.equal(await runWithDiagnostic(ctx, true, (c) => cmdTeamLaptop(c, ["status"], { json: true })), 2);
  const lines = ctx.err_lines.join("\n").split("\n");
  const diagnostics = lines.filter((l) => l.startsWith("{"));
  assert.deepEqual(diagnostics, [diagnostic], lines.join("\n"));
  assert.equal(lines.at(-1), diagnostic);
});

// #333, raison 4: forge team remove asks here; a no or no answer reaches nothing on the host, a yes sends the host's
// command with --force (the host still refuses an executor with a mission).
test("remove asks first: a no sends nothing, a yes sends the host's remove with --force", async () => {
  for (const answer of [false, null]) {
    const ctx = fakeContext({ answers: [answer] });
    assert.equal(await cmdTeamLaptop(ctx, ["remove", "agent-executor-2"]), 1);
    assert.equal(ctx.calls.length, 0);
  }
  const ctx = fakeContext({ answers: [true], rules: [{ match: "'forge-host' 'team' 'remove'", stdout: "Removed agent-executor-2.\n" }] });
  assert.equal(await cmdTeamLaptop(ctx, ["remove", "agent-executor-2"]), 0);
  assert.equal(ctx.calls[0].at(-1), "'forge-host' 'team' 'remove' 'agent-executor-2' '--force'");
});

// forge team abandon (T-19.2): irreversible, so it reads what the clone carries, asks, and only a yes sends
// executor.abandon, with the tip it showed.
const SEEN = { executor: "agent-executor-1", repository: "web", branch: "agent/T-1.1", tip: "a".repeat(40), commits: 3, behind: 1, onBranch: true, dirty: 0, marked: false, held: null };
const abandonCtx = (answers: (boolean | null)[], seen: object = SEEN) => fakeContext({
  answers, rules: [rpcAnswers("executor.branch", seen), rpcAnswers("executor.abandon", { ...SEEN, abandoned: 3 })],
});
const abandonVerbs = (ctx: ReturnType<typeof fakeContext>) => requests(ctx).map((r) => r.verb);

test("abandon asks before it acts: a no, or no terminal, sends nothing but the read; a yes sends the tip it showed", async () => {
  const no = abandonCtx([false]);
  assert.equal(await cmdTeamLaptop(no, ["abandon", "agent-executor-1", "agent/T-1.1"], { repository: "web" }), 1);
  assert.deepEqual(abandonVerbs(no), ["executor.branch"]);
  const none = abandonCtx([null]);
  assert.equal(await cmdTeamLaptop(none, ["abandon", "agent-executor-1", "agent/T-1.1"], { repository: "web" }), 1);
  assert.deepEqual(abandonVerbs(none), ["executor.branch"]);
  const yes = abandonCtx([true]);
  assert.equal(await cmdTeamLaptop(yes, ["abandon", "agent-executor-1", "agent/T-1.1"], { repository: "web" }), 0);
  assert.deepEqual(requests(yes)[1], { v: 1, verb: "executor.abandon", params: { executor: "agent-executor-1", repository: "web", branch: "agent/T-1.1", tip: SEEN.tip } });
});

test("abandon never asks about an executor that holds a mission, or a branch with nothing to drop", async () => {
  const held = abandonCtx([true], { ...SEEN, held: "T-1.1" });
  await assert.rejects(() => cmdTeamLaptop(held, ["abandon", "agent-executor-1", "agent/T-1.1"], { repository: "web" }), /holds T-1.1/);
  assert.deepEqual(abandonVerbs(held), ["executor.branch"]);
  const nothing = abandonCtx([true], { ...SEEN, commits: 0 });
  assert.equal(await cmdTeamLaptop(nothing, ["abandon", "agent-executor-1", "agent/T-1.1"], { repository: "web" }), 1);
  assert.deepEqual(abandonVerbs(nothing), ["executor.branch"]);
});
