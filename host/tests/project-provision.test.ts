import { placeSection } from "../src/services/project/agent-files.ts";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, cpSync, existsSync, linkSync, mkdtempSync, realpathSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { parseConfig, type ForgeConfig } from "../src/services/config/config.ts";
import { CONTROL, executorName, projectMembers, repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";
import {
  CLAUDE_JSON, convergeControl, convergeExecutor, provisionControl, provisionExecutor, ticketsBase, TICKETS_MOUNT, TRUST_SCRIPT,
} from "../src/services/project/provision.ts";

// The repository's root, whatever the folder the tests run from.
const REPO = join(import.meta.dirname, "..", "..");

let home: string;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "forge-project-prov-")));
  mkdirSync(join(home, ".config", "agent-forge"), { recursive: true });
  writeFileSync(join(home, ".config", "agent-forge", "claude-token"), "tok-test\n");
  // Les XDG_* de la machine (la CI définit XDG_CONFIG_HOME) l'emporteraient sur FORGE_HOME.
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  process.env.FORGE_HOME = home;
  process.env.FORGE_REPO_DIR = REPO;
  process.env.FORGE_WORKSPACES = join(home, "workspaces");
  process.env.FORGE_MIRRORS = join(home, "mirrors");
  process.env.FORGE_API_RUNTIME = "/run/user/1000/forge-api";
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const k of ["FORGE_HOME", "FORGE_REPO_DIR", "FORGE_WORKSPACES", "FORGE_MIRRORS", "FORGE_API_RUNTIME"]) delete process.env[k];
});

const IDENTITY: ExecRule[] = [
  { match: "git config --global --includes user.name", stdout: "Host User\n" },
  { match: "git config --global --includes user.email", stdout: "host@example.com\n" },
];
// Aucun clone (ni donc de remote team) n'existe encore dans le /workspace d'un exécuteur neuf.
const NO_CLONE: ExecRule[] = [{ match: "-- test -d /workspace/", code: 1 }, { match: "remote get-url team", code: 2 }];

const config = (repositories: Record<string, unknown> = { web: { repo: "o/web" }, api: { repo: "o/api" } }): ForgeConfig =>
  parseConfig("/c.json", {
    project: {
      repositories,
      executors: { count: 2, memory: "8GiB", cpu: 2 },
      tickets: { base: "~/tickets" },
    },
  });

const member = (cfg: ForgeConfig, name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const flat = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));

// Aucun adaptateur d'un converge d'avant dans le contrôle, par défaut.
const NO_OLD_ADAPTER: ExecRule = { match: "test -d /var/lib/forge-orch/adapter", code: 1 };

function setup(rules: ExecRule[] = []) {
  const fake = FakeIncus.withRuntime({ commit: "IMGSHA" });
  const ctx = fakeContext({ incus: fake, rules: [...rules, ...IDENTITY, NO_OLD_ADAPTER] });
  return { fake, ctx };
}

test("an executor of a two-repository project: both device pairs, both clones as aiuser, the team remote, its kit and its socket", async () => {
  const cfg = config();
  const { fake, ctx } = setup(NO_CLONE);
  const name = executorName(1);
  await provisionExecutor(ctx, cfg, member(cfg, name));

  const calls = flat(ctx);
  const launch = calls.find((l) => l.includes(" launch "))!;
  for (const part of ["--profile agent-forge", "-c user.forge.role=executor", "-c limits.memory=8GiB", "-c limits.cpu=2"]) {
    assert.ok(launch.includes(part), `${part} in ${launch}`);
  }
  assert.ok(!launch.includes("user.forge.team"), launch);

  const devices = fake.expandedDevices("agent-forge", name);
  for (const repo of ["web", "api"]) {
    assert.deepEqual(devices[`origin-${repo}`],
      { type: "disk", source: repoOriginMirror(repo), path: `/forge/origins/${repo}.git`, readonly: "true" });
    assert.deepEqual(devices[`team-${repo}`],
      { type: "disk", source: repoTeamMirror(repo), path: `/forge/teams/${repo}.git`, readonly: "true" });
    const clone = calls.findIndex((c) => c.includes(`git clone --no-local /forge/origins/${repo}.git /workspace/${repo}`));
    assert.ok(clone >= 0, calls.join("\n"));
    assert.ok(calls[clone].includes("--user 1001 --group 1001"), calls[clone]);
    const remote = calls.findIndex((c) => c.includes(`git -C /workspace/${repo} remote add team /forge/teams/${repo}.git`));
    assert.ok(remote > clone, calls.join("\n"));
    assert.ok(calls.some((c) => c.includes(`cd /workspace/${repo} && `) && c.includes(".git/info/exclude") &&
      c.includes("/.claude/bash-audit.log") && c.includes("/.claude/settings.local.json")), calls.join("\n"));
  }
  assert.equal(devices.workspace.path, "/workspace");

  assert.ok(fake.files.get(`agent-forge/${name}/home/aiuser/.claude/agents/branch-reviewer.md`));
  assert.ok(fake.files.get(`agent-forge/${name}/home/aiuser/.claude/skills/tdd/SKILL.md`));
  assert.deepEqual(devices["forge-api"], {
    type: "proxy", bind: "instance", listen: "unix:/var/lib/forge/api.sock",
    connect: `unix:/run/user/1000/forge-api/${name}.sock`, uid: "1001", gid: "1001", mode: "0600",
  });
  assert.ok(fake.files.get(`agent-forge/${name}/usr/local/bin/forge-team`));

  const conf = fake.instances.get("agent-forge")!.get(name)!.config;
  assert.equal(conf["user.forge.mode"], "supervised");
  assert.equal(conf["user.forge.image_commit"], "IMGSHA");
  assert.equal(conf["user.forge.provisioning"], undefined);
  assert.equal(conf["user.forge.provisioning_workspace"], undefined);
});

// Claude Code ouvre un écran de confiance pour tout dossier non accepté : la
// session d'un exécuteur, lancée dans le clone, y resterait bloquée.
test("an executor's provisioning and converge pre-accept Claude Code's trust for every clone, after pushing its onboarding state", async () => {
  const cfg = config();
  const { ctx } = setup(NO_CLONE);
  const name = executorName(1);
  await provisionExecutor(ctx, cfg, member(cfg, name));
  const trust = (calls: string[][]) => calls.filter((c) => c.includes("-e") && c.includes(TRUST_SCRIPT));
  let found = trust(ctx.calls);
  assert.equal(found.length, 1, flat(ctx).join("\n"));
  assert.ok(found[0].join(" ").includes("--user 1001 --group 1001"), found[0].join(" "));
  assert.deepEqual(found[0].slice(found[0].indexOf(TRUST_SCRIPT) + 1), [CLAUDE_JSON, "/workspace/web", "/workspace/api"]);
  const pushed = ctx.calls.findIndex((c) => c.join(" ").includes("/home/aiuser/.claude.json") && c.includes("push"));
  assert.ok(pushed >= 0 && pushed < ctx.calls.indexOf(found[0]), "after the onboarding state, which it would otherwise lose");

  const { fake: fake2, ctx: ctx2 } = setup();
  fake2.addInstance("agent-forge", name, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "executor" },
    devices: { "origin-web": { type: "disk" }, "team-web": { type: "disk" }, "origin-api": { type: "disk" }, "team-api": { type: "disk" } },
  });
  await convergeExecutor(ctx2, cfg, member(cfg, name));
  found = trust(ctx2.calls);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].slice(found[0].indexOf(TRUST_SCRIPT) + 1), [CLAUDE_JSON, "/workspace/web", "/workspace/api"]);
});

test("the trust script adds the clones to ~/.claude.json and keeps what Claude Code wrote there", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-trust-"));
  try {
    const file = join(dir, "claude.json");
    const run = (...dirs: string[]) => spawnSync(process.execPath, ["-e", TRUST_SCRIPT, file, ...dirs], { encoding: "utf8" });
    // Absent : créé, 0600.
    assert.equal(run("/workspace/web").status, 0);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).projects["/workspace/web"],
      { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true });
    assert.equal(statSync(file).mode & 0o777, 0o600);
    // Ce que Claude Code a écrit depuis reste, un refus explicite est remplacé.
    writeFileSync(file, JSON.stringify({
      numStartups: 7, mcpServers: { x: { command: "y" } },
      projects: {
        "/workspace": { hasTrustDialogAccepted: true, allowedTools: ["Bash"] },
        "/workspace/web": { hasTrustDialogAccepted: false, lastCost: 1.5 },
      },
    }));
    assert.equal(run("/workspace/web", "/workspace/api").status, 0);
    const j = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(j.numStartups, 7);
    assert.deepEqual(j.mcpServers, { x: { command: "y" } });
    assert.deepEqual(j.projects["/workspace"], { hasTrustDialogAccepted: true, allowedTools: ["Bash"] });
    assert.deepEqual(j.projects["/workspace/web"], { hasTrustDialogAccepted: true, lastCost: 1.5, hasCompletedProjectOnboarding: true });
    assert.deepEqual(j.projects["/workspace/api"], { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true });
    assert.deepEqual(readdirSync(dir), ["claude.json"], "no temporary file left");
    // Illisible : refusé, le fichier n'est pas touché.
    writeFileSync(file, "{ not json");
    const bad = run("/workspace/web");
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /claude\.json/);
    assert.equal(readFileSync(file, "utf8"), "{ not json");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("converging an executor adds the devices and the clone of a repository added since, and keeps the others", async () => {
  const before = config({ web: { repo: "o/web" } });
  const { fake, ctx } = setup([
    { match: "-- test -d /workspace/api/.git", code: 1 }, { match: "-C /workspace/api remote get-url team", code: 2 },
  ]);
  const name = executorName(1);
  fake.addInstance("agent-forge", name, {
    status: "Running", profiles: ["agent-forge"],
    config: { "user.forge.role": "executor" },
    devices: { "origin-web": { type: "disk" }, "team-web": { type: "disk" } },
  });
  const after = config({ web: { repo: "o/web" }, api: { repo: "o/api" } });
  await convergeExecutor(ctx, after, member(before, name));

  const calls = flat(ctx);
  const devices = fake.expandedDevices("agent-forge", name);
  assert.ok(devices["origin-api"] && devices["team-api"]);
  assert.equal(calls.filter((c) => c.includes("config device add") && c.includes("-web ")).length, 0, calls.join("\n"));
  assert.ok(calls.some((c) => c.includes("git clone --no-local /forge/origins/api.git /workspace/api")));
  assert.ok(!calls.some((c) => c.includes("/workspace/web") && c.includes("git clone")));
  assert.ok(!calls.some((c) => c.includes(" launch ")));
  // Le remote team d'un clone déjà là n'est pas rajouté ; l'exclusion du journal se repose.
  assert.ok(!calls.some((c) => c.includes("-C /workspace/web remote add team")));
  assert.ok(calls.some((c) => c.includes("cd /workspace/web && ") && c.includes(".git/info/exclude") &&
    c.includes("/.claude/settings.local.json")));
});

test("a clone whose team remote is missing (an interrupted provisioning) gets it at the next converge", async () => {
  const cfg = config({ web: { repo: "o/web" } });
  const { fake, ctx } = setup([{ match: "-C /workspace/web remote get-url team", code: 2 }]);
  const name = executorName(1);
  fake.addInstance("agent-forge", name, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "executor" },
    devices: { "origin-web": { type: "disk" }, "team-web": { type: "disk" } },
  });
  await convergeExecutor(ctx, cfg, member(cfg, name));
  const calls = flat(ctx);
  assert.ok(!calls.some((c) => c.includes("git clone")));
  assert.ok(calls.some((c) => c.includes("git -C /workspace/web remote add team /forge/teams/web.git")), calls.join("\n"));
});

test("the control: the ticket base mounted under forge-orch's home, group 1001 and setgid, the ACL, a socket for uid 1002, the Pilot's workspace and clones", async () => {
  const cfg = config();
  const { fake, ctx } = setup(NO_CLONE);
  await provisionControl(ctx, cfg, member(cfg, CONTROL));

  const base = join(home, "tickets");
  assert.ok(existsSync(base));
  assert.equal(statSync(base).mode & 0o777, 0o770);

  const calls = flat(ctx);
  const launch = calls.find((l) => l.includes(" launch "))!;
  assert.ok(launch.includes("-c user.forge.role=control"), launch);
  const devices = fake.expandedDevices("agent-forge", CONTROL);
  assert.deepEqual(devices.tickets, { type: "disk", source: base, path: TICKETS_MOUNT });
  assert.equal(TICKETS_MOUNT, "/var/lib/forge-orch/tickets");
  const mount = calls.findIndex((c) => c.includes("config device add agent-control tickets"));
  const home0700 = calls.findIndex((c) => c.includes("-- install -d -o forge-orch -g forge-orch -m 0700 /var/lib/forge-orch"));
  assert.ok(home0700 >= 0 && home0700 < mount, calls.join("\n"));
  const root = `incus --project agent-forge exec ${CONTROL} -- `;
  for (const cmd of ["chgrp -R 1001 /var/lib/forge-orch/tickets", "chmod 2770 /var/lib/forge-orch/tickets",
    "setfacl -R -m g:1001:rwX -m d:g:1001:rwX /var/lib/forge-orch/tickets"]) {
    const at = calls.indexOf(`${root}${cmd}`);
    assert.ok(at > mount, `${cmd}\n${calls.join("\n")}`);
  }
  assert.deepEqual(devices["forge-api"], {
    type: "proxy", bind: "instance", listen: "unix:/var/lib/forge/api.sock",
    connect: `unix:/run/user/1000/forge-api/${CONTROL}.sock`, uid: "1002", gid: "1002", mode: "0600",
  });
  for (const repo of ["web", "api"]) {
    assert.ok(calls.some((c) => c.includes(`exec ${CONTROL} --user 1001`) && c.includes(`git clone --no-local /forge/origins/${repo}.git /workspace/${repo}`)), repo);
  }
  assert.deepEqual(devices.workspace, { type: "disk", source: join(home, "workspaces", CONTROL), path: "/workspace" });
  assert.ok(fake.files.get(`agent-forge/${CONTROL}/home/aiuser/.claude/skills/split/SKILL.md`));
  assert.ok(!calls.some((c) => c.includes("hc run")));
  assert.equal(fake.instances.get("agent-forge")!.get(CONTROL)!.config["user.forge.provisioning"], undefined);
});

for (const [missing, rule] of [["forge-orch", "getent passwd forge-orch"], ["setfacl", "which setfacl"]]) {
  test(`an image without ${missing} refuses the control before anything is mounted or pushed, and leaves no container`, async () => {
    const cfg = config();
    const { fake, ctx } = setup([{ match: rule, code: 1 }]);
    await assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)),
      /the image has no forge-orch user/);
    const calls = flat(ctx);
    assert.ok(!calls.some((c) => c.includes("config device add") || c.includes("file push")), calls.join("\n"));
    assert.equal(fake.instances.get("agent-forge")!.get(CONTROL), undefined);
  });
}

test("converging the control re-applies the ACL without mounting the base twice", async () => {
  const cfg = config();
  const { fake, ctx } = setup();
  fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" },
    devices: { tickets: { type: "disk", source: join(home, "tickets"), path: TICKETS_MOUNT } },
  });
  await convergeControl(ctx, cfg, member(cfg, CONTROL));
  const calls = flat(ctx);
  assert.ok(!calls.some((c) => c.includes("config device add agent-control tickets")), calls.join("\n"));
  assert.ok(calls.some((c) => c.endsWith("-- setfacl -R -m g:1001:rwX -m d:g:1001:rwX /var/lib/forge-orch/tickets")));
  assert.ok(calls.some((c) => c.includes("getent passwd forge-orch")));
});

const withBase = (base: string) => parseConfig("/c.json", {
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base } },
}).project!;

test("the ticket base: the default is accepted; the home, the root, a link to the home and forge's folders are refused", () => {
  assert.equal(ticketsBase(withBase("~/.local/share/agent-forge/tickets")), join(home, ".local", "share", "agent-forge", "tickets"));
  assert.throws(() => ticketsBase(withBase("~/")), /project\.tickets\.base \(~\/\) holds your home/);
  assert.throws(() => ticketsBase(withBase("/")), /project\.tickets\.base \(\/\) is the root of the file system/);
  const links = mkdtempSync(join(tmpdir(), "forge-links-"));
  try {
    symlinkSync(home, join(links, "home"));
    assert.throws(() => ticketsBase(withBase(join(links, "home"))), /holds your home/);
    assert.throws(() => ticketsBase(withBase(join(links, "home", "x", ".."))), /holds your home/);
  } finally {
    rmSync(links, { recursive: true, force: true });
  }
  assert.throws(() => ticketsBase(withBase("~/.local/share/agent-forge")), /holds forge's API data/);
  assert.throws(() => ticketsBase(withBase("~/mirrors/tickets")), /lies inside forge's mirrors/);
});

test("a refused ticket base stops the control before anything is launched", async () => {
  const cfg = parseConfig("/c.json", {
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/" } },
  });
  const { fake, ctx } = setup();
  await assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)), /project\.tickets\.base/);
  assert.ok(!flat(ctx).some((c) => c.includes(" launch ")));
  assert.equal(fake.instances.get("agent-forge")!.get(CONTROL), undefined);
});

// ---------------------------------------------------------------- l'orchestrateur en service

const UNIT = "/etc/systemd/system/forge-orchestrator.service";
const MANIFEST = "/opt/forge/.manifest";
const restarts = (ctx: ReturnType<typeof fakeContext>) =>
  flat(ctx).filter((c) => c.endsWith("-- systemctl restart forge-orchestrator"));
const controlConfig = (prefix: string) => parseConfig("/c.json", {
  project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets", prefix } },
});
const sources = (dir: string) => readdirSync(join(REPO, dir)).filter((f) => f.endsWith(".ts"));
const COPIED = () => ["/opt/forge/containers/control/src/orchestrator.ts", "/opt/forge/containers/control/src/human-client.ts", "/opt/forge/shared/src/studio-http.ts", "/opt/forge/shared/src/safe-text/title.ts",
  ...["containers/control/src/orchestrator", "containers/control/src/studio", "containers/control/src/tickets", "shared/src/container-api", "shared/src/ticket"]
    .flatMap((dir) => sources(dir).map((f) => `/opt/forge/${dir}/${f}`))];
const ACTIVE: ExecRule[] = [{ match: "systemctl is-active forge-orchestrator", stdout: "active\n" }];

test("the control's first provisioning pushes the orchestrator (root, 0644), its unit and manifest, then enables and restarts it", async () => {
  const cfg = controlConfig("Q");
  const { fake, ctx } = setup();
  await provisionControl(ctx, cfg, member(cfg, CONTROL));

  const file = (p: string) => fake.files.get(`agent-forge/${CONTROL}${p}`);
  const pushed = COPIED();
  assert.ok(pushed.includes("/opt/forge/containers/control/src/orchestrator/tick.ts") && pushed.includes("/opt/forge/containers/control/src/tickets/markdown-base.ts"));
  for (const p of [...pushed, UNIT, MANIFEST]) {
    const f = file(p);
    assert.ok(f, `${p} pushed`);
    assert.deepEqual([f.uid, f.gid, f.mode], ["0", "0", "644"], p);
  }
  const unit = file(UNIT)!.content;
  for (const line of ["User=forge-orch", "SupplementaryGroups=1001", "Restart=always", "RestartSec=5", "UMask=0007",
    "RuntimeDirectory=forge-orch", "RuntimeDirectoryMode=0755",
    "ExecStart=/usr/bin/node /opt/forge/containers/control/src/orchestrator.ts --base /var/lib/forge-orch/tickets --prefix Q --socket /var/lib/forge/api.sock --state /var/lib/forge-orch/state" +
      " --channel /run/forge-orch/channel.sock --channel-group 1001 --human /run/forge-orch/human.sock --briefs /var/lib/forge-orch/briefs"]) {
    assert.ok(unit.split("\n").includes(line), `${line}\n${unit}`);
  }
  const calls = flat(ctx);
  const at = (s: string) => calls.findIndex((c) => c.endsWith(`-- ${s}`));
  // The state is the host's folder, mounted before the service starts (issue 201).
  assert.ok(at("setfacl -R -m u:forge-orch:rwX -m d:u:forge-orch:rwX /var/lib/forge-orch/state") >= 0, calls.join("\n"));
  const reload = at("systemctl daemon-reload");
  const enable = at("systemctl enable forge-orchestrator");
  const restart = at("systemctl restart forge-orchestrator");
  assert.ok(reload >= 0 && reload < enable && enable < restart, calls.join("\n"));
  // Le socket de l'API existe avant que le service ne démarre.
  assert.ok(calls.findIndex((c) => c.includes("config device add agent-control forge-api")) < restart, calls.join("\n"));
});

// Plan des sous-projets, tâche 3b.2 : the control's copy follows the repository's paths (/opt/forge/cli/…).
// Whatever layout an older release left (lib/… and orchestrator.ts before, cli/… after), a changed
// manifest clears /opt/forge before any push, then pushes the copied set, studio.json with the Studio,
// and the manifest last.
test("a control left by an older layout is cleared, then gets exactly the copied set and the manifest last", async () => {
  const layouts = [["/opt/forge/orchestrator.ts", "/opt/forge/lib/orchestrator/tick.ts"], ["/opt/forge/cli/orchestrator.ts", "/opt/forge/cli/lib/orchestrator/tick.ts"]];
  for (const [withStudio, old] of [[false, layouts[0]!], [true, layouts[1]!]] as const) {
    if (withStudio) writeFileSync(join(home, "studio-token"), "test-value", { mode: 0o600 });
    const cfg = withStudio ? studioConfig() : controlConfig("T");
    const { fake, ctx } = setup(NO_CLONE);
    await provisionControl(ctx, cfg, member(cfg, CONTROL));
    for (const p of [...old, MANIFEST]) fake.files.set(`agent-forge/${CONTROL}${p}`, { content: "old\n", uid: "0", gid: "0", mode: "644" });
    const again = fakeContext({ incus: fake, rules: [...ACTIVE, ...IDENTITY, NO_OLD_ADAPTER] });
    await convergeControl(again, cfg, member(cfg, CONTROL));
    const calls = flat(again);
    const pushes = calls.map((c, i) => ({ i, dest: /file push \S+ agent-control(\/opt\/forge\/\S+)/.exec(c)?.[1] })).filter((x) => x.dest !== undefined);
    const clear = calls.findIndex((c) => c.endsWith("-- rm -rf /opt/forge"));
    assert.ok(clear >= 0 && pushes.length > 0 && clear < pushes[0]!.i, calls.join("\n"));
    const expected = [...COPIED(),
      ...(withStudio ? ["/opt/forge/studio.json"] : []), MANIFEST];
    assert.deepEqual(pushes.map((x) => x.dest).sort(), expected.sort());
    assert.equal(pushes.at(-1)!.dest, MANIFEST);
    assert.ok(fake.files.get(`agent-forge/${CONTROL}${UNIT}`)!.content.includes("ExecStart=/usr/bin/node /opt/forge/containers/control/src/orchestrator.ts "));
  }
});

test("converging an unchanged control restarts nothing; a stopped service is only started", async () => {
  const cfg = controlConfig("T");
  const { fake, ctx } = setup();
  await provisionControl(ctx, cfg, member(cfg, CONTROL));

  const again = fakeContext({ incus: fake, rules: [...ACTIVE, ...IDENTITY] });
  await convergeControl(again, cfg, member(cfg, CONTROL));
  assert.deepEqual(restarts(again), []);
  assert.ok(!flat(again).some((c) => c.includes("forge-orchestrator.service") || c.endsWith("systemctl start forge-orchestrator")),
    flat(again).join("\n"));

  const stopped = fakeContext({ incus: fake, rules: [{ match: "systemctl is-active forge-orchestrator", code: 3, stdout: "inactive\n" },
    ...IDENTITY] });
  await convergeControl(stopped, cfg, member(cfg, CONTROL));
  assert.deepEqual(restarts(stopped), []);
  assert.ok(flat(stopped).some((c) => c.endsWith("-- systemctl start forge-orchestrator")), flat(stopped).join("\n"));
});

test("a changed orchestrator source, or a changed prefix, restarts the service at the next converge", async () => {
  const repo = mkdtempSync(join(tmpdir(), "forge-repo-copy-"));
  try {
    for (const d of ["containers", "shared"]) cpSync(join(REPO, d), join(repo, d), { recursive: true });
    process.env.FORGE_REPO_DIR = repo;
    const cfg = controlConfig("T");
    const { fake, ctx } = setup();
    await provisionControl(ctx, cfg, member(cfg, CONTROL));
    assert.equal(restarts(ctx).length, 1);

    appendFileSync(join(repo, "containers", "control", "src", "orchestrator", "tick.ts"), "\n// changé\n");
    const changed = fakeContext({ incus: fake, rules: [...ACTIVE, ...IDENTITY] });
    await convergeControl(changed, cfg, member(cfg, CONTROL));
    assert.equal(restarts(changed).length, 1);
    assert.ok(fake.files.get(`agent-forge/${CONTROL}/opt/forge/containers/control/src/orchestrator/tick.ts`)!.content.endsWith("// changé\n"));

    const renamed = controlConfig("R");
    const prefixed = fakeContext({ incus: fake, rules: [...ACTIVE, ...IDENTITY] });
    await convergeControl(prefixed, renamed, member(renamed, CONTROL));
    assert.equal(restarts(prefixed).length, 1);
    assert.ok(fake.files.get(`agent-forge/${CONTROL}${UNIT}`)!.content.includes("--prefix R "));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("the instructions of project members are the mission text, with the executor's prompt for an executor only", async () => {
  const cfg = config();
  const { fake, ctx } = setup(NO_CLONE);
  const mission = readFileSync(join(REPO, "containers", "common", "agent-instructions.md"), "utf8");
  const prompt = readFileSync(join(REPO, "containers", "executor", "executor-prompt.md"), "utf8");
  const claudeMd = (name: string) => fake.files.get(`agent-forge/${name}/home/aiuser/.claude/CLAUDE.md`)?.content;
  await provisionExecutor(ctx, cfg, member(cfg, executorName(1)));
  assert.equal(claudeMd(executorName(1)), `${mission}\n${placeSection({ role: "executor", kind: "container" })}\n${prompt}`);
  assert.ok(fake.files.get(`agent-forge/${executorName(1)}/home/aiuser/.claude/agents/scout.md`));
  assert.ok(fake.files.get(`agent-forge/${executorName(1)}/home/aiuser/.claude/skills/verify-before-report/SKILL.md`));
  await provisionControl(ctx, cfg, member(cfg, CONTROL));
  const control = readFileSync(join(REPO, "containers", "control", "pilot-prompt.md"), "utf8");
  assert.equal(claudeMd(CONTROL), `${mission}\n${placeSection({ role: "control", executors: "container" })}\n${control}`);
});

test("Review Focus 3: converging a control of part 1 adds its workspace, its clones and its kit; once there, nothing is added", async () => {
  const cfg = config();
  const { fake, ctx } = setup(NO_CLONE);
  fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" },
    devices: { tickets: { type: "disk", source: join(home, "tickets"), path: TICKETS_MOUNT } },
  });
  await convergeControl(ctx, cfg, member(cfg, CONTROL));
  const calls = flat(ctx);
  assert.ok(calls.some((c) => c.includes(`config device add ${CONTROL} workspace disk`)), calls.join("\n"));
  assert.ok(calls.some((c) => c.includes("git clone --no-local /forge/origins/web.git /workspace/web")));
  assert.ok(calls.some((c) => c.includes("git clone --no-local /forge/origins/api.git /workspace/api")));
  assert.ok(calls.some((c) => c.includes("node -e") && c.includes(" /workspace /workspace/web /workspace/api")), "trust /workspace and the clones");
  assert.ok(fake.files.get(`agent-forge/${CONTROL}/home/aiuser/.claude/skills/design/SKILL.md`));
  assert.ok(!calls.some((c) => c.includes(" delete ") || c.includes(" launch ")));

  const again = fakeContext({ incus: fake, rules: [...ACTIVE, ...IDENTITY] });
  await convergeControl(again, cfg, member(cfg, CONTROL));
  const second = flat(again);
  assert.ok(!second.some((c) => c.includes("config device add")), second.join("\n"));
  assert.ok(!second.some((c) => c.includes("git clone")), second.join("\n"));
});

// ---------------------------------------------------------------- un adaptateur de tickets

const adapterConfig = (credential: boolean) => {
  writeFileSync(join(home, "linear-adapter"), "#!/bin/sh\necho '{}'\n", { mode: 0o755 });
  writeFileSync(join(home, "linear-token"), "secret\n", { mode: 0o600 });
  return parseConfig("/c.json", {
    project: {
      repositories: { web: { repo: "o/web" } }, executors: { count: 1 },
      tickets: { adapter: { command: join(home, "linear-adapter"), ...(credential ? { credential: join(home, "linear-token") } : {}) } },
    },
  });
};

test("with an adapter, the control gets its executable and credential, forge-orch's, 0700 and 0600; no ticket base is created or mounted", async () => {
  const cfg = adapterConfig(true);
  const { fake, ctx } = setup(NO_CLONE);
  await provisionControl(ctx, cfg, member(cfg, CONTROL));
  assert.equal(fake.expandedDevices("agent-forge", CONTROL).tickets, undefined);
  assert.equal(existsSync(join(home, ".local", "share", "agent-forge", "tickets")), false);
  const file = (p: string) => fake.files.get(`agent-forge/${CONTROL}${p}`);
  const exe = file("/var/lib/forge-orch/adapter/adapter")!;
  const cred = file("/var/lib/forge-orch/adapter/credential")!;
  assert.deepEqual([exe.uid, exe.gid, exe.mode, exe.content], ["1002", "1002", "700", "#!/bin/sh\necho '{}'\n"]);
  assert.deepEqual([cred.uid, cred.gid, cred.mode], ["1002", "1002", "600"]);
  assert.ok(flat(ctx).some((c) => c.endsWith("-- install -d -o forge-orch -g forge-orch -m 0700 /var/lib/forge-orch/adapter")), flat(ctx).join("\n"));
  const exec = file(UNIT)!.content.split("\n").find((l) => l.startsWith("ExecStart="))!;
  assert.ok(exec.includes(" --adapter /var/lib/forge-orch/adapter/adapter --adapter-credential /var/lib/forge-orch/adapter/credential "), exec);
  assert.ok(!exec.includes("--base"), exec);
});

test("an adapter whose command is not a readable file on the host is refused before the control is launched", async () => {
  const cfg = adapterConfig(false);
  rmSync(join(home, "linear-adapter"));
  const { fake, ctx } = setup(NO_CLONE);
  await assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)), /project\.tickets\.adapter\.command .* is not a readable file on the host/);
  assert.equal(fake.instances.get("agent-forge")!.get(CONTROL), undefined);
});

// Relecture de la PR 211 : un contrôle qui change de source de tickets ne garde
// rien de l'autre.
test("converging to an adapter removes the ticket base's device from the control, keeps the host folder, and says so", async () => {
  const cfg = adapterConfig(true);
  const { fake, ctx } = setup();
  const base = join(home, "tickets");
  mkdirSync(base, { recursive: true });
  fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" },
    devices: { tickets: { type: "disk", source: base, path: TICKETS_MOUNT } },
  });
  await convergeControl(ctx, cfg, member(cfg, CONTROL));
  assert.equal(fake.expandedDevices("agent-forge", CONTROL).tickets, undefined);
  assert.ok(existsSync(base), "the host folder stays");
  // The orchestrator running on the old base stops before the base goes; the new unit restarts it.
  const calls = flat(ctx);
  const stop = calls.findIndex((c) => c.endsWith("-- systemctl stop forge-orchestrator"));
  const unmount = calls.findIndex((c) => c.includes("config device remove agent-control tickets"));
  assert.ok(stop >= 0 && stop < unmount, calls.join("\n"));
  assert.ok(calls.findIndex((c) => c.endsWith("-- systemctl restart forge-orchestrator")) > unmount);
  assert.ok(ctx.out_lines.some((l) => l.startsWith("The Markdown ticket base is no longer mounted in agent-control") && l.includes(base)),
    ctx.out_lines.join("\n"));
});

test("converging without an adapter removes the adapter's folder from the control, its credential with it", async () => {
  const cfg = config();
  const { fake, ctx } = setup([{ match: "test -d /var/lib/forge-orch/adapter", code: 0 }]);
  fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" },
    devices: { tickets: { type: "disk", source: join(home, "tickets"), path: TICKETS_MOUNT } },
  });
  await convergeControl(ctx, cfg, member(cfg, CONTROL));
  const calls = flat(ctx);
  const rm = calls.findIndex((c) => c.endsWith(`exec ${CONTROL} -- rm -r -f /var/lib/forge-orch/adapter`));
  const stop = calls.findIndex((c) => c.endsWith("-- systemctl stop forge-orchestrator"));
  assert.ok(rm >= 0 && stop >= 0 && stop < rm, calls.join("\n"));
  // Nothing to remove: the service is left alone.
  const again = setup();
  fake.instances.get("agent-forge")!.get(CONTROL)!.status = "Running";
  again.fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" },
    devices: { tickets: { type: "disk", source: join(home, "tickets"), path: TICKETS_MOUNT } },
  });
  await convergeControl(again.ctx, cfg, member(cfg, CONTROL));
  assert.ok(!flat(again.ctx).some((c) => c.endsWith("-- systemctl stop forge-orchestrator") || c.includes("rm -r -f /var/lib/forge-orch/adapter")));
});

test("an adapter credential that the forge user cannot read is refused before anything is touched", async () => {
  const cfg = adapterConfig(true);
  chmodSync(join(home, "linear-token"), 0o000);
  const { fake, ctx } = setup(NO_CLONE);
  await assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)), /project\.tickets\.adapter\.credential .* is not a readable file on the host/);
  assert.equal(fake.instances.get("agent-forge")!.get(CONTROL), undefined);
  chmodSync(join(home, "linear-token"), 0o600);
});

// Plan a des briefs, tâche 4 : le dossier des briefs dans le contrôle, en
// lecture seule pour le Pilote, inscriptible pour l'orchestrateur.
// Relecture de la PR 215, point 1 : l'hôte est le seul à écrire dans le
// dossier des briefs ; le contrôle le monte en lecture seule, deux fois.
test("the control mounts the brief store read-only twice, for the Pilot and for the orchestrator; an executor mounts neither", async () => {
  const cfg = config();
  const { fake, ctx } = setup(NO_CLONE);
  await provisionControl(ctx, cfg, member(cfg, CONTROL));
  const store = join(home, ".local", "share", "agent-forge", "briefs");
  const devices = fake.expandedDevices("agent-forge", CONTROL);
  assert.deepEqual(devices.briefs, { type: "disk", source: store, path: "/workspace/briefs", readonly: "true" });
  assert.deepEqual(devices["briefs-orch"], { type: "disk", source: store, path: "/var/lib/forge-orch/briefs", readonly: "true" });
  assert.equal(devices["briefs-rw"], undefined);
  // No group, mode or ACL is set from the container: the host alone writes the store, 0750, its group reads it.
  const calls = flat(ctx);
  assert.ok(!calls.some((c) => c.includes("/var/lib/forge-orch/briefs") && /-- (chgrp|chmod|setfacl) /.test(c)), calls.join("\n"));
  assert.equal(statSync(store).mode & 0o777, 0o750);
  const unit = fake.files.get(`agent-forge/${CONTROL}/etc/systemd/system/forge-orchestrator.service`)?.content ?? "";
  assert.ok(unit.includes("--briefs /var/lib/forge-orch/briefs"), unit);

  const name = executorName(1);
  const ex = setup(NO_CLONE);
  await provisionExecutor(ex.ctx, cfg, member(cfg, name));
  const exDevices = ex.fake.expandedDevices("agent-forge", name);
  assert.equal(exDevices.briefs, undefined);
  assert.equal(exDevices["briefs-orch"], undefined);
});

test("a control of before gets the brief store read-only at its next converge, its writable device removed", async () => {
  const cfg = config();
  const { fake, ctx } = setup();
  const store = join(home, ".local", "share", "agent-forge", "briefs");
  fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" },
    devices: {
      tickets: { type: "disk", source: join(home, "tickets"), path: TICKETS_MOUNT },
      "briefs-rw": { type: "disk", source: store, path: "/var/lib/forge-orch/briefs" },
    },
  });
  await convergeControl(ctx, cfg, member(cfg, CONTROL));
  const devices = fake.expandedDevices("agent-forge", CONTROL);
  assert.equal(devices.briefs?.readonly, "true");
  assert.equal(devices["briefs-orch"]?.readonly, "true");
  assert.equal(devices["briefs-rw"], undefined);
});

// Issue 201 : l'état de l'orchestrateur (son curseur) vit dans un dossier de
// l'hôte, monté dans le contrôle : il survit à la recréation du container.
const STATE = "/var/lib/forge-orch/state";
const stateDir = () => join(home, ".local", "share", "agent-forge", "orchestrator", "agent-forge");
const ROOT = `incus --project agent-forge exec ${CONTROL} -- `;
// Ce que le contrôle a déjà dans son dossier d'état local, ou rien.
const localState = (files: string): ExecRule => ({ match: `find ${STATE} -mindepth 1 -maxdepth 1`, stdout: files });
const settingAside = (found: boolean): ExecRule => ({ match: `find ${STATE}.moving -maxdepth 0`, stdout: found ? `${STATE}.moving\n` : "" });
const existingControl = (fake: FakeIncus, devices: Record<string, Record<string, string>> = {}) =>
  fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" },
    devices: { tickets: { type: "disk", source: join(home, "tickets"), path: TICKETS_MOUNT }, ...devices },
  });

test("the control: the orchestrator's state is a host folder of the project, 0700, mounted under forge-orch's home, open to forge-orch by an ACL", async () => {
  const cfg = config();
  const { fake, ctx } = setup(NO_CLONE);
  await provisionControl(ctx, cfg, member(cfg, CONTROL));
  const dir = stateDir();
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.deepEqual(fake.expandedDevices("agent-forge", CONTROL)["orch-state"], { type: "disk", source: dir, path: STATE });
  const calls = flat(ctx);
  const mount = calls.findIndex((c) => c.includes("config device add agent-control orch-state"));
  const acl = calls.indexOf(`${ROOT}setfacl -R -m u:forge-orch:rwX -m d:u:forge-orch:rwX ${STATE}`);
  assert.ok(mount >= 0 && acl > mount, calls.join("\n"));
  // Never chowned to forge-orch: the host folder stays the forge user's.
  assert.ok(!calls.some((c) => c.includes(`-o forge-orch -g forge-orch -m 0700 ${STATE}`)), calls.join("\n"));
  assert.ok(calls.findIndex((c) => c.endsWith("-- systemctl restart forge-orchestrator")) > acl);
});

test("converging a control of before: its local state is set aside, the service stopped, the folder mounted, the state copied in, then the copy removed", async () => {
  const cfg = config();
  const { fake, ctx } = setup([localState(`${STATE}/cursor\n`), settingAside(true)]);
  existingControl(fake);
  await convergeControl(ctx, cfg, member(cfg, CONTROL));
  const calls = flat(ctx);
  const at = (cmd: string) => calls.indexOf(`${ROOT}${cmd}`);
  const steps = [
    at("systemctl stop forge-orchestrator"),
    at(`mv -T ${STATE} ${STATE}.moving`),
    calls.findIndex((c) => c.includes("config device add agent-control orch-state")),
    at(`find ${STATE}.moving -mindepth 1 -maxdepth 1 -exec cp -a -t ${STATE} {} +`),
    at(`rm -r -f ${STATE}.moving`),
    calls.findIndex((c) => c.endsWith("-- systemctl restart forge-orchestrator")),
  ];
  assert.ok(steps.every((s, i) => s >= 0 && (i === 0 || s > steps[i - 1])), `${steps}\n${calls.join("\n")}`);
});

test("a control whose state was set aside by an interrupted converge gets it back, mounted or not yet", async () => {
  const cfg = config();
  for (const mounted of [false, true]) {
    const { fake, ctx } = setup([settingAside(true)]);
    mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    existingControl(fake, mounted ? { "orch-state": { type: "disk", source: stateDir(), path: STATE } } : {});
    await convergeControl(ctx, cfg, member(cfg, CONTROL));
    const calls = flat(ctx);
    assert.ok(calls.includes(`${ROOT}find ${STATE}.moving -mindepth 1 -maxdepth 1 -exec cp -a -t ${STATE} {} +`), calls.join("\n"));
    assert.ok(!calls.includes(`${ROOT}mv -T ${STATE} ${STATE}.moving`));
    assert.equal(fake.expandedDevices("agent-forge", CONTROL)["orch-state"]?.source, stateDir());
    rmSync(stateDir(), { recursive: true, force: true });
  }
});

test("a control with its own state while the host folder holds one too: refused, nothing moved nor mounted", async () => {
  const cfg = config();
  const { fake, ctx } = setup([localState(`${STATE}/cursor\n`)]);
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  writeFileSync(join(stateDir(), "cursor"), "12\n");
  existingControl(fake);
  await assert.rejects(convergeControl(ctx, cfg, member(cfg, CONTROL)),
    /agent-control keeps an orchestrator state in \/var\/lib\/forge-orch\/state, and .* holds one too/);
  const calls = flat(ctx);
  assert.ok(!calls.some((c) => c.includes(`mv -T ${STATE}`) || c.includes("device add agent-control orch-state")), calls.join("\n"));
  assert.equal(readFileSync(join(stateDir(), "cursor"), "utf8"), "12\n");
});

test("a control already mounted: nothing moved, the service not stopped, the ACL set again", async () => {
  const cfg = config();
  const { fake, ctx } = setup();
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  existingControl(fake, { "orch-state": { type: "disk", source: stateDir(), path: STATE } });
  await convergeControl(ctx, cfg, member(cfg, CONTROL));
  const calls = flat(ctx);
  assert.ok(!calls.some((c) => c.endsWith("-- systemctl stop forge-orchestrator") || c.includes(`mv -T ${STATE}`) || c.includes("device add agent-control orch-state")),
    calls.join("\n"));
  assert.ok(calls.includes(`${ROOT}setfacl -R -m u:forge-orch:rwX -m d:u:forge-orch:rwX ${STATE}`));
});

test("a ticket base that holds the orchestrator's state is refused", () => {
  const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 },
    tickets: { base: "~/.local/share/agent-forge/orchestrator" } } });
  assert.throws(() => ticketsBase(cfg.project!), /holds forge's orchestrator state/);
});

// The size chosen by forge project (first-install spec, §6.3, step 3).
test("project.control.memory is the control container's limit at its launch", async () => {
  const cfg = parseConfig("/c.json", {
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" }, control: { memory: "2GiB" } },
  });
  const { ctx } = setup(NO_CLONE);
  await provisionControl(ctx, cfg, member(cfg, CONTROL));
  const launch = flat(ctx).find((l) => l.includes(" launch "))!;
  assert.ok(launch.includes("-c limits.memory=2GiB"), launch);
});

test("a size changed since reaches the running containers at the next converge; an unchanged one is not set again", async () => {
  const cfg = parseConfig("/c.json", {
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1, memory: "2GiB" }, tickets: { base: "~/tickets" }, control: { memory: "3GiB" } },
  });
  const { fake, ctx } = setup();
  const name = executorName(1);
  fake.addInstance("agent-forge", name, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "executor", "limits.memory": "4GiB" },
    devices: { "origin-web": { type: "disk" }, "team-web": { type: "disk" } },
  });
  fake.addInstance("agent-forge", CONTROL, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control", "limits.memory": "3GiB" },
    devices: { tickets: { type: "disk", source: join(home, "tickets"), path: TICKETS_MOUNT } },
  });
  await convergeExecutor(ctx, cfg, member(cfg, name));
  await convergeControl(ctx, cfg, member(cfg, CONTROL));
  assert.equal(fake.instances.get("agent-forge")!.get(name)!.config["limits.memory"], "2GiB");
  assert.ok(!flat(ctx).some((c) => c.includes(`config set ${CONTROL} limits.memory`)), flat(ctx).join("\n"));
});

// #190, point 6 : le manifeste ne se pose qu'après un redémarrage réussi.
test("a restart that fails leaves the old manifest: the next converge installs and restarts again (#190, point 6)", async () => {
  const repo = mkdtempSync(join(tmpdir(), "forge-repo-copy-"));
  try {
    for (const d of ["containers", "shared"]) cpSync(join(REPO, d), join(repo, d), { recursive: true });
    process.env.FORGE_REPO_DIR = repo;
    const cfg = controlConfig("T");
    const { fake, ctx } = setup();
    await provisionControl(ctx, cfg, member(cfg, CONTROL));
    appendFileSync(join(repo, "containers", "control", "src", "orchestrator", "tick.ts"), "\n// changé\n");
    const failing = fakeContext({ incus: fake, rules: [{ match: "-- systemctl restart forge-orchestrator", code: 1, stderr: "failed" }, ...ACTIVE, ...IDENTITY] });
    await assert.rejects(convergeControl(failing, cfg, member(cfg, CONTROL)));
    const again = fakeContext({ incus: fake, rules: [...ACTIVE, ...IDENTITY] });
    await convergeControl(again, cfg, member(cfg, CONTROL));
    assert.equal(restarts(again).length, 1);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    delete process.env.FORGE_REPO_DIR;
  }
});

// #190, point 9 : un `lfs` changé ne s'applique pas à un clone déjà là.
test("converge says when a repository's lfs no longer matches its clone, and leaves the clone alone (#190, point 9)", async () => {
  const cfg = config({ web: { repo: "o/web", lfs: true }, api: { repo: "o/api" } });
  const name = executorName(1);
  const { fake, ctx } = setup([{ match: "/workspace/web config --local --get filter.lfs.smudge", stdout: "git-lfs smudge --skip -- %f\n" },
    { match: "/workspace/api config --local --get filter.lfs.smudge", stdout: "git-lfs smudge --skip -- %f\n" }]);
  fake.addInstance("agent-forge", name, {
    status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "executor" },
    devices: { "origin-web": { type: "disk" }, "team-web": { type: "disk" }, "origin-api": { type: "disk" }, "team-api": { type: "disk" } },
  });
  await convergeExecutor(ctx, cfg, member(cfg, name));
  const notes = ctx.out_lines.filter((l) => l.startsWith("NOTE:"));
  assert.equal(notes.length, 1, ctx.out_lines.join("\n"));
  assert.match(notes[0]!, /web.*lfs/);
  assert.ok(!flat(ctx).some((c) => c.includes("lfs install --local") || c.includes("git clone")), flat(ctx).join("\n"));
});

const studioDir = "/var/lib/forge-orch/studio";
function studioConfig() {
  return parseConfig("/config", { project: {
    repositories: { web: { repo: "o/web" } }, executors: { count: 1 },
    tickets: { base: "~/tickets", studio: {
      origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "web", credential: "~/studio-token",
    } },
  } });
}

test("Studio installs a private origin-bound credential only in the control; removal clears the old copy", async () => {
  const cfg = studioConfig();
  const sample = "test-value-generated-for-provisioning";
  writeFileSync(join(home, "studio-token"), sample, { mode: 0o600 });
  const { fake, ctx } = setup(NO_CLONE);
  await provisionControl(ctx, cfg, member(cfg, CONTROL));
  const transfers = ctx.calls.filter((_, i) => ctx.execOptions[i]?.input === sample);
  assert.equal(transfers.length, 1);
  const transfer = transfers[0]!;
  assert.ok(transfer.at(-1)!.startsWith(studioDir + "/credential-"));
  assert.match(transfer.at(-1)!, /[0-9a-f]{64}$/);
  assert.ok(transfer.join(" ").includes("--user 1002 --group 1002"));
  assert.ok(transfer.some(arg => arg.includes("mode: 0o600") && arg.includes("renameSync")));
  const calls = flat(ctx);
  assert.ok(calls.some(c => c.endsWith(`-m 0700 ${studioDir}`)));
  assert.ok(![...calls, ...ctx.err_lines, ...ctx.out_lines].some(c => c.includes(sample)));
  const unit = fake.files.get(`agent-forge/${CONTROL}${UNIT}`)!.content;
  assert.ok(unit.includes("--base ") && unit.includes("--studio "));
  const clean = config();
  const again = fakeContext({ incus: fake, rules: [{ match: `test -d ${studioDir}`, code: 0 }, ...IDENTITY, NO_OLD_ADAPTER] });
  await convergeControl(again, clean, member(clean, CONTROL));
  assert.ok(flat(again).some(c => c.endsWith(`rm -rf ${studioDir}`)));
});

test("Studio refuses public credentials and symlinks before provisioning", async () => {
  const { fake, ctx } = setup(NO_CLONE);
  const token = join(home, "studio-token");
  writeFileSync(token, "private-sample", { mode: 0o644 });
  const cfg = studioConfig();
  const refused = () => assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)), /studio.credential/);
  await refused();
  rmSync(token);
  writeFileSync(join(home, "other"), "private-sample", { mode: 0o600 });
  symlinkSync(join(home, "other"), token);
  await refused();
  rmSync(token);
  // Une seconde entrée dans la base exposerait le même inode au setfacl récursif.
  mkdirSync(join(home, "tickets"));
  linkSync(join(home, "other"), join(home, "tickets", "alias"));
  cfg.project!.tickets.studio!.credential = "~/other";
  await refused();
  assert.equal(fake.instances.get("agent-forge")!.get(CONTROL), undefined);
});

test("Studio refuses a host token inside a mounted directory before sharing files or changing permissions", async () => {
  const cfg = studioConfig();
  const directories = ["tickets", ".local/share/agent-forge/briefs", "workspaces", "mirrors", ".local/share/agent-forge/orchestrator"];
  for (const directory of directories) {
    const path = join(home, directory);
    mkdirSync(path, { recursive: true });
    const alias = join(home, "token-folder");
    symlinkSync(path, alias);
    writeFileSync(join(path, "sample"), "test-file", { mode: 0o600 });
    cfg.project!.tickets.studio!.credential = join(alias, "sample");
    const { ctx } = setup(NO_CLONE);
    await assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)), /studio.credential.*mounted/);
    assert.equal(ctx.calls.length, 0);
    rmSync(alias);
  }
});

test("Studio checks the existing control mounts before updating ACLs or installing a token", async () => {
  const cfg = studioConfig();
  const previous = join(home, "previous");
  mkdirSync(previous, { mode: 0o700 });
  writeFileSync(join(previous, "sample"), "test-file", { mode: 0o600 });
  writeFileSync(join(home, "studio-token"), "test-file", { mode: 0o600 });
  for (const [device, mount, credential, reason] of [
    ["tickets", TICKETS_MOUNT, join(previous, "sample"), /studio.credential.*mounted/],
    ["briefs", "/workspace/briefs", join(previous, "sample"), /studio.credential.*mounted/],
    ["tickets", TICKETS_MOUNT, "~/studio-token", /mounted ticket base.*project.tickets.base/],
  ] as const) {
    const { fake, ctx } = setup();
    cfg.project!.tickets.studio!.credential = credential;
    fake.addInstance("agent-forge", CONTROL, {
      status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "control" },
      devices: { [device]: { type: "disk", source: previous, path: mount } },
    });
    await assert.rejects(convergeControl(ctx, cfg, member(cfg, CONTROL)), reason);
    assert.ok(!flat(ctx).some(call => call.includes("setfacl") || call.includes("chgrp -R") || call.includes("file push")));
  }
});

test("Studio refuses a private token in a group-readable folder before provisioning", async () => {
  const folder = join(home, "studio");
  mkdirSync(folder, { mode: 0o700 });
  chmodSync(folder, 0o750);
  writeFileSync(join(folder, "token"), "private-sample", { mode: 0o600 });
  const cfg = studioConfig();
  cfg.project!.tickets.studio!.credential = join(folder, "token");
  const { ctx } = setup(NO_CLONE);
  await assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)), /credential.*directory.*0700/);
  assert.equal(ctx.calls.length, 0);
});

test("a missing Studio credential directory gives a public diagnostic", async () => {
  const cfg = studioConfig();
  cfg.project!.tickets.studio!.credential = join(home, "PRIVATE-PATH", "token");
  const { ctx } = setup(NO_CLONE);
  await assert.rejects(provisionControl(ctx, cfg, member(cfg, CONTROL)),
    (e: Error) => /studio.credential/.test(e.message) && !e.message.includes("PRIVATE-PATH"));
});

// An executor whose every `incus exec` and `incus file` never answers, as a VM's
// agent can: a call with a bound ends at it, as the real exec does (code 124,
// `timedOut`); a call without one never returns. `endless`: the call answers
// without end instead, so a call with an output bound is cut there (`tooLarge`).
function silentExecutor(ctx: ReturnType<typeof fakeContext>, name: string, mode: "silent" | "endless") {
  const exec = ctx.exec;
  ctx.exec = (argv, opts) => {
    const into = (argv.includes("exec") || argv.includes("file")) && argv.some((a) => a === name || a.startsWith(`${name}/`));
    if (!into) return exec(argv, opts);
    ctx.calls.push(argv);
    if (mode === "endless" && opts?.maxOutputBytes !== undefined) {
      return Promise.resolve({ code: 125, stdout: "x".repeat(16), stderr: "", tooLarge: true });
    }
    if (opts?.timeoutMs !== undefined) return Promise.resolve({ code: 124, stdout: "", stderr: "", timedOut: true });
    return new Promise(() => {});
  };
}

// Reason 3: converge does not hang on an executor that never answers, or answers
// without end; it ends with a refusal that names the executor.
test("converging an executor that never answers, or answers without end, ends with a refusal naming it", { timeout: 10_000 }, async () => {
  for (const mode of ["silent", "endless"] as const) {
    const cfg = config({ web: { repo: "o/web" } });
    const { fake, ctx } = setup();
    const name = executorName(1);
    fake.addInstance("agent-forge", name, {
      status: "Running", profiles: ["agent-forge"], config: { "user.forge.role": "executor" },
      devices: { "origin-web": { type: "disk" }, "team-web": { type: "disk" } },
    });
    silentExecutor(ctx, name, mode);
    await assert.rejects(convergeExecutor(ctx, cfg, member(cfg, name)),
      (e: Error) => e.message.includes(name) && (mode === "silent" ? /timed out/ : /larger than/).test(e.message), mode);
  }
});

// Le texte poussé dans la VM de tout projet ne nomme pas le hook de ce dépôt ni ses règles :
// un agent d'un autre projet s'y verrait interdire ce que le mainteneur lui a accordé.
test("the VM section pushed to every project names neither pre-bash nor this repository's rules", () => {
  const text = placeSection({ role: "executor", kind: "vm", installed: [], pending: [] });
  assert.doesNotMatch(text, /pre-bash/);
  assert.doesNotMatch(text, /suppression récursive|privilégié|bind-mount/);
  assert.match(text, /sudo/);
});
