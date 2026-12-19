// forge init (spec first-install, §6.3) : chaque étape lit d'abord si elle est
// faite. Toutes les étapes sont fausses ici : on vérifie l'enchaînement, la
// reprise, et la dernière question.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "./lib/fake-context.ts";
import { ForgeError } from "../shared/src/system/context.ts";
import { cmdInit, type InitDeps } from "../workstation/src/commands/machine/init.ts";
import type { Prerequisite } from "../workstation/src/services/install/prereqs.ts";
import { loadHosts, saveHost, type LaptopHost } from "../workstation/src/services/host/state.ts";
import { readAgentChoice, writeAgentChoice } from "../workstation/src/services/config/agent-choice.ts";
import { agentChoicePath } from "../workstation/src/services/install/paths.ts";
import type { EmbeddedNodeState } from "../workstation/src/services/install/embedded-node.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let dir: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-init-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
  // Un choix d'agent déjà stocké : les tests existants ne posent pas la question.
  writeAgentChoice("claude");
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const GIB = 2 ** 30;
const tool = (id: string, state: Prerequisite["state"] = "present"): Prerequisite =>
  ({ id, label: id, state, found: null, needs: null, required: true, brew: null, manual: `install ${id}` });
const LOCAL: LaptopHost = {
  name: "forge-local", kind: "lima", address: "127.0.0.1", port: 60022, user: "forge", admin: "me",
  adminKey: "/k", exposure: "local", done: ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"],
};

// Une machine qui avance à mesure que les fausses étapes tournent.
function world(over: Partial<{ tools: Prerequisite[]; installFails: boolean; vmBytes: number | null; herdrApp: string | null; agentsToWrite: string[]; node: EmbeddedNodeState; screen: boolean }> = {}) {
  const ran: string[] = [];
  const state = { vm: over.vmBytes ?? null as number | null, node: over.node ?? { state: "present", found: "v24.24.0" } as EmbeddedNodeState, project: false, team: false, brief: null as string | null, pilot: [] as (string | null)[], console: false, agent: null as string | null };
  const deps: InitDeps = {
    machine: () => ({ memoryBytes: 32 * GIB, cpus: 10 }),
    embeddedNode: async () => state.node,
    ensureEmbeddedNode: async () => { ran.push("node"); state.node = { state: "present", found: "v24.24.0" }; return "v24.24.0" },
    prerequisites: async (_c, _k, _p, agent) => { state.agent = agent; return over.tools ?? [tool("git"), tool("lima")]; },
    installMissing: async (_c, list) => { ran.push("tools"); return list; },
    limaVm: async () => (state.vm === null ? null : { memoryBytes: state.vm, cpus: 4 }),
    resizeVm: async (_c, size) => { ran.push(`resize ${size.memoryGiB}`); state.vm = size.memoryGiB * GIB; },
    install: async (_c, opts) => {
      ran.push(`install ${opts.lima?.size ? `${opts.lima.size.memoryGiB}GiB` : "-"}`);
      if (over.installFails) throw new ForgeError("limactl create failed\nThe VM step failed: run forge install to resume there.");
      state.vm ??= (opts.lima?.size?.memoryGiB ?? 6) * GIB;
      saveHost(LOCAL);
      return 0;
    },
    hasProject: async () => state.project,
    projectSize: async () => null,
    project: async (_c, opts) => { ran.push(`project ${opts.size ? opts.size.executors : "-"}`); state.project = true; return 0; },
    teamReady: async () => state.team,
    teamUp: async () => { ran.push("team"); state.team = true; return 0; },
    agentsToWrite: async () => (over.agentsToWrite ?? []) as never,
    agentsWrite: async (_c, _h, role, profile) => { ran.push(`agents ${role} ${profile.agent}${profile.model ? ` ${profile.model}` : ""}`); },
    briefsPush: async () => { ran.push("push"); return 0; },
    pilot: async (_c, _h, brief) => { ran.push(`pilot ${brief ?? "-"}`); state.pilot.push(brief ?? null); return 0; },
    typeText: async () => "",
    consoleReady: () => state.console,
    herdrApp: () => (over.herdrApp === undefined ? "/Applications/Herdr.app" : over.herdrApp),
    setUpConsole: async (_c, source) => { ran.push(`console ${source}`); state.console = true; },
    openConsole: () => { ran.push("open console"); return "/c/console.log"; },
    hasScreen: () => over.screen ?? true,
  };
  return { ran, state, deps };
}

test("a first run goes through the seven steps in order", async () => {
  const { ran, deps } = world();
  // A VM on this machine, the first size line, keep its size.
  const ctx = fakeContext({ answers: [1, 1, 1] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.deepEqual(ran, ["install 8GiB", "project 1", "team", "pilot -"]);
});

test("a missing embedded Node is posed first, before the tools, after a yes; --json shows it not done", async () => {
  const { ran, deps } = world({ node: { state: "missing", found: null } });
  // Yes to the Node, a VM on this machine, the first size line, keep its size.
  const ctx = fakeContext({ answers: [1, 1, 1, 1] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.equal(ran[0], "node");
  assert.match(ctx.out_lines.join("\n"), /Node: embedded v24\.24\.0 in node\/bin\/node/);
  const j = world({ node: { state: "missing", found: null } });
  const json = fakeContext({ answers: [] });
  await cmdInit(json, { json: true, deps: j.deps, platform: "darwin" });
  assert.equal(JSON.parse(json.out_lines.at(-1)!).steps[0].id, "node");
  assert.equal(JSON.parse(json.out_lines.at(-1)!).steps[0].done, false);
});

// Le Node embarqué est proposé, pas imposé : un non continue avec celui du PATH
// quand il convient (24+), sinon l'init s'arrête là.
test("a no to the embedded Node continues with the PATH's node when it is 24+, stops under", async () => {
  const ok = world({ node: { state: "missing", found: null } });
  const ctx = fakeContext({ answers: [2, 1, 1, 1], rules: [{ match: "node -v", stdout: "v24.24.0\n" }] });
  assert.equal(await cmdInit(ctx, { tty: true, deps: ok.deps, platform: "darwin" }), 0);
  assert.deepEqual(ok.ran[0], "install 8GiB");
  assert.match(ctx.out_lines.join("\n"), /not embedded; the PATH's node v24\.24\.0 runs forge/);
  const ko = world({ node: { state: "missing", found: null } });
  const ctx2 = fakeContext({ answers: [2], rules: [{ match: "node -v", code: 1, stderr: "not found" }] });
  assert.equal(await cmdInit(ctx2, { tty: true, deps: ko.deps, platform: "darwin" }), 1);
  assert.deepEqual(ko.ran, []);
  assert.match(ctx2.err_lines.join("\n"), /stops at the Node/);
});

test("a second run prints the steps already done and asks nothing but the last question", async () => {
  const { ran, deps, state } = world({ vmBytes: 8 * GIB });
  saveHost(LOCAL);
  state.project = true;
  state.team = true;
  state.console = true;
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  const done = ctx.out_lines.filter((l) => /: already done \(/.test(l));
  assert.equal(done.length, 9, ctx.out_lines.join("\n"));
  assert.deepEqual(ran, ["pilot -", "open console"]);
  assert.equal(ctx.err_lines.filter((l) => l.includes("> [")).length, 0, ctx.err_lines.join("\n"));
});

test("a failed install stops there with the resume command; the next run starts at the install", async () => {
  const first = world({ installFails: true });
  const ctx = fakeContext({ answers: [1, 1, 1] });
  await assert.rejects(cmdInit(ctx, { tty: true, deps: first.deps, platform: "darwin" }), /run forge init again/);
  assert.deepEqual(first.ran, ["install 8GiB"]);
  // The same machine, the install working now: the size is asked again (no VM yet), then install.
  const second = world();
  const again = fakeContext({ answers: [1, 1, 1] });
  assert.equal(await cmdInit(again, { tty: true, deps: second.deps, platform: "darwin" }), 0);
  assert.equal(second.ran[0], "install 8GiB");
});

test("a required tool still missing stops at the tools", async () => {
  const { ran, deps } = world({ tools: [tool("git", "missing"), tool("lima")] });
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 1);
  assert.deepEqual(ran, ["tools"]);
  assert.match(ctx.err_lines.join("\n"), /git still missing/);
});

// Before the machine is chosen, Lima is needed only for a VM on this machine.
test("a missing Lima does not stop the tools; choosing a VM on this machine then stops with what to install", async () => {
  const { ran, deps } = world({ tools: [tool("git"), tool("lima", "missing")] });
  const ctx = fakeContext({ answers: [1] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 1);
  assert.deepEqual(ran, []);
  assert.match(ctx.err_lines.join("\n"), /needs Lima/);
});

test("an existing VM smaller than the line chosen is resized after a yes", async () => {
  const { ran, deps } = world({ vmBytes: 4 * GIB });
  saveHost({ ...LOCAL, done: ["vm"] });
  // The first size line, keep it, resize yes.
  const ctx = fakeContext({ answers: [1, 1, 1] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.equal(ran[0], "resize 8");
  assert.match(ctx.err_lines.join("\n"), /Resize forge-local to 8 GiB\?/);
});

test("a typed answer is written as first-brief.md, pushed, and named to the Pilot; an existing one is never overwritten", async () => {
  const { ran, deps, state } = world({ vmBytes: 8 * GIB });
  const folder = join(dir, "briefs");
  mkdirSync(folder);
  writeFileSync(join(folder, "first-brief.md"), "mine\n");
  saveHost({ ...LOCAL, briefs: { folder, set: "product" } });
  state.project = true;
  state.team = true;
  deps.typeText = async () => "A shop for second-hand bikes.\n";
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.equal(readFileSync(join(folder, "first-brief.md"), "utf8"), "mine\n");
  assert.equal(readFileSync(join(folder, "first-brief-2.md"), "utf8"), "A shop for second-hand bikes.\n");
  assert.deepEqual(ran, ["push", "pilot product/first-brief-2.md"]);
});

test("--json prints the steps and asks nothing, runs nothing", async () => {
  const { ran, deps } = world();
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { json: true, deps, platform: "darwin" }), 0);
  const r = JSON.parse(ctx.out_lines.at(-1)!);
  assert.equal(r.version, 1);
  assert.deepEqual(r.steps.map((s: { id: string }) => s.id), ["node", "tools", "machine", "size", "install", "project", "team", "agents", "console", "brief"]);
  assert.equal(r.steps[0].done, true);
  assert.equal(r.steps[2].done, false);
  assert.deepEqual(ran, []);
  assert.equal(ctx.err_lines.filter((l) => l.includes("> ")).length, 0);
  assert.ok(!existsSync(join(process.env.FORGE_HOME!, "never")));
  assert.equal(loadHosts().length, 0);
});

test("without a terminal it prints the steps as --json does", async () => {
  const { ran, deps } = world();
  const ctx = fakeContext({ answers: [], tty: false });
  assert.equal(await cmdInit(ctx, { tty: false, deps, platform: "darwin" }), 0);
  assert.equal(JSON.parse(ctx.out_lines.at(-1)!).version, 1);
  assert.deepEqual(ran, []);
});

// Relecture finale : le projet n'est fait que quand l'hôte lit chacun de ses dépôts.
import { projectReady } from "../workstation/src/commands/machine/init.ts";

test("projectReady needs a project whose every repository the host has read", async () => {
  const reply = (read: Record<string, boolean>, project: unknown = { repositories: {} }) =>
    fakeContext({ rules: [{ match: "'project-read'", stdout: `${JSON.stringify({ version: 1, project, read })}\n` }] });
  assert.equal(await projectReady(reply({ web: true, app: true }), LOCAL), true);
  assert.equal(await projectReady(reply({ web: true, app: false }), LOCAL), false);
  assert.equal(await projectReady(reply({}, null), LOCAL), false);
});

// Relecture du mainteneur (#234, point 1) : la taille est faite quand la VM
// tient le minimum (son système, le contrôle, un exécuteur de 2 GiB), ou que
// l'hôte a déjà un projet ; les deux lectures disent la même chose.
test("a VM that holds the minimum is a size already done, at a terminal as in --json", async () => {
  const { ran, deps, state } = world({ vmBytes: 6 * GIB });
  saveHost(LOCAL);
  state.project = true;
  state.team = true;
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.match(ctx.out_lines.join("\n"), /Size: already done/);
  assert.deepEqual(ran, ["pilot -"]);
  const json = fakeContext({ answers: [] });
  await cmdInit(json, { json: true, deps, platform: "darwin" });
  assert.equal(JSON.parse(json.out_lines.at(-1)!).steps[3].done, true);
});

test("a VM under the minimum is a size to do, unless the host already has a project", async () => {
  const small = world({ vmBytes: 4 * GIB });
  saveHost({ ...LOCAL, done: ["vm"] });
  const json = fakeContext({ answers: [] });
  await cmdInit(json, { json: true, deps: small.deps, platform: "darwin" });
  assert.equal(JSON.parse(json.out_lines.at(-1)!).steps[3].done, false);
  const withProject = world({ vmBytes: 4 * GIB });
  saveHost(LOCAL);
  withProject.state.project = true;
  withProject.state.team = true;
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { tty: true, deps: withProject.deps, platform: "darwin" }), 0);
  assert.match(ctx.out_lines.join("\n"), /Size: already done/);
  const j2 = fakeContext({ answers: [] });
  await cmdInit(j2, { json: true, deps: withProject.deps, platform: "darwin" });
  assert.equal(JSON.parse(j2.out_lines.at(-1)!).steps[3].done, true);
});

// Point 6 : un Pilote qui tourne déjà (code 3) n'est pas une erreur pour forge
// init : le message de l'hôte n'est pas montré.
import { startPilot } from "../workstation/src/commands/machine/init.ts";

test("forge init's Pilot step hides the host's running-session message, and shows the rest", async () => {
  const running = fakeContext({ rules: [{ match: "'forge-host' 'pilot'", code: 3, stderr: "The Pilot's session is running: name a ticket (forge pilot <ticket>), or start a new session with --fresh.\n" }] });
  assert.equal(await startPilot(running, LOCAL, undefined), 0);
  assert.doesNotMatch([...running.out_lines, ...running.err_lines].join("\n"), /name a ticket/);
  const started = fakeContext({ rules: [{ match: "'forge-host' 'pilot'", stdout: "Started the Pilot's session: talk to it.\n" }] });
  assert.equal(await startPilot(started, LOCAL, "product/a.md"), 0);
  assert.match(started.out_lines.join("\n"), /Started the Pilot's session/);
  assert.ok(started.calls.some((c) => c.join(" ").includes("'--brief' 'product/a.md'")));
  const failed = fakeContext({ rules: [{ match: "'forge-host' 'pilot'", code: 1, stderr: "no project\n" }] });
  assert.equal(await startPilot(failed, LOCAL, undefined), 1);
  assert.match(failed.err_lines.join("\n"), /no project/);
});

// Recette #236 : une VM sous le plus petit forge ne tient aucune autre taille ;
// le refus d'agrandir ne conseille que l'agrandissement.
test("a VM under the smallest forge, its resize refused, is told that only a resize fits", async () => {
  const { deps } = world({ vmBytes: 4 * GIB });
  saveHost({ ...LOCAL, done: ["vm"] });
  const ctx = fakeContext({ answers: [1, 1, 2] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 1);
  const said = ctx.err_lines.at(-1)!;
  assert.match(said, /less than the smallest forge VM/);
  assert.doesNotMatch(said, /another size/);
});

// #235 : sur un hôte distant qui a un projet, la taille est « already done »,
// avec celle du projet.
test("on a remote host with a project, the size step is already done, with the project's size", async () => {
  const { deps, state } = world();
  const REMOTE: LaptopHost = { ...LOCAL, name: "forge-acme", kind: "remote", address: "203.0.113.10", port: 22, done: ["vm", "inventory", "playbook", "ssh", "identity", "claude", "setup", "image"] };
  saveHost(REMOTE);
  state.project = true;
  state.team = true;
  deps.projectSize = async () => "2 executors of 4GiB, the control container 2GiB";
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { host: "forge-acme", tty: true, deps, platform: "linux" }), 0);
  assert.ok(ctx.out_lines.some((l) => l.startsWith("Size: already done (2 executors")), ctx.out_lines.join("\n"));
});

test("a ticketless opening with an expired deadline stops before SSH from init and pilot, and before any host action", async () => {
  const prior = process.env.FORGE_PILOT_DEADLINE_MS;
  process.env.FORGE_PILOT_DEADLINE_MS = "0";
  try {
    const { cmdPilotLaptop } = await import("../workstation/src/commands/pilot/open.ts");
    const { cmdPilot } = await import("../host/src/commands/pilot.ts");
    const ctx = fakeContext();
    saveHost(LOCAL);
    await assert.rejects(startPilot(ctx, LOCAL, "product/a.md"), /deadline/i);
    await assert.rejects(cmdPilotLaptop(ctx, [], { host: LOCAL.name, fresh: true }), /deadline/i);
    await assert.rejects(cmdPilot(ctx, [], { fresh: true }), /deadline/i);
    assert.deepEqual(ctx.calls, []);
  } finally {
    if (prior === undefined) delete process.env.FORGE_PILOT_DEADLINE_MS;
    else process.env.FORGE_PILOT_DEADLINE_MS = prior;
  }
});

// The console, on macOS: set up once after a yes, then opened on its layout.
test("forge init ends by setting up the console after a yes, then opens it on the Pilot without asking what to build; once set up, it only opens it", async () => {
  const { ran, deps, state } = world({ vmBytes: 8 * GIB });
  saveHost(LOCAL);
  state.project = true;
  state.team = true;
  const ctx = fakeContext({ answers: [1] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.deepEqual(ran, ["console /Applications/Herdr.app", "pilot -", "open console"]);
  assert.match(ctx.err_lines.join("\n"), /Set up the console/);
  assert.doesNotMatch(ctx.out_lines.join("\n"), /What do you want to build\?/);
  ran.length = 0;
  const again = fakeContext({ answers: [] });
  assert.equal(await cmdInit(again, { tty: true, deps, platform: "darwin" }), 0);
  assert.deepEqual(ran, ["pilot -", "open console"]);
  assert.match(again.out_lines.join("\n"), /Console: already done/);
});

// The console, on Linux: same flow, the herdr-app binary as the source.
test("forge init on Linux sets up the console from the herdr-app binary after a yes, then opens it on the Pilot", async () => {
  const { ran, deps, state } = world({ vmBytes: 8 * GIB, herdrApp: "/home/me/.local/bin/herdr-app" });
  saveHost(LOCAL);
  state.project = true;
  state.team = true;
  const ctx = fakeContext({ answers: [1] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "linux" }), 0);
  assert.deepEqual(ran, ["console /home/me/.local/bin/herdr-app", "pilot -", "open console"]);
  assert.match(ctx.err_lines.join("\n"), /Set up the console/);
  assert.doesNotMatch(ctx.out_lines.join("\n"), /What do you want to build\?/);
});

// Sans écran (SSH sur Linux) : la console n'est ni proposée ni ouverte, et le
// premier brief est demandé ici, comme sans console.
test("without a graphical session, forge init does not set up nor open the console and asks what to build", async () => {
  const withBriefs = { ...LOCAL, briefs: { folder: join(dir, "briefs"), set: "brief" } };
  const { ran, deps, state } = world({ vmBytes: 8 * GIB, screen: false });
  saveHost(withBriefs);
  state.project = true;
  state.team = true;
  state.console = true; // déjà préparée : elle n'est pas ouverte sans écran
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "linux" }), 0);
  assert.deepEqual(ran, ["pilot -"]);
  assert.match(ctx.out_lines.join("\n"), /No graphical session/);
  assert.match(ctx.out_lines.join("\n"), /What do you want to build\?/);
  // Console pas encore faite : pas proposée non plus sans écran.
  const fresh = world({ vmBytes: 8 * GIB, screen: false });
  saveHost(withBriefs);
  fresh.state.project = true;
  fresh.state.team = true;
  const ctx2 = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx2, { tty: true, deps: fresh.deps, platform: "linux" }), 0);
  assert.deepEqual(fresh.ran, ["pilot -"]);
  assert.doesNotMatch(ctx2.err_lines.join("\n"), /Set up the console/);
});

test("without Herdr App, or after a no, forge init sends to Herdr App and opens nothing", async () => {
  for (const [herdrApp, answers] of [[null, []], ["/Applications/Herdr.app", [2]]] as const) {
    const { ran, deps, state } = world({ vmBytes: 8 * GIB, herdrApp });
    saveHost(LOCAL);
    state.project = true;
    state.team = true;
    const ctx = fakeContext({ answers: [...answers] });
    assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
    assert.deepEqual(ran, ["pilot -"]);
  }
});

// --- Le choix de l'agent (spec 2026-12-14-opencode-first-init-design) ---

test("--agent validates, stores the choice, and drives the run; a re-run reads the stored choice", async () => {
  rmSync(agentChoicePath());
  const { deps, state } = world();
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { json: true, deps, platform: "darwin", agent: "opencode" }), 0);
  assert.equal(readAgentChoice(), "opencode");
  assert.equal(state.agent, "opencode");
  // Re-run without --agent, without a terminal: the stored choice is read, nothing asked.
  const again = world();
  const ctx2 = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx2, { json: true, deps: again.deps, platform: "darwin" }), 0);
  assert.equal(again.state.agent, "opencode");
  assert.equal(ctx2.err_lines.filter((l) => l.includes("> [")).length, 0);
});

test("--agent refuses an unknown kind", async () => {
  const { deps } = world();
  const ctx = fakeContext({ answers: [] });
  await assert.rejects(cmdInit(ctx, { json: true, deps, platform: "darwin", agent: "gemini" }), /--agent takes claude, codex or opencode/);
  assert.equal(readAgentChoice(), "claude"); // the beforeEach's stored choice, untouched
});

test("at a terminal with nothing stored, forge init asks which agent runs the forge once and stores the answer", async () => {
  rmSync(agentChoicePath());
  const { ran, deps, state } = world({ vmBytes: 8 * GIB });
  saveHost(LOCAL);
  state.project = true;
  state.team = true;
  state.console = true;
  const ctx = fakeContext({ answers: [3] }); // opencode
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.equal(readAgentChoice(), "opencode");
  assert.equal(state.agent, "opencode");
  assert.match(ctx.err_lines.join("\n"), /Which agent runs the forge\?/);
  assert.deepEqual(ran, ["pilot -", "open console"]);
});

// --- L'étape Agents (écriture de agents.json pour pilot/dev/qa) ---

test("the Agents step writes each role whose agent differs; for opencode the model is asked once", async () => {
  const { ran, deps, state } = world({ vmBytes: 8 * GIB, agentsToWrite: ["pilot", "dev", "qa"] });
  saveHost(LOCAL);
  state.project = true;
  state.team = true;
  state.console = true;
  writeAgentChoice("opencode");
  const ctx = fakeContext({ answers: ["mistral/devstral-2512"] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.deepEqual(ran.filter((r) => r.startsWith("agents ")), [
    "agents pilot opencode mistral/devstral-2512",
    "agents dev opencode mistral/devstral-2512",
    "agents qa opencode mistral/devstral-2512",
  ]);
  assert.match(ctx.out_lines.join("\n"), /Agents: pilot, dev, qa set to opencode \(mistral\/devstral-2512\)/);
});

test("an invalid OpenCode model is refused, an empty answer leaves the model null", async () => {
  const { ran, deps, state } = world({ vmBytes: 8 * GIB, agentsToWrite: ["dev"] });
  saveHost(LOCAL);
  state.project = true;
  state.team = true;
  state.console = true;
  writeAgentChoice("opencode");
  const ctx = fakeContext({ answers: ["devstral-2512", "", ] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.match(ctx.err_lines.join("\n"), /not provider\/model/);
  assert.deepEqual(ran.filter((r) => r.startsWith("agents ")), ["agents dev opencode"]);
});

test("a partial agents write is resumed: only the roles that still differ are written, no model question for claude", async () => {
  const { ran, deps, state } = world({ vmBytes: 8 * GIB, agentsToWrite: ["qa"] });
  saveHost(LOCAL);
  state.project = true;
  state.team = true;
  state.console = true;
  const ctx = fakeContext({ answers: [] });
  assert.equal(await cmdInit(ctx, { tty: true, deps, platform: "darwin" }), 0);
  assert.deepEqual(ran.filter((r) => r.startsWith("agents ")), ["agents qa claude"]);
  assert.equal(ctx.err_lines.filter((l) => l.includes("OpenCode model")).length, 0);
});

test("the agents step is done in --json when the three roles name the chosen agent, not done otherwise", async () => {
  const done = world({ agentsToWrite: [] });
  saveHost(LOCAL);
  done.state.project = true;
  done.state.team = true;
  const j1 = fakeContext({ answers: [] });
  await cmdInit(j1, { json: true, deps: done.deps, platform: "darwin" });
  assert.equal(JSON.parse(j1.out_lines.at(-1)!).steps.find((s: { id: string }) => s.id === "agents").done, true);
  const todo = world({ agentsToWrite: ["pilot"] });
  saveHost(LOCAL);
  todo.state.project = true;
  todo.state.team = true;
  const j2 = fakeContext({ answers: [] });
  await cmdInit(j2, { json: true, deps: todo.deps, platform: "darwin" });
  assert.equal(JSON.parse(j2.out_lines.at(-1)!).steps.find((s: { id: string }) => s.id === "agents").done, false);
});
