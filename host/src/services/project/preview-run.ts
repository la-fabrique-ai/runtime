// forge-host team preview run (spec 2026-12-14-host-preview-design.md, §6, §7.3) : le commit d'un ticket
// (le haut de sa pile, dans le miroir d'équipe) ou de la base du projet (--main, dans le miroir d'origine),
// lancé dans le container d'aperçu par la liste de lancement de l'hôte. Les étapes une à une, puis les
// services ensemble ; leur sortie arrive au terminal, préfixée de leur nom et rendue imprimable. La fin du
// terminal (SIGHUP, SIGINT, SIGTERM) ou la fin de tous les services arrête le container : ce qu'il a lancé
// s'arrête avec lui. Jamais un démarrage que la mémoire de l'hôte ne tient pas : un refus, avec les chiffres.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { freemem, totalmem } from "node:os";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { forwardedPorts, PORT_MAX, PORT_MIN, type Launch } from "../../../../shared/src/workstation-api/launch.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import type { ForgeConfig } from "../config/config.ts";
import { execAsAgentArgv, incus, listInstancesOrFail, type Instance } from "../incus/incus.ts";
import { mirrorTip } from "../../container-api/missions.ts";
import { knownBase } from "../git/repo-base.ts";
import { TICKET_MS } from "../../workstation-api/control.ts";
import { ticketStacks, type ReplyTicket } from "../../commands/team/ticket.ts";
import { readLaunch } from "./launch.ts";
import { CONTROL, projectMembers, repoOriginMirror, repoTeamMirror } from "./project.ts";
import { clonePreview, PREVIEW, PREVIEW_DIR, PREVIEW_RUNNER, preparePreview, previewMemory, requireProject, stopPreview, stopPreviewInstance } from "./provision.ts";
import { limitBytes } from "./team-memory.ts";

// Une ligne de sortie d'un service, au plus : au-delà, coupée.
const LINE_MAX = 2000;
const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;

/** What the preview runs: the commit, the repository and the mirror it is read from. */
export type PreviewTarget = { label: string; repository: string; mirror: "origin" | "team"; sha: string; unfinished: string[] };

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
  if (r.code !== 0) throw new ForgeError(printableText(r.stderr.trim().replace(/^forge-team: /, "") || `forge-team exited with code ${r.code}`));
  try {
    return JSON.parse(r.stdout) as ReplyTicket;
  } catch {
    throw new ForgeError(`${CONTROL} answered something that is not JSON`);
  }
}

/** The commit to preview: the top of a ticket's stack in the team mirror, or the base of the first repository. */
export async function previewTarget(ctx: Context, p: ProjectConfig, what: string): Promise<PreviewTarget> {
  if (what === "--main") {
    const repository = Object.keys(p.repositories)[0];
    if (repository === undefined) throw new ForgeError("the project has no repository");
    const base = await knownBase(ctx, p, repository, repoOriginMirror(repository));
    if (base === null) throw new ForgeError(`${repository} has no base branch on this host yet: run forge team sync ${repository}`);
    const sha = await mirrorTip(ctx, repoOriginMirror(repository), `refs/heads/${base}`);
    if (sha === null) throw new ForgeError(`${repository}'s mirror has no ${base}: run forge team sync ${repository}`);
    return { label: `${repository} ${base}`, repository, mirror: "origin", sha, unfinished: [] };
  }
  if (!isTicketId(what)) throw new ForgeError("forge team preview run takes a ticket (T-24) or --main");
  const reply = await readTicket(ctx, what);
  const stacks = ticketStacks(what, p, reply.ticket, reply.subtasks);
  const stack = stacks[0];
  if (stack === undefined) throw new ForgeError(`${what} has no sub-task with code yet: nothing to show`);
  if (stacks.length > 1) ctx.err(`${what} touches ${stacks.length} repositories: the preview runs ${stack.repository}'s`);
  const top = stack.subtasks.at(-1)!;
  const sha = await mirrorTip(ctx, repoTeamMirror(stack.repository), `refs/heads/${top.branch}`);
  if (sha === null) throw new ForgeError(`${top.branch} is not in the team mirror yet: nothing to show`);
  const unfinished = reply.subtasks.filter((s) => s.status !== "done" && s.status !== "cancelled").map((s) => s.id);
  return { label: what, repository: stack.repository, mirror: "team", sha, unfinished };
}

/** An executor that runs, and whether it holds a mission. */
export type RunningExecutor = { name: string; busy: boolean };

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
    if (m.kind !== "executor" || inst?.status !== "Running") return [];
    return [{ name: m.name, busy: (inst.config["user.forge.mission"] ?? "") !== "" }];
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
export type Streamer = (argv: string[]) => Streamed;

// Le vrai : stdin fermé, stdout et stderr lus ligne à ligne ensemble.
export const spawnStreamed: Streamer = (argv) => {
  const child = spawn(argv[0]!, argv.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
  const out = createInterface({ input: child.stdout! }), err = createInterface({ input: child.stderr! });
  const queue: string[] = [];
  let wake: (() => void) | null = null, open = 2;
  const push = (l: string) => { queue.push(l); wake?.(); };
  const close = () => { open--; wake?.(); };
  out.on("line", push); err.on("line", push); out.on("close", close); err.on("close", close);
  async function* lines(): AsyncIterable<string> {
    while (open > 0 || queue.length > 0) {
      if (queue.length === 0) await new Promise<void>((r) => { wake = r; });
      wake = null;
      while (queue.length > 0) yield queue.shift()!;
    }
  }
  const done = new Promise<number>((resolve) => {
    child.on("error", () => resolve(127));
    child.on("close", (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });
  return { lines: lines(), done, kill: () => { child.kill("SIGTERM"); } };
};

// Une étape ou un service dans le container : aiuser, son dossier, les adresses du Mac, le lanceur.
export function serviceArgv(folder: string | undefined, run: string, urls: Record<string, string>): string[] {
  const cwd = folder === undefined || folder === "." ? PREVIEW_DIR : `${PREVIEW_DIR}/${folder}`;
  const env = Object.entries(urls).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
  return incus("exec", PREVIEW, "--user", "1001", "--group", "1001", "--cwd", cwd, "--env", "HOME=/home/aiuser", ...env,
    "--", PREVIEW_RUNNER, run);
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
};

const processSignals = (stop: () => void): (() => void) => {
  const sigs: NodeJS.Signals[] = ["SIGHUP", "SIGINT", "SIGTERM"];
  for (const s of sigs) process.on(s, stop);
  return () => { for (const s of sigs) process.off(s, stop); };
};

/** `forge-host team preview run <ticket|--main> [--ports c=m,…]`: the run, attached; its exit code. */
export async function previewRun(ctx: Context, cfg: ForgeConfig, what: string, rawPorts: string | undefined, deps: RunDeps = {}): Promise<number> {
  const p = requireProject(cfg);
  const launch = readLaunch();
  if (launch === null) throw new ForgeError("the project has no launch list: write it with forge call launch.write");
  const ports = parsePorts(rawPorts, launch);
  const target = await previewTarget(ctx, p, what);
  ctx.out(`${target.label} at ${target.sha.slice(0, 12)}, in the preview container (${target.repository})`);
  if (target.unfinished.length > 0) ctx.err(`${target.label} is still moving: ${target.unfinished.join(", ")} not done`);

  // Une seule preview à la fois : la précédente s'arrête d'abord, et sa mémoire revient avant le calcul.
  if (await stopPreview(ctx)) ctx.err("The preview that ran is stopped.");
  const refusal = previewRoom(limitBytes(previewMemory(p), totalmem()), await availableBytes(ctx),
    runningExecutors(p, await listInstancesOrFail(ctx)));
  if (refusal !== null) throw new ForgeError(`${refusal} Nothing started.`);

  await preparePreview(ctx, cfg);
  const stream = deps.stream ?? spawnStreamed;
  const children: Streamed[] = [];
  let stopped = false;
  const stopAll = () => {
    stopped = true;
    for (const c of children) c.kill();
  };
  const detach = (deps.onSignal ?? processSignals)(stopAll);
  try {
    await clonePreview(ctx, p, target.repository, target.mirror, target.sha);
    const urls = Object.fromEntries(forwardedPorts(launch).map((f) =>
      [`FORGE_PREVIEW_URL_${f.port}`, `http://localhost:${ports.get(f.port) ?? f.port}`]));
    for (const step of launch.setup) {
      if (stopped) return 130;
      ctx.out(`${printableText(step.name)}: ${printableText(step.run)}`);
      const s = stream(serviceArgv(step.dir, step.run, urls));
      children.push(s);
      await relay(ctx, step.name, s.lines);
      const code = await s.done;
      children.splice(children.indexOf(s), 1);
      if (stopped) return 130;
      if (code !== 0) throw new ForgeError(`${step.name} failed (exit code ${code}): nothing else run`);
    }
    const running = launch.services.map((svc) => {
      const s = stream(serviceArgv(svc.dir, svc.run, urls));
      children.push(s);
      return relay(ctx, svc.name, s.lines).then(() => s.done).then((code) => {
        if (!stopped) ctx.err(`[${printableText(svc.name)}] exited (code ${code})`);
      });
    });
    for (const f of forwardedPorts(launch)) ctx.out(`  ${printableText(f.service)}  :${f.port}${f.url === null ? "" : `  ${f.url}`}`);
    ctx.out("Ctrl-C stops the preview.");
    await Promise.all(running);
    return stopped ? 130 : 0;
  } finally {
    detach();
    // Le container s'arrête avec tout ce qui tourne dedans, quelle que soit la fin.
    await stopPreviewInstance(ctx).catch(() => undefined);
  }
}
