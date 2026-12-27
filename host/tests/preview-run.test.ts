// forge-host team preview run (spec 2026-12-14-host-preview-design.md, §6, §7.3) : le commit lancé dans le
// container d'aperçu, par la liste de lancement de l'hôte ; la sortie des services jusqu'au terminal ; la fin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, RULES, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";
import { PREVIEW } from "../src/services/project/provision.ts";
import { boundedLines, pauseOrder, type Streamed, type Streamer } from "../src/services/project/preview-run.ts";
import { markPreviewLockStopping, previewLockHolder, readPreviewState, takePreviewLock, writePreviewState } from "../src/services/project/preview-state.ts";
import { clonePreview } from "../src/services/project/provision.ts";
import { PassThrough } from "node:stream";
import { hasLaunch, migrateLaunch, readLaunch, writeLaunch } from "../src/services/project/launch.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { previewRepository } from "../../shared/src/ticket/previewed.ts";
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

// `launch`: a bare list is the file of before (one for the project); a record is the lists by repository.
function previewProject(launch: unknown = LAUNCH, repositories: string[] = ["web"]) {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: Object.fromEntries(repositories.map((r) => [r, { repo: `o/${r}` }])), executors: { count: 1 } },
  }));
  writeFileSync(join(home, "agent-forge", "launch.json"), JSON.stringify(launch));
  for (const r of repositories) for (const dir of [repoOriginMirror(r), repoTeamMirror(r)]) mkdirSync(dir, { recursive: true });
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
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  fake.addInstance("agent-forge", "agent-executor-1", { status: "Running", config: { "user.forge.role": "executor" } });
  return fake;
}

// Un faux incus exec suivi : chaque ligne de commande de la liste répond ses lignes et son code ; `forever`
// tourne jusqu'à son arrêt (143).
type Script = Record<string, { lines?: string[]; code?: number; forever?: boolean }>;
function streamer(script: Script) {
  const calls: string[][] = [], killed: string[] = [], inputs: (string | undefined)[] = [];
  const stream: Streamer = (argv, input) => {
    calls.push(argv); inputs.push(input);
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
  return { stream, calls, killed, inputs };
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
  assert.equal(await cmdTeam(ctx, ["preview", "run", "T-24"], { ports: "3000=49213", run: { stream: s.stream, onSignal: noSignal, record: async () => 0 } }), 0);
  const calls = flat(ctx);
  assert.ok(calls.some((c) => c.includes("git clone") && c.includes("/forge/teams/web.git")), calls.join("\n"));
  assert.ok(calls.some((c) => c.includes(`checkout --detach ${TOP}`)));
  assert.deepEqual(s.calls.map((a) => a.at(-1)), ["pnpm install", "pnpm dev", "mailpit"]);
  const web = s.calls[1]!.join(" ");
  for (const part of [`exec ${PREVIEW}`, "--user 1001", "--cwd /home/aiuser/preview/apps/web", "-- /usr/local/bin/forge-preview-run --env-stdin pnpm dev"]) assert.ok(web.includes(part), `${part} in ${web}`);
  // The preview's addresses reach the step on stdin, not in an argument.
  assert.ok(!web.includes("http://127.0.0.1"), web);
  const urls = Object.fromEntries(s.inputs[1]!.split("\n").filter(Boolean).map((l) => [l.split(" ")[0], Buffer.from(l.split(" ")[1]!, "base64").toString()]));
  assert.deepEqual(urls, { FORGE_PREVIEW_URL_3000: "http://127.0.0.1:49213", FORGE_PREVIEW_URL_8025: "http://127.0.0.1:8025" });
  assert.ok(ctx.out_lines.includes("[Portail] ready"));
  assert.equal(preview(fake)!.status, "Stopped");
});

// Raisons 2 et 3 : le commit montré, que forge ship relira, n'est noté qu'une fois ses pages prêtes (un aperçu
// dont la page ne répond jamais ne compte pas comme vu), avec son dépôt, et une seule fois par commit.
test("the commit is noted on the ticket with its repository once its pages answer, never before, and once per commit", async () => {
  const runOnce = async (opts: { answers: boolean; comments?: unknown[] }) => {
    previewProject();
    const fake = host();
    const ticket = { ...JSON.parse(TICKET), comments: opts.comments ?? [] };
    const ctx = fakeContext({ incus: fake, rules: [{ match: "forge-team ticket T-24 --json", stdout: JSON.stringify(ticket) }, ...rules()] });
    const noted: string[][] = [];
    let hangUp!: () => void, asked = 0;
    const s = streamer({ "pnpm dev": { forever: true }, mailpit: { forever: true } });
    const run = cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, pollMs: 1,
      onSignal: (stop) => { hangUp = stop; return () => {}; },
      listening: async () => { asked++; return opts.answers; },
      record: async (_: unknown, ticket: string, commit: string, repository: string) => { noted.push([ticket, commit, repository]); return 0; } } });
    while (asked < (opts.answers ? 1 : 3)) await new Promise((r) => setImmediate(r));
    // La note part après la sonde : quelques tours pour qu'elle arrive.
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    hangUp();
    assert.equal(await run, 130);
    // Une note tardive (après la fin du run) compterait aussi.
    await new Promise((r) => setTimeout(r, 30));
    return noted;
  };
  assert.deepEqual(await runOnce({ answers: false }), []);
  assert.deepEqual(await runOnce({ answers: true }), [["T-24", TOP, "web"]]);
  const seen = [{ author: "orchestrator", kind: "note", text: `[forge preview] T-24 at ${TOP} in web` }];
  assert.deepEqual(await runOnce({ answers: true, comments: seen }), []);
});

// Raison 3 : un seul run à la fois. Un second, quand le premier vit, est refusé avant de toucher au container ;
// le verrou d'un run parti est repris.
test("a second run is refused while one runs, without touching the container, and the lock of a gone run is taken over", async () => {
  previewProject();
  const fake = host();
  const { previewLockPath } = await import("../src/services/config/paths.ts");
  mkdirSync(dirname(previewLockPath()), { recursive: true });
  writeFileSync(previewLockPath(), `${process.ppid}\n`);
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({});
  await assert.rejects(cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: noSignal } }), /already runs/);
  assert.equal(preview(fake), undefined);
  assert.deepEqual(s.calls, []);
  writeFileSync(previewLockPath(), "999999999\n");
  assert.equal(await cmdTeam(fakeContext({ incus: fake, rules: rules() }), ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: noSignal, record: async () => 0 } }), 0);
  assert.equal(existsSync(previewLockPath()), false);
});

// Raison 3 : un signal avant le démarrage des services (pendant la préparation) ne lance aucun service et arrête
// le container.
test("a signal before the services start runs none of them and stops the container", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  let hangUp!: () => void;
  const s = streamer({});
  const run = cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: (stop) => { hangUp = stop; return () => {}; },
    available: async () => { hangUp(); return 8 * 2 ** 30; } } });
  assert.equal(await run, 130);
  assert.deepEqual(s.calls, []);
  assert.notEqual(preview(fake)?.status, "Running");
});

// Raison 3 : sans connexion relayée depuis le temps dit, l'aperçu s'arrête seul, services et container.
test("a preview without a relayed connection for its idle time stops by itself", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({ "pnpm dev": { forever: true }, mailpit: { forever: true } });
  const run = cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: noSignal, record: async () => 0,
    listening: async () => true, activity: () => 0, idle: { checkMs: 5, idleMs: 1000 } } });
  const late = new Promise<never>((_, no) => setTimeout(() => no(new Error("the preview did not stop")), 30_000).unref());
  assert.equal(await Promise.race([run, late]), 130);
  assert.deepEqual(s.killed.sort(), ["mailpit", "pnpm dev"]);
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

// Raison 3 : le ticket d'un dépôt lance la liste de ce dépôt, pas celle du premier du projet ; le terminal dit le
// dépôt, le ticket et le commit.
test("a ticket runs the launch list of its own repository, and the terminal says repository, ticket and commit", async () => {
  previewProject({ api: { setup: [], services: [{ name: "Api", run: "pnpm api", url: "http://localhost:4000" }] }, web: LAUNCH }, ["api", "web"]);
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({});
  assert.equal(await cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: noSignal, record: async () => 0 } }), 0);
  assert.deepEqual(s.calls.map((a) => a.at(-1)), ["pnpm install", "pnpm dev", "mailpit"]);
  assert.ok(ctx.out_lines.some((l) => l.includes("web") && l.includes("T-24") && l.includes(TOP.slice(0, 12))), ctx.out_lines.join("\n"));
});

// Raison 3 : un dépôt sans liste ne se prévisualise pas : refusé avant le container, le terminal le dit.
test("a ticket whose repository has no launch list is refused before the preview container", async () => {
  previewProject({ api: LAUNCH }, ["api", "web"]);
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({});
  await assert.rejects(cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: noSignal } }), /web has no launch list/);
  assert.equal(preview(fake), undefined);
  assert.deepEqual(s.calls, []);
});

// Raison 2 : la liste d'un projet d'avant (une pour tout le projet) devient celle de son premier dépôt, sans geste ; le
// fichier est réécrit, et la liste d'un autre dépôt n'existe pas pour autant.
test("the launch list of a project from before becomes its first repository's", () => {
  previewProject(LAUNCH, ["api", "web"]);
  const p = loadConfig(configPath()).project!;
  assert.equal(hasLaunch(p, "web"), false);
  assert.deepEqual(readLaunch(p, "api"), LAUNCH);
  assert.equal(readLaunch(p, "web"), null);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(home, "agent-forge", "launch.json"), "utf8"))), ["api"]);
  assert.equal(migrateLaunch(p), null);
});

// Raison 2 : un projet dont project.executors.env servait l'aperçu est prévenu une fois (puis seulement si le texte change),
// avec quoi recopier où ; la valeur n'est ni lue ni dite.
test("a project with executors.env is told once the preview no longer reads it, and where to copy the variables", async () => {
  previewProject();
  const cfg = JSON.parse(readFileSync(join(home, "agent-forge", "config.json"), "utf8"));
  cfg.project.executors.env = join(home, "missing.env");
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify(cfg));
  const launch = async () => {
    const ctx = fakeContext({ incus: host(), rules: rules() });
    assert.equal(await cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: streamer({}).stream, onSignal: noSignal, record: async () => 0 } }), 0);
    return ctx.err_lines.filter((l) => l.includes("project.executors.env"));
  };
  const first = await launch();
  assert.equal(first.length, 1);
  assert.ok(first[0]!.includes("preview-env.write"), first[0]);
  assert.equal((await launch()).length, 0);
  // Un texte qui change se dit de nouveau : l'empreinte gardée n'est plus la sienne.
  writeFileSync(join(home, "agent-forge", "executors-env-notice"), "stale\n");
  assert.equal((await launch()).length, 1);
});

// Sans argument, rien ne se lance : un ticket ou --main.
test("a preview without a ticket nor --main is refused", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  await assert.rejects(cmdTeam(ctx, ["preview", "run"], { run: { onSignal: noSignal } }), /takes a ticket or --main/);
  assert.equal(preview(fake), undefined);
});

// --main (spec §6.3) : la branche de base du premier dépôt, lue dans le miroir d'origine, lancée par la liste de
// ce dépôt ; aucune note sur un ticket (record jamais appelé).
test("--main previews the base branch of the first repository, from the origin mirror, noted on no ticket", async () => {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web", base: "main" } }, executors: { count: 1 } },
  }));
  writeFileSync(join(home, "agent-forge", "launch.json"), JSON.stringify(LAUNCH));
  mkdirSync(repoOriginMirror("web"), { recursive: true });
  mkdirSync(repoTeamMirror("web"), { recursive: true });
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const s = streamer({ "pnpm install": { lines: ["installed"] }, "pnpm dev": { lines: ["ready"] }, mailpit: { lines: ["listening"] } });
  let recorded = 0;
  const code = await cmdTeam(ctx, ["preview", "run", "--main"], { run: { stream: s.stream, onSignal: noSignal, record: async () => { recorded++; return 0; } } });
  assert.equal(code, 0);
  assert.equal(recorded, 0); // --main ne note rien sur un ticket
  const said = ctx.out_lines.join("\n");
  assert.ok(said.includes("--main"), said);
  assert.ok(said.includes(BASE.slice(0, 12)), said);
  // Le clone vient du miroir d'origine (origin), pas du miroir d'équipe.
  const clone = flat(ctx).find((c) => c.includes("git clone"));
  assert.ok(clone !== undefined && clone.includes("/forge/origins/web.git"), clone ?? "no clone");
});

// Raison 3 : le Mac et l'hôte s'accordent sur le dépôt qu'un ticket lance : le premier, dans l'ordre du ticket, qui a une
// sous-tâche d'implémentation non annulée.
test("the repository a ticket previews is the first with a live implementation sub-task", () => {
  const sub = (repository: string, status = "done", kind = "implementation") => ({ kind, repository, status });
  const repos = [{ name: "api" }, { name: "web" }];
  assert.equal(previewRepository(repos, [sub("web"), sub("api", "cancelled")]), "web");
  assert.equal(previewRepository(repos, [sub("api", "done", "fix"), sub("web")]), "web");
  assert.equal(previewRepository(repos, [sub("api"), sub("web")]), "api");
  assert.equal(previewRepository(repos, []), null);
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

// Raison 1 : le contrôle répond ce que sa base dit, que le Pilote peut écrire. Un dépôt que le projet ne déclare
// pas deviendrait un chemin de l'hôte où son git lirait ; un id de sous-tâche qui n'en est pas une, une réf.
// Refusés avant tout git de l'hôte.
test("a ticket naming an undeclared repository, or a sub-task id that is not one, is refused before any host git", async () => {
  for (const [repo, id] of [["x/../../../workspaces/agent-control/evil", "T-24.2"], ["web", "T-24.2^{tree}"]] as const) {
    previewProject();
    const fake = host();
    const bad = JSON.parse(TICKET);
    bad.ticket.repositories[0].name = repo;
    for (const st of bad.subtasks) st.repository = repo;
    bad.subtasks[1].id = id;
    const ctx = fakeContext({ incus: fake, rules: [{ match: "forge-team ticket T-24 --json", stdout: JSON.stringify(bad) }, ...rules()] });
    await assert.rejects(cmdTeam(ctx, ["preview", "run", "T-24"], { run: { onSignal: noSignal } }), /nothing run/, repo);
    assert.ok(!flat(ctx).some((c) => c.includes("rev-parse")), repo);
    assert.equal(preview(fake), undefined);
  }
});

// Raison 1 : un service qui écrit une ligne sans fin ne fait pas grossir la mémoire de l'hôte : la ligne est
// coupée dès sa limite, le reste jeté jusqu'au saut suivant.
test("an endless line is cut at its bound as it comes, and the next line comes whole", async () => {
  const out = new PassThrough(), err = new PassThrough();
  const it = boundedLines([out, err])[Symbol.asyncIterator]();
  out.write("x".repeat(5000));
  // La tête arrive avant tout saut de ligne : rien n'attend la fin de la ligne.
  const head = await Promise.race([it.next(), new Promise<never>((_, no) => setTimeout(() => no(new Error("the head waited for a newline")), 30_000).unref())]);
  assert.equal(head.value.length, 2001);
  out.write("y".repeat(5000));
  out.end("\nok\n");
  err.end();
  const got: string[] = [];
  for (let r = await it.next(); !r.done; r = await it.next()) got.push(r.value);
  assert.deepEqual(got, ["ok"]);
});

// Raison 1 : le commit cloné est un hash, rien d'autre n'atteint l'argv de git dans le container.
test("clonePreview refuses what is not a commit hash before any incus exec", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const p = { repositories: { web: { repo: "o/web", lfs: false } } } as unknown as Parameters<typeof clonePreview>[1];
  await assert.rejects(clonePreview(ctx, p, "web", "team", "--upload-pack=touch /tmp/x"), /not a commit/);
  assert.deepEqual(ctx.calls, []);
});

// Raison 1 : pipe ne relaie qu'un port de l'aperçu qui tourne maintenant, et seulement dans le container d'aperçu,
// par forge-pipe : sans aperçu, un autre port, un port mal écrit, rien n'est lancé.
test("pipe forwards only a port of the preview that runs now, into the preview container", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  const refused = async (port: string, why: RegExp) => {
    const c = fakeContext({ incus: fake, rules: rules() });
    await assert.rejects(cmdTeam(c, ["preview", "pipe", port]), why, port);
    assert.deepEqual(c.attachCalls, [], port);
  };
  await refused("3000", /no preview runs/);
  let hangUp!: () => void;
  const s = streamer({ "pnpm dev": { forever: true }, mailpit: { forever: true } });
  const run = cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: (stop) => { hangUp = stop; return () => {}; } } });
  while (s.calls.length < 3) await new Promise((r) => setImmediate(r));
  for (const [port, why] of [["22", /takes a port/], ["03000", /takes a port/], ["70000", /takes a port/], ["3000;id", /takes a port/], ["3001", /not a port the running preview forwards/]] as const) {
    await refused(port, why);
  }
  const ok = fakeContext({ incus: fake, rules: rules() });
  assert.equal(await cmdTeam(ok, ["preview", "pipe", "8025"]), 0);
  assert.equal(ok.attachCalls.length, 1);
  const argv = ok.attachCalls[0]!.argv.join(" ");
  for (const part of [`exec ${PREVIEW}`, "--user 1001", "-- /usr/local/bin/forge-pipe 8025"]) assert.ok(argv.includes(part), `${part} in ${argv}`);
  hangUp();
  assert.equal(await run, 130);
  await refused("8025", /no preview runs/);
});

// Raison 1 : un fichier d'état resté là ne relaie rien : son processus parti, il ne compte pas ; et sans le
// container d'aperçu de forge qui tourne, pipe refuse.
test("a state file whose run is gone counts as none, and pipe needs forge's preview container running", async () => {
  previewProject();
  writePreviewState({ pid: 4_000_000, ports: [3000] });
  assert.equal(readPreviewState(undefined, () => false), null);
  // Un pid réutilisé après un redémarrage de l'hôte : vivant, mais d'une autre identité de démarrage.
  writePreviewState({ pid: process.pid, ports: [3000], identity: "11111111-1111-1111-1111-111111111111 5" });
  assert.equal(readPreviewState(undefined, () => true, () => "22222222-2222-2222-2222-222222222222 5"), null);
  assert.notEqual(readPreviewState(undefined, () => true, () => "11111111-1111-1111-1111-111111111111 5"), null);
  writePreviewState({ pid: process.pid, ports: [3000] });
  const fake = host();
  fake.addInstance("agent-forge", PREVIEW, { status: "Running", config: { "user.forge.role": "executor" } });
  const ctx = fakeContext({ incus: fake, rules: rules() });
  await assert.rejects(cmdTeam(ctx, ["preview", "pipe", "3000"]), /does not run/);
  assert.deepEqual(ctx.attachCalls, []);
});

// Un hôte de trois exécuteurs : 1 libre, 2 sur une mission dont la session a démarré tôt, 3 plus tard.
function busyHost(): FakeIncus {
  const fake = host();
  const mission = (subtask: string) => JSON.stringify({ kind: "implementation", ticket: "T-31", subtask, repository: "web", branch: `agent/${subtask}`, base: "origin/main" });
  for (const [name, subtask, at] of [["agent-executor-2", "T-31.1", "2026-12-16T08:00:00Z"], ["agent-executor-3", "T-31.2", "2026-12-16T09:00:00Z"]] as const) {
    fake.addInstance("agent-forge", name, { status: "Running", config: { "user.forge.role": "executor", "user.forge.mission": mission(subtask),
      "user.forge.sessions": JSON.stringify([{ id: null, at }]) } });
  }
  return fake;
}
function room(free: number[], answers: number[]) {
  const ctx = fakeContext({ incus: busyHost(), rules: rules(), answers });
  const paused: string[] = [], resumed: string[] = [];
  let i = 0;
  const run = {
    available: async () => free[Math.min(i++, free.length - 1)]! * 2 ** 30,
    pause: async (name: string) => { paused.push(name); },
    resume: async (name: string) => { resumed.push(name); return `Resumed ${name}`; },
  };
  return { ctx, paused, resumed, run };
}
function projectOf(executors: number) {
  previewProject();
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({
    project: { repositories: { web: { repo: "o/web" } }, executors: { count: executors } },
  }));
}

// Raison 7 : l'ordre proposé : les libres d'abord, puis la session la plus récente.
test("the preview proposes the free executors first, then those whose session started last", () => {
  const order = pauseOrder([
    { name: "e2", busy: true, since: "2026-12-16T08:00:00Z" }, { name: "e1", busy: false }, { name: "e3", busy: true, since: "2026-12-16T09:00:00Z" },
  ]);
  assert.deepEqual(order.map((m) => m.name), ["e1", "e3", "e2"]);
});

// Raisons 3 et 4 : à court de mémoire, chaque oui met en pause le suivant et relit la mémoire, jusqu'à la place ;
// l'aperçu tourne, puis reprend ceux qu'il a mis en pause, un par un. Jamais le contrôle.
test("short of memory, each yes pauses the next executor until the preview fits, and its end resumes them", async () => {
  projectOf(3);
  const r = room([1, 1, 3], [1, 1]);
  const s = streamer({});
  assert.equal(await cmdTeam(r.ctx, ["preview", "run", "T-24"], { run: { ...r.run, stream: s.stream, onSignal: noSignal, record: async () => 0 } }), 0);
  assert.deepEqual(r.paused, ["agent-executor-1", "agent-executor-3"]);
  assert.deepEqual(r.resumed, ["agent-executor-1", "agent-executor-3"]);
  assert.ok(s.calls.length > 0);
});

// Raison 4 : un non ne met rien en pause et ne démarre rien ; ceux déjà mis en pause par cet aperçu reprennent.
test("a no starts nothing, and the executors this preview paused resume", async () => {
  projectOf(3);
  const r = room([1, 1], [1, 2]);
  const s = streamer({});
  await assert.rejects(cmdTeam(r.ctx, ["preview", "run", "T-24"], { run: { ...r.run, stream: s.stream, onSignal: noSignal } }), /Nothing started/);
  assert.deepEqual(r.paused, ["agent-executor-1"]);
  assert.deepEqual(r.resumed, ["agent-executor-1"]);
  assert.deepEqual(s.calls, []);
});

// Raison 3 : un Ctrl-C pendant l'attente du repos arrête l'aperçu avant tout, et annule la pause demandée.
test("a signal while waiting for an executor's rest starts nothing, and cancels that pause", async () => {
  projectOf(3);
  const r = room([1], [1]);
  let hangUp!: () => void;
  const s = streamer({});
  const run = cmdTeam(r.ctx, ["preview", "run", "T-24"], { run: { ...r.run, pause: (name) => { r.paused.push(name); return new Promise(() => {}); },
    stream: s.stream, onSignal: (stop) => { hangUp = stop; return () => {}; } } });
  while (r.paused.length === 0) await new Promise((res) => setImmediate(res));
  hangUp();
  const late = new Promise<never>((_, no) => setTimeout(() => no(new Error("the run did not stop")), 30_000).unref());
  assert.equal(await Promise.race([run, late]), 130);
  assert.deepEqual(r.resumed, ["agent-executor-1"]);
  assert.deepEqual(s.calls, []);
});

// Raisons 1 et 4 : sans terminal pour répondre, rien n'est mis en pause ; un exécuteur que l'humain a déjà mis en
// pause n'est ni proposé ni repris par l'aperçu.
test("without a terminal to answer nothing is paused, and an executor the human is pausing is never proposed", async () => {
  projectOf(3);
  const r = room([1, 1, 3], []);
  await assert.rejects(cmdTeam(r.ctx, ["preview", "run", "T-24"], { run: { ...r.run, onSignal: noSignal } }), /Nothing started/);
  assert.deepEqual([r.paused, r.resumed], [[], []]);
  const drained = room([1, 3], [1]);
  const fake = busyHost();
  fake.instances.get("agent-forge")!.get("agent-executor-1")!.config["user.forge.drain"] = "2026-12-16T10:00:00Z";
  const ctx = fakeContext({ incus: fake, rules: rules(), answers: [1] });
  const s = streamer({});
  assert.equal(await cmdTeam(ctx, ["preview", "run", "T-24"], { run: { ...drained.run, stream: s.stream, onSignal: noSignal, record: async () => 0 } }), 0);
  assert.deepEqual(drained.paused, ["agent-executor-3"]);
  assert.deepEqual(drained.resumed, ["agent-executor-3"]);
});

// Raison 3 : un Ctrl-C pendant la question de la pause l'emporte sur elle : rien n'est mis en pause ni lancé.
test("a signal while the pause question waits for its answer starts nothing and pauses nothing", async () => {
  projectOf(3);
  const r = room([1], []);
  r.ctx.prompt.pick = () => new Promise(() => {});
  let hangUp!: () => void, asked = false;
  const s = streamer({});
  const pick = r.ctx.prompt.pick;
  r.ctx.prompt.pick = (...a) => { asked = true; return pick(...a); };
  const run = cmdTeam(r.ctx, ["preview", "run", "T-24"], { run: { ...r.run, stream: s.stream, onSignal: (stop) => { hangUp = stop; return () => {}; } } });
  while (!asked) await new Promise((res) => setImmediate(res));
  hangUp();
  const late = new Promise<never>((_, no) => setTimeout(() => no(new Error("the run did not stop")), 30_000).unref());
  assert.equal(await Promise.race([run, late]), 130);
  assert.deepEqual([r.paused, s.calls], [[], []]);
});

// Raison 1 : pendant les étapes, avant les services, pipe ne relaie rien : l'état qui l'autorise n'existe pas encore.
test("while the steps run, before the services, no preview state lets pipe forward", async () => {
  previewProject();
  const fake = host();
  const ctx = fakeContext({ incus: fake, rules: rules() });
  let hangUp!: () => void;
  const s = streamer({ "pnpm install": { forever: true } });
  const run = cmdTeam(ctx, ["preview", "run", "T-24"], { run: { stream: s.stream, onSignal: (stop) => { hangUp = stop; return () => {}; } } });
  while (s.calls.length < 1) await new Promise((r) => setImmediate(r));
  assert.equal(readPreviewState(), null);
  await assert.rejects(cmdTeam(fakeContext({ incus: fake, rules: rules() }), ["preview", "pipe", "3000"]), /no preview runs/);
  hangUp();
  assert.equal(await run, 130);
});

// Raison 3 : le verrou d'un preview dont le pid est vivant mais d'une autre identité de démarrage (hôte redémarré) se
// reprend ; celui d'un preview qui est bien lui refuse un second run.
test("a lock whose pid another process holds after a reboot is taken over; a live one refuses a second preview", async () => {
  previewProject();
  const path = join(mkdtempSync(join(tmpdir(), "preview-lock-")), "lock");
  const A = "11111111-1111-1111-1111-111111111111 5", B = "22222222-2222-2222-2222-222222222222 5";
  await takePreviewLock(4242, path, () => true, () => A);
  assert.deepEqual(previewLockHolder(path, () => true, () => A), { pid: 4242, identity: A });
  await assert.rejects(takePreviewLock(4343, path, () => true, () => A), /already runs/);
  assert.equal(previewLockHolder(path, () => true, () => B), null);
  await takePreviewLock(4343, path, () => true, (pid) => (pid === 4242 ? B : A));
  assert.equal(previewLockHolder(path, () => true, () => A)?.pid, 4343);
});

// Raison 3 (remplacement) : un run marqué stopping (sa fin de terminal) est attendu borné ; le verrou rendu, le
// suivant le prend ; non rendu dans le temps, il refuse comme avant.
test("a stopping holder is waited for: the next run takes the lock when released, and refuses when it is not", async () => {
  previewProject();
  const path = join(mkdtempSync(join(tmpdir(), "preview-lock-")), "lock");
  const A = "11111111-1111-1111-1111-111111111111 5";
  await takePreviewLock(4242, path, () => true, () => A);
  markPreviewLockStopping(4242, path);
  // Le holder rend le verrou après 100 ms (sa fin de terminal, son container arrêté) : le suivant attend et le prend.
  const released = setTimeout(() => rmSync(path, { force: true }), 100);
  await takePreviewLock(4343, path, () => true, () => A, { ms: 5000, pollMs: 20 });
  clearTimeout(released);
  assert.equal(previewLockHolder(path, () => true, () => A)?.pid, 4343);
  // Un holder stopping qui ne rend pas le verrou dans le temps refuse le suivant, comme un holder vivant.
  markPreviewLockStopping(4343, path);
  await assert.rejects(takePreviewLock(4344, path, () => true, () => A, { ms: 200, pollMs: 20 }), /already runs/);
  assert.equal(previewLockHolder(path, () => true, () => A)?.pid, 4343);
});

// Raison 3 (T-66.2) : une liste mal formée ne refuse que le dépôt qui la porte ; l'autre se lit, se modifie, se garde.
test("a malformed launch list refuses its own repository only: the other is read, written and kept", () => {
  const bad = { setup: [{ name: "x" }], services: "nope" };
  previewProject({ web: LAUNCH, api: bad }, ["api", "web"]);
  const p = loadConfig(configPath()).project!;
  assert.throws(() => readLaunch(p, "api"), /api:/);
  assert.deepEqual(readLaunch(p, "web"), LAUNCH);
  const other = { setup: [], services: [{ name: "Web", run: "pnpm dev", url: "http://localhost:3000" }] };
  writeLaunch(p, "web", other);
  assert.deepEqual(readLaunch(p, "web"), other);
  // L'entrée mal formée n'est ni réparée ni effacée par l'écriture d'un autre dépôt.
  assert.deepEqual(JSON.parse(readFileSync(join(home, "agent-forge", "launch.json"), "utf8")).api, bad);
  assert.equal(hasLaunch(p, "web"), true);
});
