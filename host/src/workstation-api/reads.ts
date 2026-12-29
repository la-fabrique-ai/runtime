// Les lectures du protocole d'un écran : celles de `forge team status --json --quick`,
// `tickets-read`, `ticket-read`, `revision-read` et `brief-read`, déplacées ici. Chacune
// rend son objet (sans `version`) et lève une RpcError ; les verbes de forge team les
// enveloppent encore (host/src/commands/team/).
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { resolutionOf } from "../../../shared/src/ticket/resolution.ts";
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { cloneStates, MISSION_KEY, mirrorTip, readHeld } from "../container-api/missions.ts";
import { HOST_GIT_CWD } from "../services/git/mirror.ts";
import { branchRecord } from "../services/git/branch-records.ts";
import { briefsDir, isSetFolder, isSetName, readStoreFile } from "../services/briefs/store.ts";
import { listSet } from "../../../shared/src/workstation-api/briefs-archive.ts";
import { readCitations } from "../services/briefs/citations.ts";
import { listSets } from "../services/briefs/receive.ts";
import { inspectImage } from "../container-api/captures.ts";
import { CAPTURE_BYTES_MAX } from "../../../shared/src/container-api/qa-captures.ts";
import { readProject } from "../services/project/write.ts";
import { configPath } from "../services/config/paths.ts";
import { sessionState } from "../services/sessions/hc-session.ts";
import { pilotInstructionsStale } from "../services/sessions/pilot.ts";
import { pilotRestartReading } from "../services/sessions/pilot-stale.ts";
import { listInstances, type Instance } from "../services/incus/incus.ts";
import { RESTART_FAILED_KEY, RESTART_KEY } from "../services/incus/containers.ts";
import { prepareMark, readPrepareOutput } from "../services/project/prepare-state.ts";
import { asideOf } from "../services/project/executor-aside.ts";
import { rebuildView } from "../services/project/rebuild-state.ts";
import { ciBusy, CI_KEY } from "../container-api/ci-run.ts";
import { ciPassOf } from "../../../shared/src/container-api/ci-state.ts";
import { briefFile, splitStorePath } from "../../../shared/src/ticket/brief-links.ts";
import { mergedOf } from "../../../shared/src/ticket/merged.ts";
import { prsToClose } from "../../../shared/src/ticket/pr-closing.ts";
import { originsOf, repairOf } from "../../../shared/src/ticket/fix-origin.ts";
import { fixesWait, pendingReviews, refusedReviews } from "../../../shared/src/ticket/deposit.ts";
import { optionsList } from "../../../shared/src/ticket/approval.ts";
import { preparationReading } from "../../../shared/src/ticket/preparation.ts";
import { gaveUpOf } from "../../../shared/src/ticket/pilot-asks.ts";
import { stackOf } from "../../../shared/src/ticket/model.ts";
import { followUpOf } from "../../../shared/src/ticket/follow-up.ts";
import { recordOf } from "../../../shared/src/ticket/qa-record.ts";
import { lastRound } from "../../../shared/src/ticket/last-round.ts";
import { recordReading } from "../../../shared/src/ticket/qa-record-reading.ts";
import { tourReading } from "../../../shared/src/container-api/qa-tour.ts";
import { tourOf, tourStateOf } from "../../../shared/src/ticket/tour.ts";
import { dossierOf, dossierReading, dossierWrittenOf } from "../../../shared/src/ticket/dossier.ts";
import { proposalsOf, reviewOf, toShip, withCurrentFollowUp } from "../../../shared/src/ticket/review.ts";
import { acceptableEarly, acceptanceOfLast, awaitsDossier } from "../../../shared/src/ticket/accept.ts";
import { heldCause, heldForHuman, heldReason, lastVerdict, qaPasses } from "../../../shared/src/ticket/verdicts.ts";
import type { WaitLine } from "../../../shared/src/ticket/depends.ts";
import { awaitsAndSince } from "../../../shared/src/ticket/waiting.ts";
import { stageAndState, stageFields, withPauses, type Stage, type State, type StateReason } from "../../../shared/src/ticket/stage-state.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { CONTROL, ORCHESTRATOR, projectMembers, repoOriginMirror, type ProjectMember } from "../services/project/project.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { orchestratorState } from "../services/project/provision.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { TICKET_STATUSES, type Comment, type Preparation, type Request, type Revision, type Run, type Subtask, type Ticket } from "../../../shared/src/ticket/model.ts";
import type { HeldMission } from "../../../shared/src/container-api/missions.ts";
import type { ProjectMemberStatus } from "../../../shared/src/workstation-api/results.ts";
import { humanCall, readControl } from "./control.ts";
import { keptDiskProblems } from "../services/project/disk-state.ts";
import { currentMemoryProblems } from "../services/project/memory-state.ts";
import { startTrace, type TraceDeps } from "./list-trace.ts";

const GIT_MS = 20_000; // comme celui de container-api/missions.ts : un git de l'hôte
import { pausedFor, PAUSED_KEY, DRAIN_KEY, readDrain, readPaused } from "../container-api/pause-marks.ts";
import { readStop, STOP_KEY } from "../container-api/stop.ts";
import type { PauseLine, PauseState } from "../../../shared/src/workstation-api/results.ts";

// La pause d'un exécuteur, faite ou demandée ; null sans marque.
export function pauseOf(config: Record<string, string> | undefined): PauseState | null {
  const done = readPaused(config?.[PAUSED_KEY]);
  if (done !== null) return { state: "paused", by: done.by, since: done.at };
  const asked = readDrain(config?.[DRAIN_KEY]);
  return asked === null ? null : { state: "pausing", by: asked.by, since: asked.at };
}

// Les missions qui attendent derrière une pause, par ticket : sur sa ligne, le ticket dit que rien n'avance.
export function pauseLines(members: ProjectMemberStatus[]): Map<string, PauseLine[]> {
  const by = new Map<string, PauseLine[]>();
  for (const m of members) {
    if (m.pause?.state !== "paused" || m.mission === null) continue;
    const line: PauseLine = { executor: m.name, subtask: m.mission.subtask, by: m.pause.by, since: m.pause.since };
    by.set(m.mission.ticket, [...(by.get(m.mission.ticket) ?? []), line]);
  }
  return by;
}

// Une pause de preview qui dure trop : un preview oublié ouvert garde des exécuteurs arrêtés et leurs missions en attente. La durée
// est celle du constructeur (2 h) ; la pause n'est jamais levée de force, le problème dit les missions qui attendent.
export const PREVIEW_PAUSE_LONG_MS = 2 * 3_600_000;

// Une marque `pausing` qui dure : un Ctrl-C ou une longue attente l'a laissée, l'exécuteur ne reçoit plus de mission et rien ne la lève.
export const PAUSING_LONG_MS = 3_600_000;

export function pauseProblems(members: ProjectMemberStatus[], now: Date = new Date()): string[] {
  const lines: string[] = [];
  for (const m of members) {
    if (m.pause?.state === "pausing") {
      const waited = now.getTime() - Date.parse(m.pause.since);
      if (!(waited > PAUSING_LONG_MS)) continue;
      const holds = m.mission === null ? "it holds no mission" : `${m.mission.subtask} (${m.mission.ticket}) waits`;
      lines.push(`${m.name} has been marked for a pause by ${m.pause.by === "human" ? "the human" : "a preview"} for ${Math.floor(waited / 3_600_000)} h ` +
        `(since ${m.pause.since}) and is not paused: it gets no mission, ${holds}; forge team resume ${m.name} cancels the mark`);
      continue;
    }
    if (m.pause?.state !== "paused" || m.pause.by !== "preview") continue;
    const age = now.getTime() - Date.parse(m.pause.since);
    if (!(age > PREVIEW_PAUSE_LONG_MS)) continue;
    const waits = m.mission === null ? "no mission waits" : `${m.mission.subtask} (${m.mission.ticket}) waits`;
    lines.push(`${m.name} has been paused by a preview for ${Math.floor(age / 3_600_000)} h (since ${m.pause.since}): ${waits}; ` +
      `stop the preview, or forge team resume ${m.name}`);
  }
  return lines;
}

export const heldMission = (i: Instance | undefined) => readHeld(i?.config[MISSION_KEY]);

// Les membres du projet, tels que `forge team status --json` les dit. `warn` reçoit
// les avertissements de la forme terminal (jamais dans les données) ; `rows` est la
// ligne de son tableau.
export async function memberStatuses(
  ctx: Context, p: ProjectConfig, warn: ((line: string) => void) | null,
  label: (m: ProjectMember, held: HeldMission | null | "unreadable") => string = () => "",
  // `marks` : rien n'entre dans une instance, tout vient de la liste d'Incus et des marques de l'hôte (la pause,
  // la mission tenue) ; la session et l'orchestrateur restent « inconnus ». La liste des tickets se rafraîchit sans
  // dépendre d'un `incus exec` par membre.
  opts: { marks?: boolean; instances?: Instance[] } = {},
): Promise<{ members: ProjectMemberStatus[]; rows: string[][]; controlUp: boolean }> {
  const instances = new Map((opts.instances ?? await listInstances(ctx)).map((i) => [i.name, i]));
  // Chaque membre se lit pour lui-même (session, orchestrateur, clones) : ils partent ensemble, et les avertissements
  // se rendent dans l'ordre des membres.
  const reads = await Promise.all(projectMembers(p).map(async (m) => {
    const warnings: string[] = [];
    const warn2 = (line: string) => { warnings.push(line); };
    const inst = instances.get(m.name);
    const held = m.kind === "executor" ? heldMission(inst) : null;
    if (held === "unreadable") warn2(`WARNING: ${m.name} has an unreadable ${MISSION_KEY}: release it.`);
    const paused = m.kind === "executor" && pausedFor(inst?.config, held !== null && held !== "unreadable", inst?.status === "Running");
    // T-184 : un exécuteur en reconstruction (retiré, ou en création) n'est jamais « libre » : sa session se lit `unknown`, et `rebuild` dit pourquoi.
    const prepared0 = m.kind === "executor" ? prepareMark(inst?.config) : null;
    const redoAt = prepared0 !== null && prepared0 !== "unreadable" && prepared0.state === "redo" ? prepared0.at : null;
    const free = held === null && inst !== undefined && !paused && ciBusy(inst.config[CI_KEY], Date.now()) === null;
    const rebuild = m.kind === "executor"
      ? rebuildView(m.name, inst, free, redoAt, projectMembers(p).filter((o) => o.kind === "executor").map((o) => ({ name: o.name, inst: instances.get(o.name) })))
      : null;
    const session = paused ? "paused" : rebuild?.state === "rebuilding" ? "unknown" : inst?.status !== "Running" ? "none" : opts.marks ? "unknown" : await sessionState(ctx, m.name);
    // L'agent attend à son écran (l'écran de confiance de Claude Code, une
    // question) : la mission n'avance plus sans l'humain.
    if (m.kind === "executor" && held !== null && held !== "unreadable" && session === "blocked") {
      warn2(`WARNING: ${m.name} holds ${held.subtask} but its agent is blocked, waiting for an answer on its screen: read it with hc read <machine>/agent`);
    }
    // Un exécuteur libre dont un clone a des changements suivis refuserait
    // toute mission : l'API le dit `unknown` à l'orchestrateur, qui ne lui en
    // donne plus ; l'humain, lui, l'apprend ici.
    if (warn !== null && m.kind === "executor" && held === null && inst?.status === "Running") {
      for (const c of await cloneStates(ctx, m.name, p)) {
        if (c.state === "clean") continue;
        warn2(c.state === "dirty"
          ? `WARNING: ${m.name} is free but /workspace/${c.repository} has uncommitted changes: it gets no mission until they are committed or discarded.`
          : `WARNING: ${m.name} is free but git status in /workspace/${c.repository} failed or did not answer: it gets no mission until it does.`);
      }
    }
    const row: ProjectMemberStatus = { name: m.name, kind: m.kind, present: inst !== undefined, mission: held === "unreadable" ? null : held, session };
    let text = label(m, held);
    if (m.kind === "control") {
      // L'orchestrateur est dans son conteneur (T-75), ou, avant la migration, dans le contrôle.
      const holder = instances.get(ORCHESTRATOR) ?? inst;
      row.orchestrator = holder?.status !== "Running" ? "inactive" : opts.marks ? "unknown" : await orchestratorState(ctx, holder.name);
      text = `orchestrator ${row.orchestrator}`;
    }
    // Une VM d'exécuteur se dit dans KIND ; une VM qui attend un redémarrage, dans MISSION.
    const vm = inst?.type === "virtual-machine";
    const waits = inst?.config[RESTART_KEY];
    if (vm) row.vm = true;
    const pause = m.kind === "executor" ? pauseOf(inst?.config) : null;
    if (pause !== null) row.pause = pause;
    if (waits !== undefined) row.restart = waits;
    // T-189 : le passage de CI de l'exécuteur (sa marque, lue par ciBusy) : il le dit, au lieu de « free ».
    const pass = m.kind === "executor" && rebuild === null ? ciBusy(inst?.config[CI_KEY], Date.now()) : null;
    if (pass !== null) {
      row.ci = ciPassOf(pass);
      text = held === null ? `CI check of ${printableText(row.ci.branch)}` : `${text}; CI check of ${printableText(row.ci.branch)}`;
    }
    if (rebuild !== null) {
      row.rebuild = rebuild;
      text = rebuild.state === "rebuilding"
        ? `${text}; rebuilding${rebuild.since === null ? "" : ` since ${rebuild.since}`}${rebuild.step === null ? "" : `, ${rebuild.step}`}: it gets no mission`
        : `${text}; to be redone, ${rebuild.behind === null ? "its turn" : `waits its turn behind ${rebuild.behind}`}`;
    }
    // La préparation par le script du projet (T-169) : l'état de cet exécuteur, et la fin de la sortie quand il est hors service.
    const prepared = m.kind === "executor" ? prepareMark(inst?.config) : null;
    if (prepared !== null) {
      const mark = prepared === "unreadable" ? { state: "failed" as const, fingerprint: null, at: "", seconds: 0 } : prepared;
      const tail = mark.state === "failed" && mark.why !== "lost" ? (prepared === "unreadable" ? "its preparation record cannot be read" : readPrepareOutput(m.name)?.tail) : undefined;
      const { why: _why, ...shown } = mark;
      row.prepare = { ...shown, ...(tail === undefined ? {} : { tail }) };
      text = `${text}; preparation ${mark.state === "failed" ? "failed: out of service" : mark.state === "redo" ? "to redo" : `done (${mark.seconds} s)`}`;
      if (mark.state === "failed") warn2(`WARNING: ${m.name} is out of service: the project's preparation script failed on it; it gets no mission. Fix the script (forge project), or forge team remove ${m.name}.`);
    }
    // T-183 : écarté parce qu'il perd ses missions (la marque ordonnée, la marque « perdu », ou le fichier de l'exécuteur refait).
    const aside = m.kind === "executor" ? asideOf(m.name, prepared) : null;
    if (aside !== null) {
      row.aside = aside;
      text = `${text}; set aside, ${aside.state === "redo" ? "to be redone" : aside.state === "redone" ? "redone, on probation" : "waiting for the human"} (${aside.reason})`;
      if (aside.state === "human") warn2(`WARNING: ${m.name} is set aside for the human: it lost the first mission it was given after being redone. Look at the machine, then forge team remove ${m.name} and forge team converge.`);
    }
    if (waits !== undefined) text = `${text}; waits for a restart (${waits})`;
    if (pause !== null) text = `${text}; ${pauseText(pause)}`;
    const stop = m.kind === "executor" && held !== null ? readStop(inst?.config[STOP_KEY]) : null;
    if (stop !== null) {
      row.stopping = { since: stop.at };
      text = `${text}; its mission is being stopped since ${stop.at}`;
    }
    // Le redémarrage que l'hôte a tenté d'une VM libre et qui a échoué : il ne le retente pas.
    const failed = inst?.config[RESTART_FAILED_KEY];
    if (failed !== undefined) {
      text = `${text}; its restart failed`;
      warn2(`WARNING: ${m.name} waits for a restart and the host could not do it (${printableText(failed)}): it gets no mission until ` +
        `that is fixed and forge team converge restarts it.`);
    }
    return { row, warnings, line: [m.name, vm ? `${m.kind} (vm)` : m.kind, inst?.status ?? "Missing", session, text] };
  }));
  const members: ProjectMemberStatus[] = reads.map((r) => r.row);
  const rows: string[][] = reads.map((r) => r.line);
  if (warn !== null) for (const r of reads) for (const line of r.warnings) warn(line);
  return { members, rows, controlUp: instances.get(CONTROL)?.status === "Running" };
}

export function pauseText(p: PauseState): string {
  const who = p.by === "human" ? "the human" : "a preview";
  return `${p.state === "paused" ? "paused" : "waits to be paused"} by ${who} since ${p.since}` +
    (p.by === "human" ? `: forge team resume restarts it` : `: the host resumes it when the preview is gone`);
}

// `status` : celui de `forge team status --json --quick`.
export async function readStatus(ctx: Context, p: ProjectConfig): Promise<Result<"status">> {
  const { members } = await memberStatuses(ctx, p, null);
  const pilotRestart = pilotRestartReading();
  return { members, problems: null, tickets: null, ...(pilotInstructionsStale() ? { pilotStale: true as const } : {}), ...(pilotRestart !== undefined ? { pilotRestart } : {}) };
}

// `tickets.list` : sans statut, ceux qui ne sont ni `done` ni `cancelled`.
export async function readTickets(ctx: Context, p: ProjectConfig, params: Params<"tickets.list">, traceDeps?: TraceDeps): Promise<Result<"tickets.list">> {
  // T-208.2 : la durée de chaque étape, dans le journal de l'hôte quand la lecture est lente (list-trace.ts) ; elle ne change aucun résultat.
  const trace = startTrace(traceDeps);
  const raw = params.statuses ?? [];
  const statuses = raw.length > 0 ? raw : TICKET_STATUSES.filter((s) => s !== "done" && s !== "cancelled");
  const r = await trace.time("control", () => readControl(ctx, { op: "tickets", ...(statuses.length > 0 ? { status: statuses } : {}) }));
  const { tickets, problems } = r as { tickets: Record<string, unknown>[]; problems: string[] };
  // Une seule commande git par miroir répond pour tous les tickets, au lieu d'un `git rev-parse` par ticket.
  const wanted = tickets.map(({ stack, rebasing, repositoryName }) => baseWanted(p, stack, rebasing === true, repositoryName));
  const asked = new Map<string, Set<string>>();
  for (const w of wanted) if (w.tip) (asked.get(w.tip.mirror) ?? asked.set(w.tip.mirror, new Set()).get(w.tip.mirror)!).add(w.tip.ref);
  const tips = new Map<string, Map<string, string>>();
  await trace.time("mirrors", () => Promise.all([...asked].map(async ([mirror, refs]) => { tips.set(mirror, await mirrorTips(ctx, mirror, [...refs])); })));
  // Une seule lecture d'instances pour les membres, la mémoire et le disque (T-208.1) ; si elle échoue, [] comme avant (une sonde).
  const instances = await trace.time("members", () => listInstances(ctx));
  // Une annotation : si la lecture des exécuteurs échoue, la liste des tickets se lit quand même.
  const seen = await trace.time("members", () => memberStatuses(ctx, p, null, undefined, { marks: true, instances }).then((r) => r.members, () => []));
  const pauses = pauseLines(seen);
  const lines = trace.time("assembly", () => tickets.map(({ stack: _stack, rebasing: _rebasing, repositoryName: _repositoryName, ...line }, i) => {
    const w = wanted[i]!;
    const paused = pauses.get(String(line.id));
    // La pause d'un exécuteur (T-131) : le contrôle ne la voit pas, l'hôte la pose sur l'état que le canal a calculé.
    const placed = paused === undefined || line.state === undefined ? {} : stageFields(withPauses(
      { stage: (line.stage ?? null) as Stage | null, state: line.state as State | null, reason: (line.stateReason ?? null) as StateReason | null, since: (line.stateSince ?? null) as string | null }, paused));
    return { ...line, ...placed, ...(w.tip ? w.settle(tips.get(w.tip.mirror)!.get(w.tip.ref) ?? null) : w.state), ...(paused === undefined ? {} : { paused }) };
  }));
  // Le dépassement de la mémoire de l'hôte (T-18.2) : le contrôle ne le voit pas, l'hôte le dit ici.
  // T-134 : combien de tickets attendent la revue de l'humain (`awaits: "review"`, retenus après deux QA compris) : c'est ce nombre qui
  // règle le débit, le travail en cours n'a pas de limite. Sur les tickets lus : une lecture filtrée par statut ne compte que les siens.
  const awaitingReview = lines.filter((l) => (l as { awaits?: unknown }).awaits === "review").length;
  // La mémoire se relit à chaque lecture ; le disque se garde 5 s par session (keptDiskProblems). Les deux partent ensemble.
  const [memory, disk] = await Promise.all([trace.time("memory", () => currentMemoryProblems(ctx, instances)), trace.time("disk", () => keptDiskProblems(ctx, instances))]);
  const answer = trace.time("assembly", () => ({ tickets: lines as unknown as Result<"tickets.list">["tickets"], awaitingReview, problems: [...memory, ...disk, ...pauseProblems(seen), ...problems] }));
  const running = new Set(instances.filter((i) => i.status === "Running").map((i) => i.name));
  trace.finish(ctx, { executors: projectMembers(p).filter((m) => m.kind === "executor" && running.has(m.name)).length, repositories: asked.size, tickets: tickets.length });
  return answer;
}

// L'état de la base d'un ticket (conflits, §5.5) : `rebasing` pendant un rebase ;
// sinon le bas de sa pile comparé à la pointe de sa base dans le miroir
// d'origine : `current` s'il y est posé, `behind` sinon ; null sans branche
// posée (ni fiche ni `builtOn`) ou sans pile. `repository` : le owner/repo,
// pour forge sync.
type BaseState = { base: "current" | "behind" | "rebasing" | null; baseBranch: string | null; repository: string | null };
// Ce que l'état de la base d'un ticket demande : sa réponse toute faite, ou la pointe d'une réf d'un miroir à lire
// (`tip`) et comment conclure une fois lue (`settle`).
// T-221.4 : `ticketRepository`, le nom du dépôt du ticket, donne `repository` quand la pile est nulle (un ticket fini ou annulé),
// sans rien dire de plus sur la base ; absent d'un contrôle d'avant, le résultat est alors celui d'avant.
export function baseWanted(p: ProjectConfig, stack: unknown, rebasing: boolean, ticketRepository?: unknown):
  { state: BaseState; tip?: undefined; settle?: undefined } | { tip: { mirror: string; ref: string }; settle: (tip: string | null) => BaseState; state?: undefined } {
  const s = stack as { repository?: unknown; branch?: unknown; base?: unknown } | null | undefined;
  if (typeof s !== "object" || s === null || typeof s.repository !== "string" || typeof s.branch !== "string" || typeof s.base !== "string" ||
    !Object.hasOwn(p.repositories, s.repository)) {
    const named = typeof ticketRepository === "string" && Object.hasOwn(p.repositories, ticketRepository) ? p.repositories[ticketRepository]!.repo : null;
    return { state: { base: null, baseBranch: null, repository: named } };
  }
  const repository = p.repositories[s.repository]!.repo;
  const plain = s.base.startsWith("stack:") ? null : s.base;
  if (plain === null) return { state: { base: null, baseBranch: null, repository } };
  if (rebasing) return { state: { base: "rebasing", baseBranch: plain, repository } };
  const builtOn = branchRecord(s.repository, s.branch)?.builtOn ?? null;
  if (builtOn === null) return { state: { base: null, baseBranch: plain, repository } };
  return {
    tip: { mirror: repoOriginMirror(s.repository), ref: `refs/heads/${plain}` },
    settle: (tip) => tip === null ? { base: null, baseBranch: plain, repository } : { base: tip === builtOn ? "current" : "behind", baseBranch: plain, repository },
  };
}

export async function baseState(ctx: Context, p: ProjectConfig, stack: unknown, rebasing: boolean, ticketRepository?: unknown): Promise<BaseState> {
  const w = baseWanted(p, stack, rebasing, ticketRepository);
  return w.tip ? w.settle(await mirrorTip(ctx, w.tip.mirror, w.tip.ref)) : w.state;
}

// Les pointes de plusieurs réfs d'un même miroir, par un seul git (`for-each-ref`) : une réf absente n'y est pas.
export async function mirrorTips(ctx: Context, mirror: string, refs: string[]): Promise<Map<string, string>> {
  // for-each-ref lit ses arguments comme des motifs : un nom de branche valide n'a jamais de `*?[\`, donc une réf qui en porte n'est pas demandée (sa pointe reste absente).
  const literal = refs.filter((ref) => !/[*?[\\]/.test(ref));
  if (literal.length === 0) return new Map();
  const r = await ctx.exec(["git", `--git-dir=${mirror}`, "for-each-ref", "--format=%(objectname) %(refname)", ...literal],
    { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs: GIT_MS });
  if (r.timedOut) throw new ForgeError(`git for-each-ref in ${mirror} timed out after ${GIT_MS / 1000} s`);
  const tips = new Map<string, string>();
  if (r.code !== 0) return tips;
  for (const line of r.stdout.split("\n")) {
    const [sha, ref] = line.trim().split(" ");
    if (sha && ref) tips.set(ref, sha);
  }
  return tips;
}

// Les commentaires de la réponse de `forge-team ticket` : sans eux, le dernier
// verdict de QA serait illisible, jamais « aucune QA ».
export function ticketComments(id: string, t: unknown): Comment[] {
  const list = (t as { comments?: unknown }).comments;
  const readable = Array.isArray(list) && list.every((c) => typeof c === "object" && c !== null &&
    typeof (c as Comment).author === "string" && typeof (c as Comment).kind === "string" && typeof (c as Comment).text === "string");
  if (!readable) throw new ForgeError(`${id}: the control's reply has no readable comments: its last QA cannot be read`);
  return list as Comment[];
}

// `ticket.read` (sans `actions`, que le handler ajoute) : le ticket entier, ses briefs
// (présents ou non dans le dossier des briefs, que l'hôte lit lui-même) et ses fichiers
// de mission.
export async function readTicket(ctx: Context, p: ProjectConfig, params: Params<"ticket.read">) {
  const id = params.id;
  // Les deux lectures du contrôle ne s'ordonnent pas : elles partent ensemble.
  const [t, m] = await Promise.all([
    readControl(ctx, { op: "ticket", id }),
    readControl(ctx, { op: "mission", id }),
  ]);
  const reply = t as {
    ticket: Ticket; subtasks: Subtask[]; requests: Request[]; runs?: Run[]; briefs?: { path: string; hash: string | null; version?: number }[];
    problems?: { code?: string; text: string; retryAt: string | null }[];
    // Un ticket préparé sur un écran (lot 4) ; absents d'un contrôle d'avant.
    preparation?: Preparation | null; questions?: Request[]; revisions?: Revision[];
    // Ce que le ticket attend (T-12) ; absents d'un contrôle d'avant.
    dependsOn?: WaitLine[]; retained?: boolean; startsFrom?: { ticket: string; branch: string } | null;
    // T-146 : le ticket annulé qu'il reprend, et les tickets qui reprennent celui-ci ; absents d'un contrôle d'avant.
    resumes?: { ticket: string; branch: string | null } | null; resumedBy?: string[];
    // T-161.1 : sa place dans la file du Pilote, ou null ; absent d'un contrôle d'avant.
    queueRank?: number | null;
  };
  const mission = m as { spec: string | null; answers: string | null; split: string | null };
  const prep = reply.preparation ?? null;
  const questions = reply.questions ?? [];
  const revisions = reply.revisions ?? [];
  const comments = ticketComments(id, t);
  const toClose = prsToClose(reply.ticket.status, reply.subtasks, comments);
  const origins = originsOf(comments);
  const store = briefsDir(p);
  const tk = reply.ticket;
  // Où en est sa pile face à sa base (#240, lot 2), comme dans la liste : le bas
  // de la pile sans les sous-tâches fusionnées, et un rebase pas fini.
  const repo = tk.repositories[0];
  const bottom = repo === undefined ? undefined : stackOf(reply.subtasks, repo.name, mergedOf(comments))[0];
  const stack = repo === undefined || bottom === undefined ? null : { repository: repo.name, branch: `agent/${bottom.id}`, base: repo.base };
  const rebasing = reply.subtasks.some((x) => x.reason === "rebase" && x.status !== "done" && x.status !== "cancelled");
  // Ce que attend une revue déposée : un ticket annulé ou terminé la clôt (T-26).
  const pendingWait = fixesWait(tk.status, { rebasing, waiting: (reply.requests ?? []).filter((x) => x.answer === null || x.answer === undefined).length });
  const { base, baseBranch, repository } = await baseState(ctx, p, stack, rebasing, repo?.name);
  // Depuis quand il attend l'humain (#240, lot 3), par la règle de la liste.
  const held = heldForHuman(tk, comments);
  // Les demandes des développeurs (`requests`) et les questions du Pilote : ce qu'attend sa préparation passe avant.
  const { awaits, waitingSince } = awaitsAndSince(tk.status, held, prep, [...reply.requests, ...questions], revisions, comments);
  // Un contrôle d'avant le lot 3 : ni passages, ni titres, ni date (null, jamais deviné).
  const runs = reply.runs ?? [];
  // Une proposition de suite d'avant le carnet (T-113) : seule la section d'un compte rendu déjà écrit en montre l'état courant ;
  // `ticket.read` ne la rend plus (un poste d'avant ne la trouve pas : le champ est facultatif).
  const proposal = followUpOf(comments);
  // L'étape et l'état (T-131), par le calcul que la liste appelle : ce que font les exécuteurs s'annote, une lecture qui échoue ne coûte que la pause.
  const members = await memberStatuses(ctx, p, null, undefined, { marks: true }).then((r) => r.members, () => []);
  const mine = members.flatMap((e) => e.mission?.ticket === id ? [e.mission.subtask] : []);
  const working = mine.length + reply.subtasks.filter((x) => x.status === "in-dev" && !mine.includes(x.id)).length;
  const stageState = stageAndState({
    status: tk.status, prep, held, requests: [...reply.requests, ...questions], revisions, comments, parked: tk.parked ?? null, changing: tk.changing ?? null, pilotGaveUp: gaveUpOf(prep, comments),
    refusedFixes: pendingWait === "closed" ? 0 : refusedReviews(comments).length,
    problems: (reply.problems ?? []).flatMap((x) => x.code === undefined ? [] : [{ code: x.code }]), dependsOn: reply.dependsOn ?? [], retained: reply.retained === true,
    subtasks: reply.subtasks, paused: pauseLines(members).get(id) ?? [], ready: reply.subtasks.filter((x) => x.status === "ready").length, working,
  });
  return {
    ...stageFields(stageState),
    ticket: { id: tk.id, title: tk.title, description: tk.description, status: tk.status, priority: tk.priority,
      repositories: tk.repositories.map((r) => ({ name: r.name, base: r.base })), updatedAt: tk.updatedAt ?? null,
      // Le nom donné par l'écran qui l'a créé (décision 96) ; null d'un contrôle d'avant.
      createdBy: tk.createdBy ?? null,
      // Les options que l'humain a cochées (T-133) : qui et quand ; vide d'un ticket sans option ou d'un contrôle d'avant.
      options: optionsList(tk.options) },
    held,
    // Pourquoi il est retenu (#240) : two-kos, no-defect, ou null.
    heldReason: heldReason(tk, comments),
    // T-155 : « three-refusals » quand la QA a refusé trois fois de suite en nommant des défauts (champ de plus : `heldReason` garde
    // ses valeurs) ; `offered` : les gestes de l'humain que cet état offre. Absents d'un hôte d'avant.
    heldCause: heldCause(tk, comments),
    offered: [
      ...(heldCause(tk, comments) === "three-refusals" ? ["relaunch"] : []),
      // « accepter malgré le refus » : un ticket « à vous » dont le dernier refus n'est pas encore accepté (T-155).
      ...(heldForHuman(tk, comments) && acceptanceOfLast(comments) === null ? ["accept"] : []),
      // Accepter plus tôt (T-155) : un premier ou un second refus dont les correctifs sont en cours ou finis, pas encore accepté.
      ...(acceptableEarly(tk, comments) && acceptanceOfLast(comments) === null ? ["accept"] : []),
    ],
    // T-155 : le ticket attend le dossier que la mission courte de QA produit (le dernier refus est accepté plus tôt), « dossier » ; null
    // sinon. Il n'est alors pas « à vous ». Absent d'un hôte d'avant.
    awaiting: awaitsDossier(tk, comments) ? "dossier" : null,
    // Ce que l'humain a accepté du dernier refus (T-155) : qui, quand, les défauts ; null sinon ; absent d'un hôte d'avant.
    accepted: acceptanceOfLast(comments),
    // Les correctifs d'une revue déposés, pas encore créés (T-26) : par revue, ce qu'ils sont.
    pendingFixes: pendingReviews(comments).map((r) => ({ review: r.id, wait: pendingWait, fixes: r.fixes.map((f) => ({ fixes: f.fixes, title: f.title })) })),
    // Les revues refusées que l'humain n'a ni redéposées ni écartées (T-45), avec la raison du refus.
    refusedFixes: pendingWait === "closed" ? [] : refusedReviews(comments).map((r) => ({ review: r.id, reason: r.refused ?? "", fixes: r.fixes.map((f) => ({ fixes: f.fixes, title: f.title })) })),
    lastQa: lastVerdict(comments)?.verdict ?? null,
    // Un ticket retenu par l'humain (en pause, à lancer) ne compte pas dans le temps où un ticket l'attend (T-145).
    awaits, waitingSince: tk.parked !== undefined || tk.changing !== undefined || awaits === "launch" ? null : waitingSince,
    // La pause du ticket (T-145) : qui l'a posée et quand, ou null ; absent d'un contrôle d'avant. Pas la pause d'un exécuteur (`paused`).
    parked: tk.parked ?? null,
    // Le changement ouvert (T-146) : qui, quand, le fichier et la version, ou null ; absent d'un contrôle d'avant.
    changing: tk.changing ?? null,
    // Les tickets qu'il attend, chacun avec son état et s'il est satisfait ; `retained` : prêt mais retenu par eux (T-12).
    dependsOn: reply.dependsOn ?? [], retained: reply.retained === true,
    // Le ticket dont il part (T-23), ou null.
    startsFrom: reply.startsFrom ?? null,
    // Le lien d'un ticket repris (T-146) : l'ancien ticket annulé et la branche d'où il part, ou null ; `resumedBy` : ceux qui reprennent celui-ci.
    resumes: reply.resumes ?? null, resumedBy: reply.resumedBy ?? [],
    // « Enchaîner » (T-134) : qui a posé l'option et quand, ou null ; absent d'un contrôle d'avant.
    chain: tk.chain ?? null,
    // « Faire passer maintenant » (T-134) : qui a posé la marque, quand, et la mission interrompue pour lui, ou null ; absent d'un contrôle d'avant.
    pass: tk.pass ?? null,
    base, baseBranch, repository,
    briefs: (reply.briefs ?? []).map((b) => ({ path: b.path, hash: b.hash, ...(b.version === undefined ? {} : { version: b.version }), present: briefFile(store, b.path) !== null })),
    subtasks: reply.subtasks.map((s) => ({ id: s.id, repository: s.repository, position: s.position, rank: s.rank, status: s.status,
      kind: s.kind, fixes: s.fixes, reason: s.reason, branch: s.branch, pr: s.pr, title: s.title ?? null, text: s.text,
      // T-154 : la sous-tâche de résolution d'un replacement dit laquelle elle a replacée ; absent des autres (et d'un hôte d'avant).
      ...(resolutionOf(s) === null ? {} : { resolves: resolutionOf(s)!.replaced }),
      // T-176 : un correctif posé pour une sous-tâche fusionnée dit laquelle, et sur quelle branche il est posé ; calculé par le programme.
      ...(repairOf(s, origins) === undefined ? {} : { repairsMerged: repairOf(s, origins) }),
      // Ses passages, du plus ancien au plus récent : qui y a travaillé, quand, et comment ça a fini.
      runs: runs.filter((r) => r.subtask === s.id).map((r) => ({ id: r.id, executor: r.executor, kind: r.kind, startedAt: r.startedAt, endedAt: r.endedAt, outcome: r.outcome })) })),
    requests: reply.requests.map((r) => ({ id: r.id, subtask: r.subtask, text: r.text, type: r.type ?? null, recommended: r.recommended, answer: r.answer })),
    // La sous-tâche que la base garde (#240, lot 3) ; null pour un commentaire d'avant.
    // `gesture` et `by` : ceux d'un texte de l'humain sur un écran (lot 4), null sinon.
    comments: comments.map((c) => ({
      id: c.id, author: c.author, kind: c.kind, subtask: c.subtask ?? null, at: c.at, text: c.text, gesture: c.gesture ?? null, by: c.by ?? null,
    })),
    // T-221 : les pull requests sans objet que le poste ferme (sous-tâche annulée, ou ticket annulé), calculées ici de ses sous-tâches et de ses notes ;
    // absent sans objet. Rien n'est écrit en annulant : tous les chemins d'annulation sont couverts. Capacité `tickets.pr-closing`.
    ...(toClose.length === 0 ? {} : { prsToClose: toClose }),
    mission: { spec: mission.spec ?? null, answers: mission.answers ?? null, split: mission.split ?? null },
    // Ce qui bloque le ticket au dernier tour de l'orchestrateur (première installation, §6.1).
    problems: reply.problems ?? [],
    // Chaque passage de QA, relu des verdicts de l'orchestrateur (#240).
    qa: qaPasses(comments),
    // T-173 : ce que reproche le dernier tour d'un ticket retenu, et les tours d'avant à part ; null d'un ticket pas retenu ; absent d'un hôte d'avant.
    lastRound: lastRound(tk, comments, reply.subtasks),
    // Le compte rendu de relecture de la dernière entrée en human-review, et la proposition de titre et de corps
    // de la PR de chaque sous-tâche (spec T-24) ; null et [] pour un ticket qui n'en a pas : le texte mécanique.
    reviewReport: ((r) => (r === null ? null : { ...r, text: withCurrentFollowUp(r.text, proposal) }))(reviewOf(comments)),
    // T-147 : le dossier de la QA, pièce après pièce dans l'ordre des lectures (notes de livraison, tests de l'humain,
    // écart avec le cadre, résumé), avant les textes de pull request ; null pour un ticket qui n'en a pas.
    dossier: dossierReading(dossierOf(comments), dossierWrittenOf(comments)),
    // T-156 : la visite guidée (les étapes, leur sensibilité, la marque « pas complète »), la sensibilité du ticket et celle de chaque sous-tâche ; null sans visite.
    // T-166 : sans visite contrôlée, l'état et sa cause (une liste fermée) à côté ; la sensibilité du ticket y est « inconnue ».
    tour: tourReading(tourOf(comments), tourStateOf(comments), toShip(reply.subtasks, mergedOf(comments))),
    tourState: tourStateOf(comments),
    // T-148 : le relevé cumulé de ce que la QA a vérifié (chaque ligne avec son commit et sa marque) et ce qui est à revérifier ; null sans relevé.
    record: recordReading(recordOf(comments, tk.id)),
    prProposals: proposalsOf(comments),
    // Lot 4 : la préparation d'un ticket préparé sur un écran, null pour un ticket du terminal.
    preparation: prep === null ? null : preparationReading(prep, questions, revisions, comments, { changing: tk.changing ?? null, rank: reply.queueRank ?? null }),
  };
}

// `notebook.read` (T-113) : les entrées du carnet, lues dans l'état de l'orchestrateur par le canal de l'humain, jamais par
// celui du Pilote ni par le contrôle. Une entrée est un texte d'agent : rendue telle quelle, sans rien en faire ; la forme est
// revérifiée par le schéma du verbe avant de partir pour le poste.
export async function readNotebook(ctx: Context, params: { offset?: number; limit?: number } = {}): Promise<Result<"notebook.read">> {
  // Les deux entrées de la suite (T-212.1) ne partent que si elles sont données : sans elles, la même requête qu'avant.
  const reply = await humanCall(ctx, { op: "notebook", ...(params.offset === undefined ? {} : { offset: params.offset }), ...(params.limit === undefined ? {} : { limit: params.limit }) });
  if (!Array.isArray(reply.entries) || typeof reply.truncated !== "boolean") throw new RpcError("control-unreachable", "the reserved channel answered something unreadable");
  // `notReturned` (T-128) : combien d'entrées la lecture n'a pas rendues ; absent d'un orchestrateur d'avant.
  // Le deuxième étage (T-128.3), tel que l'orchestrateur le rend ; la forme est revérifiée par le schéma du verbe.
  const more = Object.fromEntries(["subjects", "subjectsNotReturned", "pending", "setAside", "setAsideNotReturned", "consolidation"].flatMap((k) => (reply[k] === undefined ? [] : [[k, reply[k]]])));
  return { entries: reply.entries, truncated: reply.truncated, ...(typeof reply.notReturned === "number" ? { notReturned: reply.notReturned } : {}), ...more } as Result<"notebook.read">;
}

// `notebook.consolidate` (T-128.3) : la demande « Consolider maintenant », sur le canal de l'humain ; la consolidation part au tour suivant.
export async function consolidateNotebook(ctx: Context): Promise<Result<"notebook.consolidate">> {
  const reply = await humanCall(ctx, { op: "consolidate" });
  if (typeof reply.pending !== "number") throw new RpcError("control-unreachable", "the reserved channel answered something unreadable");
  return { pending: reply.pending, running: reply.running === true, already: reply.already === true } as Result<"notebook.consolidate">;
}

// `ticket.revision` : une version entière (lot 4, §7).
export async function readRevision(ctx: Context, params: Params<"ticket.revision">): Promise<Result<"ticket.revision">> {
  const { id, file, revision } = params;
  const t = await readControl(ctx, { op: "ticket", id });
  const v = ((t as { revisions?: Revision[] }).revisions ?? []).find((r) => r.file === file && r.revision === revision);
  if (v === undefined) throw new RpcError("not-found", `${id} has no ${file} revision ${revision}`);
  return v as Result<"ticket.revision">;
}

// Un fichier de brief est du texte : de l'UTF-8 valide, sans octet nul, 1 Mio au plus.
const BRIEF_SHOW_MAX = 1_048_576;
function asText(b: Buffer): string | null {
  if (b.length > BRIEF_SHOW_MAX || b.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return null;
  }
}

function modifiedOf(abs: string): { modified?: number } {
  try {
    const st = lstatSync(abs);
    return st.isFile() && Number.isFinite(st.mtimeMs) ? { modified: Math.floor(st.mtimeMs) } : {};
  } catch {
    return {};
  }
}

// `brief.read` : les fichiers d'un jeu, ou un fichier, lus par l'hôte dans son
// dossier des briefs, sans suivre de lien.
export function readBrief(p: ProjectConfig, params: Params<"brief.read">): Result<"brief.read"> {
  const store = briefsDir(p);
  const raw = params.path;
  if (isSetName(raw)) {
    if (!isSetFolder(store, raw)) throw new RpcError("not-found", `no brief set ${raw}`);
    // `modified` (capacité `briefs.dates`) : la date d'écriture du fichier, un `lstat` sans suivre de lien ; absent quand il ne se lit pas.
    const files = listSet(store, raw).map((f) => ({
      path: f.path, bytes: f.bytes, text: f.bytes <= BRIEF_SHOW_MAX && asText(readStoreFile(store, `${raw}/${f.path}`)) !== null,
      ...modifiedOf(join(store, raw, f.path)),
    }));
    return { set: raw, files };
  }
  if (splitStorePath(raw) === null) throw new RpcError("usage", `${printableText(raw)} is not a brief set nor a file of one (<set> or <set>/<path>)`);
  const f = briefFile(store, raw);
  if (f === null) throw new RpcError("not-found", `${printableText(raw)} is not a file of the brief store`);
  const buf = f.bytes > BRIEF_SHOW_MAX ? null : readStoreFile(store, raw);
  const text = buf === null ? null : asText(buf);
  // `image` (capacité `briefs.images`) : un fichier qui n'est pas du texte, de 1 Mio au plus, que sa signature (pas son nom) dit PNG ou
  // JPEG et dont l'en-tête tient dans 4096 px de côté ; la lecture reste celle de `readStoreFile` (aucun lien suivi). Sinon rien de plus.
  if (text === null && f.bytes <= CAPTURE_BYTES_MAX) {
    const img = buf === null ? null : inspectImage(buf);
    if (buf !== null && img !== null && !("refused" in img)) {
      return { path: raw, bytes: f.bytes, text, image: { format: img.format, width: img.width, height: img.height, data: buf.toString("base64") } };
    }
  }
  return { path: raw, bytes: f.bytes, text };
}

// `briefs.citations` (T-215.1) : lecture seule, recalculée à chaque appel ; le calcul est dans services/briefs/citations.ts.
export function readBriefCitations(p: ProjectConfig, params: Params<"briefs.citations">): Result<"briefs.citations"> {
  const store = briefsDir(p);
  if (!isSetFolder(store, params.set)) throw new RpcError("not-found", `no brief set ${params.set}`);
  return readCitations(store, params.set);
}

// briefs.list : ce que `forge team briefs-list` sait, en valeurs.
// T-160 : le retrait est offert sur chaque jeu sauf celui que le Studio tient à son pas (l'hôte le refuserait) ; les tickets en cours
// qui en viennent, il les relit au retrait.
export const readBriefSets = (p: ProjectConfig): Result<"briefs.list"> => ({
  sets: listSets(briefsDir(p)).map((s) => ({ ...s, actions: p.briefs.studio?.set === s.set ? [] : [{ verb: "briefs.remove" as const, params: { set: s.set } }] })),
});

// project.read : ce que `forge team project-read` rend, moins ce que la console n'a pas à voir : `kept`, `publicKeys`
// (jamais une clé de déploiement, pas même sa moitié publique) et `version`. Par liste blanche, pour qu'un champ
// ajouté plus tard à project-read ne sorte pas sans qu'on le relise. Aucune connexion à GitHub : readProject ne lit
// que la config, les miroirs de l'hôte et le système.
export async function readProjectVerb(ctx: Context): Promise<Result<"project.read">> {
  const r = await readProject(ctx, configPath());
  const project = r.project === null ? null : {
    repositories: Object.fromEntries(Object.entries(r.project.repositories).map(([n, x]) =>
      [n, { repo: x.repo, deployKey: x.deployKey !== false, base: x.base, contributor: x.contributor === true,
        ...(x.ci && { ci: { command: x.ci.command, ...(x.ci.timeoutSeconds !== undefined && { timeoutSeconds: x.ci.timeoutSeconds }) } }) }])),
    executors: { count: r.project.executors.count, memory: r.project.executors.memory, kind: r.project.executors.kind,
      cpu: r.project.executors.cpu, disk: r.project.executors.disk, packages: r.project.executors.packages },
    control: { memory: r.project.control.memory },
  };
  // Les réglages, un à un (capacité `project.settings`) : la liste blanche est dans readProject, jamais « tout ce que la config tient ».
  const settings = r.settings === undefined ? {} : { settings: {
    repositories: Object.fromEntries(Object.entries(r.settings.repositories).map(([n, x]) => [n, { lfs: x.lfs, specDir: x.specDir }])),
    executors: { strict: r.settings.executors.strict, egressExceptions: r.settings.executors.egressExceptions },
    // Le schéma borne chaque chaîne : une valeur plus longue que sa borne est coupée ici, pour qu'elle ne fasse pas refuser toute la réponse.
    tickets: { connector: r.settings.tickets.connector, prefix: r.settings.tickets.prefix.slice(0, 100),
      gitIdentity: r.settings.tickets.gitIdentity && { name: r.settings.tickets.gitIdentity.name.slice(0, 500), email: r.settings.tickets.gitIdentity.email.slice(0, 500) } },
    briefs: { dir: r.settings.briefs.dir.slice(0, 4096),
      ...(r.settings.briefs.studio && { studio: { folder: r.settings.briefs.studio.folder.slice(0, 1000), set: r.settings.briefs.studio.set.slice(0, 200) } }) },
  } };
  return { project, vm: r.vm, host: r.host, bases: r.bases, read: r.read, studio: r.studio, ...settings } as Result<"project.read">;
}
