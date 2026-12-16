// forge-host team preview run (spec 2026-12-14-host-preview-design.md, §6, §7.3) : le commit lancé dans le
// container d'aperçu, par la liste de lancement de l'hôte ; la sortie des services jusqu'au terminal ; la fin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, RULES, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";
import { PREVIEW } from "../src/services/project/provision.ts";
import type { Streamed, Streamer } from "../src/services/project/preview-run.ts";
import { parseLaunch } from "../../shared/src/workstation-api/launch.ts";

useHome();

const TOP = "a".repeat(40), BASE = "b".repeat(40);
const LAUNCH = {
  setup: [{ name: "install", run: "pnpm install" }],
  services: [
    { name: "Portail", dir: "apps/web", run: "pnpm dev", url: "http://localhost:3000" },
    { name: "Mailpit", run: "mailpit", ports: [8025] },
  ],
};

function previewProject(launch: unknown = LAUNCH) {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } },
  }));
  writeFileSync(join(home, "agent-forge", "launch.json"), JSON.stringify(launch));
  for (const dir of [repoOriginMirror("web"), repoTeamMirror("web")]) mkdirSync(dir, { recursive: true });
}

const TICKET = JSON.stringify({
  ticket: { id: "T-24", title: "x", status: "validation", repositories: [{ name: "web", base: "main" }] },
  subtasks: [
    { id: "T-24.1", repository: "web", position: 1, status: "done", kind: "implementation", pr: null, text: "a" },
    { id: "T-24.2", repository: "web", position: 2, status: "done", kind: "implementation", pr: null, text: "b" },
  ],
  comments: [],
});

const rules = (freeKib = 8_000_000): ExecRule[] => [
  { match: "forge-team ticket T-24 --json", stdout: TICKET },
  { match: "rev-parse --verify --quiet refs/heads/agent/T-24.2", stdout: `${TOP}\n` },
  { match: "symbolic-ref --short HEAD", stdout: "main\n" },
  { match: "rev-parse --verify --quiet refs/heads/main", stdout: `${BASE}\n` },
  { match: "/proc/meminfo", stdout: `MemTotal: 16000000 kB\nMemAvailable:   ${freeKib} kB\n` },
  ...RULES,
];

function host(): FakeIncus {
  const fake = FakeIncus.withRuntime();
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  fake.addInstance("agent-forge", "agent-executor-1", { status: "Running", config: { "user.forge.role": "executor" } });
  return fake;
}

// Un faux incus exec suivi : chaque ligne de commande de la liste répond ses lignes et son code ; `forever`
// tourne jusqu'à son arrêt (143).
type Script = Record<string, { lines?: string[]; code?: number; forever?: boolean }>;
function streamer(script: Script) {
  const calls: string[][] = [], killed: string[] = [];
  const stream: Streamer = (argv) => {
    calls.push(argv);
    const run = argv.at(-1)!;
    const s = script[run] ?? {};
    let stop!: () => void;
    const stopped = new Promise<void>((r) => { stop = r; });
    async function* lines() {
      for (const l of s.lines ?? []) yield l;
      if (s.forever) await stopped;
    }
    const done = s.forever ? stopped.then(() => 143) : Promise.resolve(s.code ?? 0);
    const child: Streamed = { lines: lines(), done, kill: () => { killed.push(run); stop(); } };
    return child;
  };
  return { stream, calls, killed };
}

const preview = (fake: FakeIncus) => fake.instances.get("agent-forge")!.get(PREVIEW);
const flat = (ctx: ReturnType<typeof fakeContext>) => ctx.calls.map((c) => c.join(" "));
const noSignal = () => () => {};

// Raisons 1 et 3 : le haut de la pile du ticket, lu dans le miroir d'équipe, cloné dans le container depuis le
// miroir monté ; les étapes avant les services, chacun en aiuser par le lanceur, dans son dossier, avec
// l'adresse que le Mac donne ; à la fin, le container s'arrête.
test("a ticket's preview runs the top of its stack, the steps then the services, as aiuser, and stops the container at the end", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({ "pnpm dev": { lines: ["ready"] }, mailpit: { lines: ["listening"] } });
  assert.equal(await cmdTeam(ctx, ["preview", "run", "T-24"], { ports: "3000=49213", run: { stream: s.stream, onSignal: noSignal } }), 0);
  const calls = flat(ctx);
  assert.ok(calls.some((c) => c.includes("git clone") && c.includes("/forge/teams/web.git")), calls.join("\n"));
  assert.ok(calls.some((c) => c.includes(`checkout --detach ${TOP}`)));
  assert.deepEqual(s.calls.map((a) => a.at(-1)), ["pnpm install", "pnpm dev", "mailpit"]);
  const web = s.calls[1]!.join(" ");
  for (const part of [`exec ${PREVIEW}`, "--user 1001", "--cwd /home/aiuser/preview/apps/web", "FORGE_PREVIEW_URL_3000=http://localhost:49213",
    "FORGE_PREVIEW_URL_8025=http://localhost:8025", "-- /usr/local/bin/forge-preview-run pnpm dev"]) assert.ok(web.includes(part), `${part} in ${web}`);
  assert.ok(ctx.out_lines.includes("[Portail] ready"));
  assert.equal(preview(fake)!.status, "Stopped");
});

// Raison 1 : ce qu'écrit le code des agents arrive au terminal de l'humain sans séquence d'échappement.
test("a service's output reaches the terminal without an escape sequence", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({ "pnpm dev": { lines: ["\u001b]52;c;ZXZpbA==\u0007\u001b[2Jhello"] } });
  assert.equal(await cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: noSignal } }), 0);
  const line = ctx.out_lines.find((l) => l.startsWith("[Portail]"))!;
  assert.ok(line.includes("hello"));
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(line), JSON.stringify(line));
});

// Raison 3 : une étape qui échoue ne lance aucun service, et le container s'arrête.
test("a failed step starts no service and stops the container", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({ "pnpm install": { code: 1 } });
  await assert.rejects(cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: noSignal } }), /install failed/);
  assert.deepEqual(s.calls.map((a) => a.at(-1)), ["pnpm install"]);
  assert.equal(preview(fake)!.status, "Stopped");
});

// Raison 3 : la fin du terminal arrête les services suivis, puis le container, avec ce qui tourne dedans.
test("the end of the terminal stops the services, then the container", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  let hangUp!: () => void;
  const s = streamer({ "pnpm dev": { forever: true }, mailpit: { forever: true } });
  const run = cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: (stop) => { hangUp = stop; return () => {}; } } });
  while (s.calls.length < 3) await new Promise((r) => setImmediate(r));
  assert.equal(preview(fake)!.status, "Running");
  hangUp();
  assert.equal(await run, 130);
  assert.deepEqual(s.killed.sort(), ["mailpit", "pnpm dev"]);
  assert.equal(preview(fake)!.status, "Stopped");
});

// Raison 1 : jamais un démarrage que la mémoire libre de l'hôte ne tient pas. Le refus vient avant toute
// remise à zéro, et nomme l'exécuteur à mettre en pause.
test("short of memory, the run is refused before anything starts, with the executor to pause", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules(1_000_000) });
  const s = streamer({});
  await assert.rejects(cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: noSignal } }), /forge team pause agent-executor-1/);
  assert.equal(preview(fake), undefined);
  assert.ok(!flat(ctx).some((c) => c.includes("snapshot restore")));
  assert.deepEqual(s.calls, []);
});

// Raison 1 : le Mac ne nomme que les ports que la liste relaie ; un autre est refusé avant rien.
test("--ports refuses a port the launch list does not forward", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  await assert.rejects(cmdTeam(ctx, ["preview", "run", "T-24"], { ports: "22=49213", run: { onSignal: noSignal } }), /22 is not a port the launch list forwards/);
  assert.equal(preview(fake), undefined);
});

// Raison 5 : --main, la base du premier dépôt, lue et clonée depuis le miroir d'origine.
test("--main runs the base of the first repository from the origin mirror", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({});
  assert.equal(await cmdTeam(ctx, ["preview", "run"], { main: true, run: { stream: s.stream, onSignal: noSignal } }), 0);
  const calls = flat(ctx);
  assert.ok(calls.some((c) => c.includes("git clone") && c.includes("/forge/origins/web.git")), calls.join("\n"));
  assert.ok(calls.some((c) => c.includes(`checkout --detach ${BASE}`)));
});

// Raison 2 : la liste de lancement, que la console écrit et que l'hôte lit : chaque port relayé est déclaré,
// avec son numéro, une seule fois, et pas plus de huit.
test("the launch list: a service's url has its port, no port twice, at most eight forwarded", () => {
  const svc = (name: string, extra: Record<string, unknown>) => ({ name, run: "x", ...extra });
  const list = (services: unknown[]) => parseLaunch({ setup: [], services });
  assert.ok("launch" in list([svc("a", { url: "http://localhost:3000", ports: [3001] })]));
  assert.ok("error" in list([svc("a", { url: "http://localhost/" })]));
  assert.ok("error" in list([svc("a", { url: "http://localhost:3000" }), svc("b", { ports: [3000] })]));
  assert.ok("error" in list([svc("a", { ports: [80] })]));
  assert.ok("error" in list([1, 2, 3].map((n) => svc(`s${n}`, { ports: [4000 + n * 10, 4001 + n * 10, 4002 + n * 10] }))));
});
