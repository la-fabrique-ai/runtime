// forge-host team preview run (spec 2026-12-14-host-preview-design.md, §6, §7.3 ; T-46) : le commit d'un ticket
// (le haut de sa pile, dans le miroir d'équipe), ou `--main` (la branche de base du premier dépôt, dans le miroir
// d'origine), lancé dans le container d'aperçu par la liste de lancement de son dépôt, chez l'hôte : un dépôt sans
// liste ne se prévisualise pas. Les étapes une à une, puis les
// services ensemble ; leur sortie arrive au terminal, préfixée de leur nom et rendue imprimable. La fin du
// terminal (SIGHUP, SIGINT, SIGTERM), à toute étape, la fin de tous les services, ou 30 minutes sans connexion
// relayée arrêtent le container : ce qu'il a lancé s'arrête avec lui. Un seul run à la fois (un verrou). Jamais
// un démarrage que la mémoire de l'hôte ne tient pas : un refus, avec les chiffres.
import { spawn } from "node:child_process";
import { freemem, totalmem } from "node:os";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { isSubtaskId, isTicketId } from "../../../../shared/src/ticket/model.ts";
import { forwardedPorts, PORT_MAX, PORT_MIN, type Launch } from "../../../../shared/src/workstation-api/launch.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import type { ForgeConfig } from "../config/config.ts";
import { execAsAgentArgv, incus, listInstancesOrFail, type Instance } from "../incus/incus.ts";
import { mirrorTip } from "../../container-api/missions.ts";
import { TICKET_MS } from "../../workstation-api/control.ts";
import { ticketStacks, type ReplyTicket } from "./ticket-stacks.ts";
import { lastPreviewed } from "../../../../shared/src/ticket/previewed.ts";
import { readLaunch } from "./launch.ts";
import { describeEnv, exportedVars, readPreviewEnv, writePreviewFiles } from "./preview-env.ts";
import { humanClient } from "../../workstation-api/control.ts";
import { Journal, journalPath } from "../../container-api/journal.ts";
import { MISSION_KEY, readHeld, readSessionMarks, SESSIONS_KEY } from "../../container-api/missions.ts";
import { humanPause, humanResume, resumeOrphanedPauses } from "../../container-api/pause.ts";
import { pauseMarked } from "../../container-api/pause-marks.ts";
import { CONTROL, projectMembers, repoOriginMirror, repoTeamMirror } from "./project.ts";
import { repoBase } from "../git/repo-base.ts";
import { clonePreview, executorsEnvNotice, PREVIEW, PREVIEW_DIR, PREVIEW_PIPE, PREVIEW_ROLE, PREVIEW_RUNNER, preparePreview, previewInstance, previewMemory, requireProject, stopPreview, stopPreviewInstance } from "./provision.ts";
import { clearPreviewState, markPreviewLockStopping, previewActivity, processIdentity, readPreviewState, releasePreviewLock, takePreviewLock, touchPreviewActivity, writePreviewState } from "./preview-state.ts";
import { limitBytes } from "./team-memory.ts";

// Une ligne de sortie d'un service, au plus : au-delà, coupée.
const LINE_MAX = 2000;
// Une étape de la liste, au plus : au-delà, arrêtée, et rien d'autre ne se lance.
export const STEP_MS = 30 * 60 * 1000;
// Sans connexion relayée depuis ce temps, l'aperçu s'arrête (spec §4) ; vérifié chaque minute.
export const IDLE_MS = 30 * 60 * 1000;
const IDLE_CHECK_MS = 60 * 1000;
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;

/** What the preview runs: the commit, the repository and the mirror it is read from. */
export type PreviewTarget = {
  // null for `--main`: the project's base branch, noted on no ticket.
  ticket: string | null; repository: string; mirror: "origin" | "team"; sha: string; unfinished: string[];
  // Ce commit est déjà le dernier noté sur le ticket : pas une note de plus.
  noted: boolean;
};

/**
 * `--ports <c>=<m>,…`: each container port a forwarded port of the launch list, each Mac port a decimal from 1024 to
 * 65535, no container port twice. The Mac port only feeds `FORGE_PREVIEW_URL_<c>`.
 */
export function parsePorts(raw: string | undefined, launch: Launch): Map<number, number> {
  const ports = new Map<number, number>();
  if (raw === undefined || raw === "") return ports;
  const declared = new Set(forwardedPorts(launch).map((f) => f.port));
  for (const pair of raw.split(",")) {
    const m = /^(\d{1,5})=(\d{1,5})$/.exec(pair);
    if (m === null) throw new ForgeError(`--ports takes <container>=<mac>,…: ${printableText(pair).slice(0, 40)} is not one`);
    const c = Number(m[1]), mac = Number(m[2]);
    if (!declared.has(c)) throw new ForgeError(`${c} is not a port the launch list forwards (a service's url or ports)`);
    if (mac < PORT_MIN || mac > PORT_MAX) throw new ForgeError(`${mac} is not a port from ${PORT_MIN} to ${PORT_MAX}`);
    if (ports.has(c)) throw new ForgeError(`${c} is given twice in --ports`);
    ports.set(c, mac);
  }
  return ports;
}

// Le ticket, lu par le contrôle (forge-team ticket, comme forge team ticket) ; un refus nomme la cause.
async function readTicket(ctx: Context, id: string): Promise<ReplyTicket> {
  const r = await execAsAgentArgv(ctx, CONTROL, ["forge-team", "ticket", id, "--json"], { timeoutMs: TICKET_MS });
  if (r.timedOut) throw new ForgeError(`${CONTROL} did not answer in ${TICKET_MS / 1000} s`);
  if (r.code !== 0) throw new ForgeError(printableText(r.stderr.trim().replace(/^forge-team: /, "") || `forge-team exited with code ${r.code}`).slice(0, LINE_MAX));
  try {
    return JSON.parse(r.stdout) as ReplyTicket;
  } catch {
    throw new ForgeError(`${CONTROL} answered something that is not JSON`);
  }
}

/** The commit to preview: the top of a ticket's stack in the team mirror, in the repository the stack is in. */
export async function previewTarget(ctx: Context, p: ProjectConfig, what: string): Promise<PreviewTarget> {
  // `--main`: the project's first repository, at its base branch in the origin mirror (spec §6.3). Noted on no ticket.
  if (what === "--main") {
    const repository = Object.keys(p.repositories)[0];
    if (repository === undefined) throw new ForgeError("the project has no repository: nothing to show");
    const base = repoBase(p, repository);
    if (base === null) throw new ForgeError(`${repository} has no base branch yet: nothing to show`);
    const sha = await mirrorTip(ctx, repoOriginMirror(repository), `refs/heads/${base}`);
    if (sha === null) throw new ForgeError(`${base} is not in the origin mirror of ${repository} yet: nothing to show`);
    return { ticket: null, repository, mirror: "origin", sha, unfinished: [], noted: true };
  }
  if (!isTicketId(what)) throw new ForgeError("forge team preview run takes a ticket (T-24) or --main");
  const reply = await readTicket(ctx, what);
  // Le contrôle répond ce que sa base dit, que le Pilote peut écrire : un dépôt est un dépôt déclaré du projet
  // (son nom devient un chemin de l'hôte), une sous-tâche un id de sous-tâche (il devient une réf) ; rien
  // d'autre n'atteint un git de l'hôte ni le terminal.
  const stacks = ticketStacks(what, p, reply.ticket, reply.subtasks);
  const stack = stacks[0];
  if (stack === undefined) throw new ForgeError(`${what} has no sub-task with code yet: nothing to show`);
  if (!Object.hasOwn(p.repositories, stack.repository)) throw new ForgeError(`${what} names a repository the project does not declare: nothing run`);
  if (stacks.length > 1) ctx.err(`${what} touches ${stacks.length} repositories: the preview runs ${stack.repository}'s`);
  const top = stack.subtasks.at(-1)!;
  if (!isSubtaskId(top.id)) throw new ForgeError(`${what}'s top sub-task has an id that is not one: nothing run`);
  const sha = await mirrorTip(ctx, repoTeamMirror(stack.repository), `refs/heads/agent/${top.id}`);
  if (sha === null) throw new ForgeError(`agent/${top.id} is not in the team mirror yet: nothing to show`);
  const unfinished = reply.subtasks.filter((s) => s.status !== "done" && s.status !== "cancelled").map((s) => s.id).filter(isSubtaskId);
  const noted = Array.isArray(reply.comments) && lastPreviewed(reply.comments, what, stack.repository) === sha;
  return { ticket: what, repository: stack.repository, mirror: "team", sha, unfinished, noted };
}

/** An executor that runs: whether it holds a mission (its sub-task), and when its last session started. */
export type RunningExecutor = { name: string; busy: boolean; subtask?: string; since?: string };

/** The order the preview proposes to pause them: the free ones first, then those whose session started last. */
export function pauseOrder(executors: RunningExecutor[]): RunningExecutor[] {
  const busy = executors.filter((m) => m.busy).sort((a, b) => (b.since ?? "").localeCompare(a.since ?? ""));
  return [...executors.filter((m) => !m.busy), ...busy];
}

/**
 * What the preview needs (its limit) against what the host has free now (MemAvailable). The limits of the instances
 * that run are not what they use: at the default limit (75 % of the RAM each), their sum passes the RAM as soon as two
 * run, and would refuse every preview. Short, the refusal, with the numbers and what to free; null when it fits.
 */
export function previewRoom(need: number, available: number, executors: RunningExecutor[]): string | null {
  if (need <= available) return null;
  const order = [...executors.filter((m) => !m.busy), ...executors.filter((m) => m.busy)];
  const named = order.map((m) => `${m.name} (${m.busy ? "on a mission" : "free"})`).join(", ");
  return `the preview needs ${gib(need)} (project.preview.memory) and this host has ${gib(available)} free now. ` +
    (order.length > 0
      ? `Pause an executor first, its work kept: forge team pause ${order[0]!.name}. Running: ${named}.`
      : "No executor runs: lower project.preview.memory, or use a bigger host.");
}

// Les exécuteurs du projet qui tournent, libres d'abord dans le refus.
function runningExecutors(p: ProjectConfig, instances: Instance[]): RunningExecutor[] {
  return projectMembers(p).flatMap((m) => {
    const inst = instances.find((i) => i.name === m.name);
    // Déjà en pause, ou en passe de l'être par l'humain : pas à l'aperçu de la proposer, ni de la défaire.
    if (m.kind !== "executor" || inst?.status !== "Running" || pauseMarked(inst.config)) return [];
    const held = readHeld(inst.config[MISSION_KEY]);
    const since = readSessionMarks(inst.config[SESSIONS_KEY]).at(-1)?.at;
    return [{ name: m.name, busy: (inst.config[MISSION_KEY] ?? "") !== "",
      ...(held !== null && held !== "unreadable" ? { subtask: held.subtask } : {}), ...(since !== undefined ? { since } : {}) }];
  });
}

// La mémoire libre de l'hôte, telle que le noyau la donne (MemAvailable) ; illisible, celle que Node voit.
async function availableBytes(ctx: Context): Promise<number> {
  const r = await ctx.exec(["cat", "/proc/meminfo"]);
  const m = /^MemAvailable:\s+(\d+) kB$/m.exec(r.stdout);
  return r.code === 0 && m !== null ? Number(m[1]) * 1024 : freemem();
}

/** A process the preview streams: its lines, its end, and a way to stop it. Replaced in the tests. */
export type Streamed = { lines: AsyncIterable<string>; done: Promise<number>; kill(): void };
// `input` : ce qui part sur l'entrée standard du processus, puis elle se ferme (les valeurs des variables : jamais un argument).
export type Streamer = (argv: string[], input?: string) => Streamed;

// Les lignes d'un flux, chacune coupée à LINE_MAX (une ligne sans fin ne grossit pas la mémoire de l'hôte), et
// au plus QUEUE_MAX lignes en attente : au-delà, le flux est mis en pause jusqu'à ce que le terminal les lise.
const QUEUE_MAX = 1000;
function boundedLines(streams: NodeJS.ReadableStream[]): AsyncIterable<string> {
  const queue: string[] = [];
  let wake: (() => void) | null = null, open = streams.length;
  for (const input of streams) {
    // `partial` : le début de la ligne en cours ; `skipping` : la ligne en cours a déjà donné sa tête coupée.
    let partial = "", skipping = false;
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      let rest = chunk, nl: number;
      while ((nl = rest.indexOf("\n")) !== -1) {
        if (!skipping) queue.push((partial + rest.slice(0, nl)).slice(0, LINE_MAX + 1));
        partial = ""; skipping = false;
        rest = rest.slice(nl + 1);
      }
      if (!skipping) {
        partial += rest;
        // Une ligne trop longue : sa tête part tout de suite, le reste jusqu'au prochain saut est jeté.
        if (partial.length > LINE_MAX) { queue.push(partial.slice(0, LINE_MAX + 1)); partial = ""; skipping = true; }
      }
      if (queue.length >= QUEUE_MAX) input.pause();
      wake?.();
    });
    // La fin du flux, ou son erreur : jamais une attente sans fin.
    let ended = false;
    const finish = () => { if (ended) return; ended = true; if (partial !== "" && !skipping) queue.push(partial); open--; wake?.(); };
    input.on("end", finish);
    input.on("error", finish);
  }
  return (async function* () {
    while (open > 0 || queue.length > 0) {
      if (queue.length === 0) await new Promise<void>((r) => { wake = r; });
      wake = null;
      while (queue.length > 0) yield queue.shift()!;
      for (const input of streams) if (input.isPaused()) input.resume();
    }
  })();
}

// Le vrai : stdin fermé, stdout et stderr lus ligne à ligne ensemble.
export { boundedLines };
export const spawnStreamed: Streamer = (argv, input) => {
  const child = spawn(argv[0]!, argv.slice(1), { stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
  // Une erreur d'écriture (le processus est mort avant de lire) n'arrête pas l'hôte : `done` dit déjà l'issue.
  if (input !== undefined) { child.stdin!.on("error", () => {}); child.stdin!.end(input); }
  const done = new Promise<number>((resolve) => {
    child.on("error", () => resolve(127));
    child.on("close", (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
  return { lines: boundedLines([child.stdout!, child.stderr!]), done, kill: () => { child.kill("SIGTERM"); } };
};

// Une étape ou un service dans le container : aiuser, son dossier, le lanceur. `argv` ne porte aucune valeur.
// `exported` : les variables du dépôt sans fichier (les valeurs de test des réglages), pour toutes les étapes et services.
// Elles et les adresses de l'aperçu (qui viennent après : une variable des réglages ne les redéfinit jamais, FORGE_* y
// est refusé) partent sur l'entrée standard, `NOM base64(valeur)` par ligne : une valeur dans un argument se lirait
// dans la liste des processus de l'hôte.
export function serviceCall(folder: string | undefined, run: string, urls: Record<string, string>, exported: Record<string, string> = {}): { argv: string[]; input: string } {
  const cwd = folder === undefined || folder === "." ? PREVIEW_DIR : `${PREVIEW_DIR}/${folder}`;
  const input = Object.entries({ ...exported, ...urls }).map(([k, v]) => `${k} ${Buffer.from(v, "utf8").toString("base64")}\n`).join("");
  return {
    argv: incus("exec", PREVIEW, "--mode", "non-interactive", "--user", "1001", "--group", "1001", "--cwd", cwd, "--env", "HOME=/home/aiuser",
      "--", PREVIEW_RUNNER, "--env-stdin", run),
    input,
  };
}

// Chaque ligne du programme, préfixée de son nom, imprimable et bornée : le code des agents n'écrit jamais
// une séquence d'échappement dans le terminal de l'humain.
async function relay(ctx: Context, name: string, lines: AsyncIterable<string>): Promise<void> {
  const prefix = `[${printableText(name)}]`;
  for await (const l of lines) {
    const t = printableText(l);
    ctx.out(`${prefix} ${t.length > LINE_MAX ? `${t.slice(0, LINE_MAX)}…` : t}`);
  }
}

export type RunDeps = {
  stream?: Streamer;
  // Ce qui arrête l'aperçu de l'extérieur (la fin du terminal) : appelle `stop`, rend de quoi s'en détacher.
  onSignal?: (stop: () => void) => () => void;
  // La mémoire libre de l'hôte, relue après chaque pause.
  available?: () => Promise<number>;
  // La pause d'un exécuteur, attendue jusqu'à son repos, et sa reprise (container-api/pause.ts) ; la reprise rend sa ligne.
  pause?: (name: string) => Promise<void>;
  resume?: (name: string) => Promise<string>;
  // La relance des exécuteurs qu'un preview mort a laissés en pause, au début du run.
  resumeOrphans?: () => Promise<unknown>;
  // La note du commit montré sur le ticket, dans son dépôt ; son code (0 : notée).
  record?: (ctx: Context, ticket: string, commit: string, repository: string) => Promise<number>;
  // Si un port du container accepte une connexion : les pages prêtes avant la note.
  listening?: (port: number) => Promise<boolean>;
  // La dernière activité d'une connexion relayée (ms), et les durées de l'arrêt sans activité.
  activity?: () => number;
  idle?: { checkMs: number; idleMs: number };
  // La limite d'une étape de la liste.
  stepMs?: number;
  pollMs?: number;
};

// Par le canal réservé du contrôle, au nom de l'orchestrateur (shared/src/ticket/previewed.ts).
async function recordPreviewed(ctx: Context, ticket: string, commit: string, repository: string): Promise<number> {
  return (await humanClient(ctx, { op: "previewed", id: ticket, commit, repository })).code;
}

// Un port du container qui accepte une connexion, en aiuser (bash et /dev/tcp, sans rien envoyer).
async function portListening(ctx: Context, port: number): Promise<boolean> {
  const r = await ctx.exec(incus("exec", PREVIEW, "--user", "1001", "--group", "1001", "--",
    "bash", "-c", 'exec 3<>"/dev/tcp/127.0.0.1/$1"', "_", String(port)), { timeoutMs: 5000 });
  return r.code === 0;
}

// La fin du terminal : un signal, ou, sans terminal (ssh sans -t), une sortie qui ne s'écrit plus (EPIPE).
const processSignals = (stop: () => void): (() => void) => {
  const sigs: NodeJS.Signals[] = ["SIGHUP", "SIGINT", "SIGTERM"];
  for (const s of sigs) process.on(s, stop);
  process.stdout.on("error", stop);
  return () => { for (const s of sigs) process.off(s, stop); process.stdout.off("error", stop); };
};

/** `forge-host team preview run <ticket> [--ports c=m,…]`: the run, attached; its exit code. */
export async function previewRun(ctx: Context, cfg: ForgeConfig, what: string, rawPorts: string | undefined, deps: RunDeps = {}): Promise<number> {
  const p = requireProject(cfg);
  // La liste du dépôt du ticket, lue avec lui, avant tout ce qui coûte : posée sous le verrou, au premier usage.
  let launch!: Launch;
  let ports = new Map<number, number>();
  // Un seul run à la fois : un second ne touche ni au container ni à l'état du premier. Un premier qui s'arrête
  // (verrou marqué stopping) est attendu : le suivant prend le verrou dès qu'il est rendu.
  await takePreviewLock();
  const stream = deps.stream ?? spawnStreamed;
  const children: Streamed[] = [];
  let stopped = false;
  let onStop: (() => void) | null = null;
  const stopAll = () => {
    stopped = true;
    // Marqué dès l'arrêt demandé : le run suivant attendra ce verrou au lieu de refuser devant un aperçu qui s'en va.
    markPreviewLockStopping();
    for (const c of children) c.kill();
    onStop?.();
  };
  // Écoutée dès le début : un signal pendant la lecture du ticket, la reconstruction ou le clone arrête aussi.
  const detach = (deps.onSignal ?? processSignals)(stopAll);
  // Les exécuteurs que cet aperçu a mis en pause (ou dont il attend le repos) : repris à sa fin, quelle qu'elle soit.
  const paused: { name: string; pausing: Promise<unknown> }[] = [];
  let started = false;
  try {
    const target = await previewTarget(ctx, p, what);
    const list = readLaunch(p, target.repository);
    if (list === null) {
      throw new ForgeError(`${printableText(target.repository)} has no launch list: ${what} cannot be previewed (write one with forge call launch.write, or in the console's Prévisualisation settings)`);
    }
    launch = list;
    ports = parsePorts(rawPorts, launch);
    ctx.out(`${printableText(target.repository)}: ${target.ticket ?? "--main"} at ${target.sha.slice(0, 12)}, in the preview container`);
    if (target.unfinished.length > 0) ctx.err(`${target.ticket} is still moving: ${target.unfinished.join(", ")} not done`);
    // Un container resté allumé sans run (le verrou est à nous) : arrêté, sa mémoire revient avant le calcul.
    if (await stopPreview(ctx)) ctx.err("A preview container left running is stopped.");
    // Les exécuteurs qu'un preview mort a laissés en pause (ce preview a le verrou : l'autre n'existe plus) sont relancés
    // avant de chercher de la place : leur mémoire revient à la règle de l'hôte.
    await (deps.resumeOrphans ?? (() => resumeOrphanedPauses(ctx, cfg, Journal.open(journalPath()))))().then(() => undefined, (e: unknown) =>
      ctx.err(`WARNING: executors paused by an earlier preview were not resumed (${printableText((e as Error).message)}): forge team resume <executor>`));
    if (stopped || !(await makeRoom(ctx, cfg, p, deps, paused, () => stopped, (f) => { onStop = f; }))) return 130;
    started = true;
    await preparePreview(ctx, cfg);
    if (stopped) return 130;
    executorsEnvNotice(ctx, p);
    return await runPrepared(target);
  } finally {
    detach();
    // Le terminal peut être parti (la fin de ssh) : une écriture ratée n'arrête ni l'arrêt ni les reprises.
    for (const out of [process.stdout, process.stderr]) out.on("error", () => undefined);
    if (started) {
      clearPreviewState(process.pid);
      // Le container s'arrête avec tout ce qui tourne dedans, quelle que soit la fin, avant les reprises.
      await stopPreviewInstance(ctx).catch(() => undefined);
    }
    const resume = deps.resume ?? ((name: string) => humanResume(ctx, cfg, p, Journal.open(journalPath()), name, { by: { by: "preview", pid: process.pid } }));
    for (const { name, pausing } of paused) {
      let said: string | null = null, failed = "";
      // Une pause interrompue avant d'avoir posé sa marque : on la laisse la poser, puis on l'annule.
      for (let attempt = 0; attempt < 2 && said === null; attempt++) {
        try {
          said = await resume(name);
        } catch (e) {
          failed = (e as Error).message;
          await Promise.race([pausing, new Promise((r) => setTimeout(r, 10_000).unref())]);
        }
      }
      try {
        ctx.err(said ?? `${name} was not resumed (${printableText(failed)}): forge team resume ${name}`);
      } catch { /* le terminal est parti */ }
    }
    releasePreviewLock();
  }

  async function runPrepared(target: PreviewTarget): Promise<number> {
    await clonePreview(ctx, p, target.repository, target.mirror, target.sha);
    const urls = Object.fromEntries(forwardedPorts(launch).map((f) =>
      [`FORGE_PREVIEW_URL_${f.port}`, `http://127.0.0.1:${ports.get(f.port) ?? f.port}`]));
    // Les variables du dépôt (des valeurs de test, chez l'hôte) : leurs fichiers posés dans la copie avant les étapes,
    // les autres exportées à chaque étape et service. Aucune valeur n'est écrite au terminal.
    const env = readPreviewEnv(target.repository);
    await writePreviewFiles(ctx, target.repository, target.sha, env, urls);
    const exported = exportedVars(env, urls);
    const described = describeEnv(env);
    if (described !== null) ctx.out(described);
    for (const step of launch.setup) {
      if (stopped) return 130;
      ctx.out(`${printableText(step.name)}: ${printableText(step.run)}`);
      const call = serviceCall(step.dir, step.run, urls, exported);
      const s = stream(call.argv, call.input);
      children.push(s);
      let late = false;
      const limit = setTimeout(() => { late = true; s.kill(); }, deps.stepMs ?? STEP_MS);
      try {
        await relay(ctx, step.name, s.lines);
        const code = await s.done;
        children.splice(children.indexOf(s), 1);
        if (stopped) return 130;
        if (late) throw new ForgeError(`${step.name} took more than ${Math.round((deps.stepMs ?? STEP_MS) / 60_000)} minutes: stopped, nothing else run`);
        if (code !== 0) throw new ForgeError(`${step.name} failed (exit code ${code}): nothing else run`);
      } finally {
        clearTimeout(limit);
      }
    }
    if (stopped) return 130;
    let left = launch.services.length;
    const running = launch.services.map((svc) => {
      const call = serviceCall(svc.dir, svc.run, urls, exported);
      const s = stream(call.argv, call.input);
      children.push(s);
      return relay(ctx, svc.name, s.lines).then(() => s.done).then((code) => {
        left--;
        if (!stopped) ctx.err(`[${printableText(svc.name)}] exited (code ${code})`);
      });
    });
    // Les connexions du Mac passent à partir d'ici : avant, pipe refuse sans rien lancer dans le container.
    writePreviewState({ pid: process.pid, identity: processIdentity(process.pid) ?? undefined, ports: forwardedPorts(launch).map((f) => f.port) });
    touchPreviewActivity();
    for (const f of forwardedPorts(launch)) ctx.out(`  ${printableText(f.service)}  :${f.port}${f.url === null ? "" : `  ${f.url}`}`);
    ctx.out("Ctrl-C stops the preview.");
    const over = () => stopped || left === 0;
    void whenReady(over).then((ready) => { if (ready) return noteSeen(target); }).catch(() => undefined);
    const idle = deps.idle ?? { checkMs: IDLE_CHECK_MS, idleMs: IDLE_MS };
    const activity = deps.activity ?? previewActivity;
    const watch = setInterval(() => {
      if (over() || Date.now() - activity() < idle.idleMs) return;
      ctx.err(`No connection to the preview for ${idle.idleMs / 60_000} minutes: it stops.`);
      stopAll();
    }, idle.checkMs);
    try {
      await Promise.all(running);
    } finally {
      clearInterval(watch);
    }
    return stopped ? 130 : 0;
  }

  // Les ports des pages (sinon tous ceux que la liste relaie) qui acceptent une connexion ; faux si l'aperçu
  // s'arrête avant.
  async function whenReady(over: () => boolean): Promise<boolean> {
    const fwd = forwardedPorts(launch);
    const pages = fwd.filter((f) => f.url !== null).map((f) => f.port);
    const waiting = new Set(pages.length > 0 ? pages : fwd.map((f) => f.port));
    const listening = deps.listening ?? ((port: number) => portListening(ctx, port));
    while (waiting.size > 0) {
      if (over()) return false;
      for (const port of [...waiting]) if (await listening(port)) waiting.delete(port);
      if (waiting.size > 0) await new Promise((r) => setTimeout(r, deps.pollMs ?? 1000));
    }
    return !over();
  }

  // Le commit montré, noté sur le ticket une fois ses pages prêtes, une seule fois par commit : forge ship dira
  // s'il en livre un autre. Une note manquée rend seulement forge ship plus prudent (il demande).
  async function noteSeen(target: PreviewTarget): Promise<void> {
    if (target.mirror !== "team" || target.noted) return;
    if ((await (deps.record ?? recordPreviewed)(ctx, what, target.sha, target.repository)) !== 0) {
      ctx.err(`${what}: the commit previewed could not be noted on the ticket (forge ship will ask)`);
    }
  }
}

/**
 * Room for the preview, by the human's yes (spec §7.3): short of memory, the terminal proposes to pause the executors
 * one by one, free ones first, then those whose session started last; each waits for its rest (container-api/pause.ts),
 * then the memory is read again. A no, or no terminal to ask, refuses with the numbers: nothing started. Never the
 * control or forge-proxy: only the project's executors. False when a signal stopped the wait.
 */
async function makeRoom(
  ctx: Context, cfg: ForgeConfig, p: ProjectConfig, deps: RunDeps, paused: { name: string; pausing: Promise<unknown> }[], stopped: () => boolean,
  onStop: (f: (() => void) | null) => void,
): Promise<boolean> {
  const need = limitBytes(previewMemory(p), totalmem());
  const measure = deps.available ?? (() => availableBytes(ctx));
  const pause = deps.pause ?? ((name: string) => humanPause(ctx, p, Journal.open(journalPath()), name, { cfg, by: { by: "preview", pid: process.pid, identity: processIdentity(process.pid) ?? undefined } }));
  const candidates = pauseOrder(runningExecutors(p, await listInstancesOrFail(ctx)));
  let available = await measure();
  while (need > available) {
    if (stopped()) return false;
    const refusal = previewRoom(need, available, candidates)!;
    const next = candidates.shift();
    if (next === undefined) throw new ForgeError(`${refusal} Nothing started.`);
    ctx.err(`The preview needs ${gib(need)} and this host has ${gib(available)} free now.`);
    const what = next.busy ? `${next.subtask ?? "its sub-task"} waits for it` : "it is free";
    // La question lit une ligne entière : un Ctrl-C (un signal) l'emporte sur elle, et sur un oui donné après.
    const asked = new Promise<"signal">((resolve) => onStop(() => resolve("signal")));
    const yes = await Promise.race([ctx.prompt.pick(`Pause ${next.name} for the preview (${what})? It resumes when the preview stops.`, ["yes", "no"]), asked]);
    onStop(null);
    if (yes === "signal" || stopped()) return false;
    if (yes !== 1) throw new ForgeError(`${refusal} Nothing started.`);
    const done = pause(next.name);
    const settled = done.catch(() => undefined);
    // Noté avant l'attente : un Ctrl-C pendant l'attente annule sa pause à la fin.
    const entry = { name: next.name, pausing: settled };
    paused.push(entry);
    const signal = new Promise<"signal">((resolve) => onStop(() => resolve("signal")));
    const won = await Promise.race([done.then(() => "paused" as const, (e: unknown) => e), signal]);
    onStop(null);
    if (won === "signal") return false;
    if (won !== "paused") {
      // Refusée (déjà en pause, par l'humain entre-temps), ou échouée : humanPause a défait sa marque et dit la commande
      // qui répare ce qu'elle n'a pas pu défaire. Rien à reprendre ici.
      paused.splice(paused.indexOf(entry), 1);
      throw won;
    }
    available = await measure();
  }
  return true;
}

/**
 * `forge-host team preview pipe <port>`: one connection of the Mac's browser carried by this command's stdin and
 * stdout to the service, through forge-pipe in the preview container. Only a port the preview that runs now forwards
 * (its state file), and only into forge's preview container: never a connection from the host to the container's
 * address, so a service may listen on 127.0.0.1 and no firewall rule changes.
 */
export async function previewPipe(ctx: Context, raw: string | undefined): Promise<number> {
  if (raw === undefined || !/^[1-9][0-9]{3,4}$/.test(raw) || Number(raw) > PORT_MAX) {
    throw new ForgeError(`forge team preview pipe takes a port, from ${PORT_MIN} to ${PORT_MAX}`);
  }
  const port = Number(raw);
  const state = readPreviewState();
  if (state === null) throw new ForgeError("no preview runs on this host: nothing to forward");
  if (!state.ports.includes(port)) throw new ForgeError(`${port} is not a port the running preview forwards`);
  const inst = await previewInstance(ctx);
  if (inst?.status !== "Running" || inst.config["user.forge.role"] !== PREVIEW_ROLE) throw new ForgeError(`${PREVIEW} does not run: nothing to forward`);
  // Tant que la connexion vit, l'aperçu n'est pas muet : l'activité avance à son début, chaque minute, et à sa fin.
  touchPreviewActivity();
  const alive = setInterval(touchPreviewActivity, IDLE_CHECK_MS);
  alive.unref();
  try {
    return await ctx.attach(incus("exec", PREVIEW, "--mode", "non-interactive", "--user", "1001", "--group", "1001", "--env", "HOME=/home/aiuser",
      "--", PREVIEW_PIPE, String(port)));
  } finally {
    clearInterval(alive);
    touchPreviewActivity();
  }
}
