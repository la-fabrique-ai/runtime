// forge team converge | status | sync | assign | release | for-repo |
// task-base | upload-pack | ticket | shipped | merged | peer-comments, du côté de l'hôte : un projet (forge à tickets),
// c'est-à-dire un container de contrôle, N exécuteurs, et par dépôt un miroir
// d'origine et un miroir des agents. Les missions viennent de l'orchestrateur
// du contrôle, par l'API ; `assign` et `release` sont la main de l'humain sur un
// exécuteur, sans l'orchestrateur.
import type { Context } from "../context.ts";
import { ForgeError } from "../context.ts";
import { restartApiService } from "../api/access.ts";
import { agentsRead, agentsWrite } from "./agents.ts";
import { Journal, journalPath } from "../api/journal.ts";
import { cloneStates, humanAssign, humanRelease, MISSION_KEY, mirrorTip, readHeld } from "../api/missions.ts";
import { INSTRUCTION_MAX } from "../api/protocol.ts";
import { branchRecord, readBranchRecords } from "../branch-records.ts";
import type { ForgeConfig } from "../config.ts";
import { loadConfig } from "../config.ts";
import { provisioningMarker } from "../containers.ts";
import { readEnvFile } from "../dotenv.ts";
import { sessionState, typeNotice, type SessionState } from "../hc-session.ts";
import { execAsAgentArgv, forgeProject, incus, listInstances, type Instance } from "../incus.ts";
import { fetchMirrorLfs, refreshMirror } from "../mirror.ts";
import { checkDeployKey } from "../deploy-key.ts";
import { hostPath } from "../host-paths.ts";
import type { HeldMission } from "../orchestrator/host.ts";
import { configPath } from "../paths.ts";
import { printableText } from "../printable.ts";
import { noticeReceipt, PEER_COMMENT_BATCH, type PilotDelivery } from "../pilot-notice.ts";
import { ensurePilot, tellPilot } from "../pilot.ts";
import { refreshPilotClones } from "./pilot.ts";
import { CONTROL, ensureRepoMirrors, projectMembers, repoOriginMirror, repoTeamMirror, type ProjectMember } from "../project.ts";
import type { ProjectConfig } from "../project-config.ts";
import {
  convergeControl, convergeExecutor, ORCH_DIR, ORCH_HOME, ORCH_USER, orchestratorState, provisionControl, provisionExecutor,
  type OrchestratorState,
} from "../project-provision.ts";
import {
  isTicketId, TICKET_STATUSES, type Comment, type Preparation, type Request, type Revision, type Run, type Subtask, type Ticket,
} from "../tickets/model.ts";
import { preparationReading } from "../orchestrator/preparation.ts";
import { heldForHuman, heldReason, lastVerdict, qaPasses } from "../orchestrator/verdicts.ts";
import { mergedOf } from "../orchestrator/merged.ts";
import { awaitsAndSince } from "../orchestrator/waiting.ts";
import { stackOf } from "../orchestrator/rule.ts";
import { briefFile, splitStorePath } from "../orchestrator/links.ts";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRIEF_BOUNDS, briefsDir, isBriefPath, isSetFolder, isSetName, listSet, readStoreFile } from "../briefs.ts";
import { confirmSent, listSets, receiveSet, sendSet, type Received, type SentFile } from "../briefs-transfer.ts";
import { readable } from "../briefs-host.ts";
import { columnWidths, formatRow } from "../table.ts";
import { hostReserveBytes, memoryWarning } from "../team-memory.ts";
import { validateGitRef } from "../validate.ts";
import { handedOutSecrets } from "./api.ts";
import { requireHostLfs } from "./provision.ts";
import { EMPTY_REPO, knownBase, learnBase, repoBase } from "../repo-base.ts";
import { checkRepositories, readProject, writeProject } from "../project-write.ts";
import { writeStudio } from "../studio-write.ts";

const USAGE = `Usage: forge team converge
       forge team status [--json] [--quick]
       forge team sync <repository>
       forge team assign <executor> <sub-task> [--repository <name>] [--base <ref>]   (the instruction is read from stdin)
       forge team release <executor>
       forge team for-repo <owner/repo> | task-base <repository> | upload-pack <repository>   (read by forge fetch and forge ship)
       forge team ticket <ticket> | shipped <ticket> | merged <ticket> | peer-comments <ticket> | cancel <ticket> | answer <ticket> <n>
         (read by forge fetch, forge ship and forge comments; shipped and peer-comments read a JSON array on stdin)
       forge team briefs-receive <set> | briefs-send <set> | briefs-sent <set> | briefs-list | briefs-changed <change>
       forge team pr-states <ticket>   (called by forge sync: a JSON array of merged sub-tasks on stdin)
       forge team tickets-read [<status>…] | ticket-read <ticket> | brief-read <set>[/<path>] | repositories
       forge team retry <ticket>   (forget the orchestrator's waits for a ticket: forge retry)
       forge team project-read | project-write | repo-check <repository>…   (called by forge project; project-write reads the project on stdin)
       forge team studio-write   (called by forge connect studio: the bridge and its token as JSON on stdin)
         (called by forge tickets, forge ticket and forge briefs: one JSON line, version 1)
         (called by forge briefs: an archive on stdin or stdout, never a path on a command line)`;

// `hostMemory` : la RAM de l'hôte, en octets ; les tests la fixent.
export type TeamOptions = {
  json?: boolean; quick?: boolean; repository?: string; base?: string; stdin?: () => Promise<string>; hostMemory?: number;
  // Les octets d'une archive de briefs, lus sur stdin ou écrits sur stdout ; les tests les fixent.
  stdinBytes?: () => Promise<Buffer>; stdoutBytes?: (b: Buffer) => void;
};

// Ce que `forge team status --json` dit d'un membre d'un projet.
export type ProjectMemberStatus = {
  name: string; kind: ProjectMember["kind"]; present: boolean;
  mission: HeldMission | null; // celle d'un exécuteur ; toujours null pour le contrôle
  session: SessionState; // "none" quand il est absent ou arrêté
  // Le contrôle seul : l'état du service forge-orchestrator ; "inactive"
  // quand le container est absent ou arrêté.
  orchestrator?: OrchestratorState;
};
// `problems` : ceux du dernier tour de l'orchestrateur, lus par son canal ;
// `tickets` : les tickets en cours, lus de même ; null quand ils n'ont pas pu
// être lus (ou avec --quick).
export type TicketLine = {
  id: string; title: string; status: string; priority: number; waiting: number; held?: boolean;
  // Conflits, §5.5 : absents quand le contrôle ne dit pas la pile du ticket.
  base?: "current" | "behind" | "rebasing" | null; baseBranch?: string | null;
};
export type ProjectStatus = { members: ProjectMemberStatus[]; problems: string[] | null; tickets: TicketLine[] | null };

const SUBCOMMANDS = [
  "converge", "status", "sync", "assign", "release", "for-repo", "task-base", "upload-pack", "ticket", "shipped", "merged", "peer-comments", "cancel", "answer", "pr-states", "retry",
  "briefs-receive", "briefs-send", "briefs-sent", "briefs-list", "briefs-changed", "gesture", "tickets-read", "ticket-read", "revision-read", "brief-read", "repositories",
  "project-read", "project-write", "repo-check", "studio-write", "agents-read", "agents-write",
];

export async function cmdTeam(ctx: Context, args: string[], opts: TeamOptions = {}): Promise<number> {
  const [sub, a, b] = args;
  if (!SUBCOMMANDS.includes(sub ?? "")) throw new ForgeError(USAGE);
  if (opts.json && sub !== "status") throw new ForgeError(`--json only goes with status: forge team status --json\n${USAGE}`);
  if (opts.quick && sub !== "status") throw new ForgeError(`--quick only goes with status: forge team status --quick\n${USAGE}`);
  if ((opts.repository !== undefined || opts.base !== undefined) && sub !== "assign") {
    throw new ForgeError(`--repository and --base only go with assign\n${USAGE}`);
  }
  // forge project : avec ou sans projet, une ligne JSON.
  if (sub === "project-read") return void ctx.out(JSON.stringify(await readProject(ctx, configPath()))), 0;
  if (sub === "project-write") {
    const { publicKeys } = await writeProject(ctx, configPath(), await (opts.stdin ?? readStdin)());
    ctx.out(JSON.stringify({ version: 1, written: true, publicKeys }));
    return 0;
  }
  // forge agents : les réglages des agents, avec ou sans projet ; le changement
  // sur stdin, et la réponse est la lecture qui le suit.
  if (sub === "agents-read") {
    if (a !== undefined && a !== "models") throw new ForgeError("forge team agents-read [models]");
    return void ctx.out(JSON.stringify(await agentsRead(ctx, a === "models"))), 0;
  }
  if (sub === "agents-write") {
    agentsWrite(await (opts.stdin ?? readStdin)());
    return void ctx.out(JSON.stringify(await agentsRead(ctx, false))), 0;
  }
  // forge connect studio : le jeton arrive sur stdin, jamais en argument.
  if (sub === "studio-write") {
    const { connected } = writeStudio(configPath(), await (opts.stdin ?? readStdin)());
    ctx.out(JSON.stringify({ version: 1, connected }));
    return 0;
  }
  // Plusieurs dépôts en un appel : une seule connexion transmise (relecture de la #234).
  if (sub === "repo-check") {
    if (a === undefined) throw new ForgeError(`a repository name is required.\n${USAGE}`);
    ctx.out(JSON.stringify({ version: 1, repositories: await checkRepositories(ctx, configPath(), args.slice(1)) }));
    return 0;
  }
  const cfg = loadConfig(configPath());
  // Lu par une machine (forge fetch) : sans projet, pas de message sur stdout.
  if (cfg.project === null) {
    if (sub === "for-repo") return 1;
    throw new ForgeError(`no project in ${configPath()}: declare "project" there first (see docs/project.md).`);
  }
  const p = cfg.project;
  switch (sub) {
    case "converge": return converge(ctx, p, cfg, a, opts);
    case "status": return status(ctx, p, opts.json === true, opts.quick === true);
    case "sync": return sync(ctx, p, a);
    case "assign": return assignCommand(ctx, p, a, b, opts);
    case "release": return releaseCommand(ctx, p, a);
    case "for-repo": return forRepo(ctx, p, a);
    case "task-base": return taskBase(ctx, p, a);
    case "ticket": return ticketCommand(ctx, p, a);
    case "shipped": return humanGesture(ctx, a, async (id) => ({ op: "shipped", id, prs: readPrs(await (opts.stdin ?? readStdin)()) }));
    case "merged": return humanGesture(ctx, a, async (id) => ({ op: "merged", id }));
    case "cancel": return humanGesture(ctx, a, async (id) => ({ op: "cancel", id }));
    case "pr-states": return prStatesCommand(ctx, a, opts.stdin ?? readStdin);
    case "retry": return retryCommand(ctx, a);
    // La réponse de l'humain sur stdin, jamais dans un argv (forge answer).
    case "answer": return humanGesture(ctx, a, async (id) => {
      if (b === undefined || !/^[1-9][0-9]{0,8}$/.test(b)) throw new ForgeError("forge team answer <ticket> <n>: n is a request number");
      return { op: "answer", id, request: b, text: (await (opts.stdin ?? readStdin)()).replace(/[\r\n]+$/, "") };
    });
    case "peer-comments": return peerCommentsCommand(ctx, a, opts.stdin ?? readStdin);
    case "gesture": return gestureCommand(ctx, p, opts.stdin ?? readStdin);
    case "briefs-receive": return briefsReceive(ctx, p, a, opts.stdinBytes ?? stdinBytes);
    case "briefs-send": return briefsSend(p, a, opts.stdoutBytes ?? ((b) => process.stdout.write(b)));
    case "briefs-sent": return briefsSent(p, a, opts.stdin ?? readStdin);
    case "briefs-list": return void ctx.out(JSON.stringify(listSets(briefsDir(p)))), 0;
    case "briefs-changed": return briefsChangedCommand(ctx, p, a);
    case "tickets-read": return ticketsRead(ctx, p, args.slice(1));
    case "repositories": return repositories(ctx, p);
    case "ticket-read": return ticketRead(ctx, p, a);
    case "revision-read": return revisionRead(ctx, a, b, args[3]);
    case "brief-read": return briefRead(ctx, p, a);
    default: return uploadPack(ctx, p, a);
  }
}

// ---------------------------------------------------------------- les briefs

// Ce que l'archive d'un jeu peut peser au plus : le jeu, et l'en-tête de chaque fichier.
const ARCHIVE_MAX = BRIEF_BOUNDS.setBytes + BRIEF_BOUNDS.files * 2048 + 16 * 1024 * 1024;

async function stdinBytes(): Promise<Buffer> {
  if (process.stdin.isTTY) throw new ForgeError("the archive is read from stdin: forge briefs push sends it");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += (chunk as Buffer).length;
    if (size > ARCHIVE_MAX) throw new ForgeError(`the archive is larger than ${ARCHIVE_MAX} bytes`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

// `forge team briefs-receive <set>` : l'archive, d'abord dans un fichier du
// dossier des briefs, remplace le jeu ; une ligne JSON dit ce qui a changé.
async function briefsReceive(ctx: Context, p: ProjectConfig, set: string | undefined, read: () => Promise<Buffer>): Promise<number> {
  const store = briefsDir(p);
  if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set ?? "")} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  const archive = join(store, `.incoming-${randomUUID()}.tar`);
  let received: Received;
  try {
    writeFileSync(archive, await read(), { mode: 0o600, flag: "wx" });
    received = readable(() => receiveSet(store, set, archive));
  } finally {
    rmSync(archive, { force: true });
  }
  if (received.change === null) {
    ctx.out(JSON.stringify(received));
    return 0;
  }
  // Le jeu est en place : un orchestrateur muet ne défait pas le dépôt.
  ctx.out(JSON.stringify({ ...received, ...await tellChange(ctx, store, received.change.number) }));
  return 0;
}

// Un changement des briefs d'un ticket (briefs-changes.ts), dit à
// l'orchestrateur ticket par ticket par le canal réservé, puis au Pilote par
// une ligne : le jeu et un nombre, jamais un chemin ni un texte.
async function tellChange(ctx: Context, store: string, n: number): Promise<{ tickets: { ticket: string; outcome: string }[]; pilot: string; pilotDelivery?: PilotDelivery }> {
  const file = join(store, ".forge", "changes", String(n), "change.json");
  let record: { set: string; tickets: { ticket: string; paths: { path: string }[] }[] };
  try {
    record = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new ForgeError(`change ${n} has no readable change.json in ${store}`);
  }
  const tickets: { ticket: string; outcome: string }[] = [];
  for (const t of record.tickets) {
    const r = await humanClient(ctx, { op: "brief-changed", id: t.ticket, change: n, paths: t.paths.map((x) => x.path) });
    let outcome = "not told";
    if (r.code === 0) {
      try {
        const v = JSON.parse(r.reply) as { outcome?: unknown };
        if (typeof v.outcome === "string") outcome = v.outcome;
      } catch {}
    }
    tickets.push({ ticket: t.ticket, outcome });
  }
  const untold = tickets.filter((t) => t.outcome === "not told").map((t) => t.ticket);
  if (untold.length > 0) ctx.err(`the orchestrator was not told of ${untold.join(", ")}: forge team briefs-changed ${n} sends it again`);
  const touched = tickets.filter((t) => t.outcome === "stopped" || t.outcome === "noted").length;
  if (touched === 0) return { tickets, pilot: "nothing" };
  const delivery = await tellPilot(ctx, `[forge] briefs ${record.set}: ${touched} tickets touched by a change (/workspace/briefs/.forge/changes/${n}/)`);
  return { tickets, ...noticeReceipt(delivery) };
}

// `forge team briefs-changed <n>` : le même changement, dit de nouveau.
async function briefsChangedCommand(ctx: Context, p: ProjectConfig, raw: string | undefined): Promise<number> {
  if (raw === undefined || !/^[1-9][0-9]{0,8}$/.test(raw)) throw new ForgeError("forge team briefs-changed takes a change number");
  ctx.out(JSON.stringify({ change: Number(raw), ...await tellChange(ctx, briefsDir(p), Number(raw)) }));
  return 0;
}

// `forge team briefs-send <set>` : l'archive des fichiers du Pilote sur stdout.
function briefsSend(p: ProjectConfig, set: string | undefined, write: (b: Buffer) => void): number {
  const store = briefsDir(p);
  const out = join(store, `.outgoing-${randomUUID()}.tar`);
  try {
    sendSet(store, set ?? "", out);
    write(readFileSync(out));
  } finally {
    rmSync(out, { force: true });
  }
  return 0;
}

// `forge team briefs-sent <set>` : [{path, hash}…] sur stdin, ce que la machine
// de l'humain a écrit.
async function briefsSent(p: ProjectConfig, set: string | undefined, read: () => Promise<string>): Promise<number> {
  let v: unknown;
  try {
    v = JSON.parse(await read());
  } catch {
    throw new ForgeError("briefs-sent reads a JSON array of {path, hash} on stdin");
  }
  if (!Array.isArray(v) || !v.every((f) => typeof f === "object" && f !== null && isBriefPath((f as SentFile).path) &&
    typeof (f as SentFile).hash === "string")) {
    throw new ForgeError("briefs-sent reads a JSON array of {path, hash} on stdin");
  }
  readable(() => confirmSent(briefsDir(p), set ?? "", v as SentFile[]));
  return 0;
}

async function readStdin(): Promise<string> {
  // Un terminal ne donne pas de consigne : le dire plutôt qu'attendre sans rien afficher.
  if (process.stdin.isTTY) throw new ForgeError("the instruction is read from stdin: forge team assign <executor> <sub-task> < instruction.md");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += (chunk as Buffer).length;
    if (size > INSTRUCTION_MAX) throw new ForgeError(`the instruction is longer than ${INSTRUCTION_MAX} bytes.`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// La main de l'humain sur un exécuteur (spec §6.10) : une mission `dev` de la
// sous-tâche, sa consigne lue sur stdin. Le dépôt et la base viennent des
// options, sinon de la fiche de la branche (une sous-tâche déjà confiée), sinon
// du seul dépôt du projet et de origin/main. Ni l'orchestrateur ni les tickets
// ne sont consultés ; l'hôte garde ses propres refus (un exécuteur occupé, une
// sous-tâche tenue ailleurs).
async function assignCommand(
  ctx: Context, p: ProjectConfig, to: string | undefined, subtask: string | undefined, opts: TeamOptions,
): Promise<number> {
  if (to === undefined || subtask === undefined) throw new ForgeError(`an executor and a sub-task are required.\n${USAGE}`);
  const record = readBranchRecords().find((r) => r.branch === `agent/${subtask}`);
  const repos = Object.keys(p.repositories);
  const repository = opts.repository ?? record?.repository ?? (repos.length === 1 ? repos[0] : undefined);
  if (repository === undefined) {
    throw new ForgeError(`the project has several repositories: say which one with --repository (${repos.join(", ")})`);
  }
  // Sans --base ni fiche : la base du dépôt (sa branche par défaut), jamais `main` d'office.
  let base = opts.base ?? record?.base;
  if (base === undefined) {
    const known = await knownBase(ctx, p, repository, repoOriginMirror(repository));
    if (known === null) throw new ForgeError(EMPTY_REPO(repository, p.repositories[repository]!.repo));
    base = `origin/${known}`;
  }
  if (opts.base !== undefined) validateGitRef(base);
  const instruction = await (opts.stdin ?? readStdin)();
  const mission = {
    kind: "dev", ticket: subtask.slice(0, Math.max(0, subtask.indexOf("."))), subtask, repository,
    branch: `agent/${subtask}`, base, instruction,
    // La main de l'humain n'envoie aucun fichier de mission.
    files: { spec: null, answers: null, split: null }, briefs: [],
  };
  await humanAssign(ctx, p, Journal.open(journalPath()), handedOutSecrets(ctx), to, mission);
  ctx.out(`Assigned ${subtask} to ${to} (${repository}, from ${base}).`);
  return 0;
}

async function releaseCommand(ctx: Context, p: ProjectConfig, to: string | undefined): Promise<number> {
  if (to === undefined) throw new ForgeError(`an executor is required.\n${USAGE}`);
  await humanRelease(ctx, p, Journal.open(journalPath()), to);
  ctx.out(`Released ${to}.`);
  return 0;
}

function requireRepository(p: ProjectConfig, name: string | undefined): string {
  if (name === undefined || !Object.hasOwn(p.repositories, name)) {
    throw new ForgeError(`${name === undefined ? "a repository name is required" : `${name} is not a repository of the project`} ` +
      `(declared: ${Object.keys(p.repositories).join(", ")}).\n${USAGE}`);
  }
  return name;
}

// La mission que tient un exécuteur (MISSION_KEY), lue comme l'API la lit ;
// "unreadable" pour une valeur abîmée, qui n'est ni libre ni lisible.
const heldMission = (i: Instance | undefined) => readHeld(i?.config[MISSION_KEY]);

function missionLabel(m: ProjectMember, held: HeldMission | null | "unreadable"): string {
  if (m.kind === "control") return "-";
  if (held === "unreadable") return "unreadable";
  if (held === null) return "free";
  // Une mission dev se lit comme avant ; une autre dit son genre (une QA, son
  // ticket ; un correctif, la sous-tâche dont il prend la branche).
  if (held.kind === "qa") return `qa ${held.ticket} (${held.repository})`;
  if (held.kind === "dev" && held.branch !== `agent/${held.subtask}`) {
    return `fix ${held.subtask} of ${held.branch.replace(/^agent\//, "")} (${held.repository})`;
  }
  return `${held.kind === "rebase" ? "rebase " : ""}${held.subtask} (${held.repository})`;
}

// Les miroirs de chaque dépôt (l'agent SSH transmis), puis chaque membre :
// absent, il est provisionné ; à moitié provisionné, laissé tel quel ; présent,
// il reçoit les fichiers, devices et clones de la version courante. converge ne
// supprime jamais un container, et ne remplit pas les miroirs des agents : c'est
// le `done` de l'API qui y range une branche.
async function converge(ctx: Context, p: ProjectConfig, cfg: ForgeConfig, team: string | undefined, opts: TeamOptions): Promise<number> {
  if (team !== undefined) {
    throw new ForgeError(`a project converges as a whole: forge team converge, without a team (got ${printableText(team)}).\n${USAGE}`);
  }
  // Un .env illisible, ouvert aux autres ou mal formé arrête tout, avant le premier container.
  if (p.executors.env !== null) readEnvFile(p.executors.env);
  if (Object.values(p.repositories).some((r) => r.lfs)) await requireHostLfs(ctx);
  // Une clé de déploiement absente ou ouverte arrête tout, avant le premier miroir.
  for (const r of Object.values(p.repositories)) if (r.deployKey !== null) checkDeployKey(hostPath(r.deployKey));
  await ensureRepoMirrors(ctx, p);

  const existing = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  const wanted = projectMembers(p);
  // Le contrôle, prêt pour la session du Pilote ; ses instructions ont-elles changé ?
  let control: { changed: boolean } | null = null;
  for (const m of wanted) {
    if (!existing.has(m.name)) {
      await (m.kind === "control" ? provisionControl : provisionExecutor)(ctx, cfg, m);
      if (m.kind === "control") control = { changed: false };
      continue;
    }
    if (await provisioningMarker(ctx, m.name) !== null) {
      ctx.err(`WARNING: ${m.name} is half-provisioned: left as is. Delete it (incus --project ${forgeProject()} delete ${m.name} --force) and run converge again.`);
      continue;
    }
    ctx.out(`Updating ${m.name}...`);
    const r = await (m.kind === "control" ? convergeControl : convergeExecutor)(ctx, cfg, m);
    if (m.kind === "control") control = { changed: r.instructionsChanged };
    // Une session lancée ne relit pas ses instructions (#190, point 9).
    const holding = m.kind === "executor" ? heldMission(existing.get(m.name)) : null;
    if (r.instructionsChanged && holding !== null && holding !== "unreadable") {
      ctx.out(`NOTE: ${m.name}: its instructions changed; its session on ${holding.subtask} keeps the old ones until its next mission.`);
    }
  }
  // Le service ne connaît que les membres de la config qu'il a lue au démarrage.
  await restartApiService(ctx);
  if (control !== null) await pilotSession(ctx, control.changed);

  const instances = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  printTable(ctx, wanted.map((m) => [m.name, m.kind, instances.get(m.name)?.status ?? "Missing", missionLabel(m, heldMission(instances.get(m.name)))]));
  // Un exécuteur en trop (count abaissé) reste : son clone peut porter du travail.
  const declared = new Set(wanted.map((m) => m.name));
  for (const i of instances.values()) {
    const role = i.config["user.forge.role"];
    if ((role === "executor" || role === "control") && !declared.has(i.name)) ctx.out(`${i.name}: not in the config, left as is`);
  }
  // Un avertissement, jamais un refus : les limites ne sont pas toutes atteintes en même temps.
  const overbooked = memoryWarning(cfg, await hostReserveBytes(ctx), opts.hostMemory);
  if (overbooked !== null) ctx.err(overbooked);
  return 0;
}

function printTable(ctx: Context, rows: string[][], head = ["NAME", "KIND", "STATUS", "MISSION"]): void {
  const table = rows.map((r) => r.map(printableText));
  const widths = columnWidths([head, ...table]);
  ctx.out(formatRow(head, widths));
  for (const row of table) ctx.out(formatRow(row, widths));
}

// Les problèmes du dernier tour de l'orchestrateur, demandés à son canal par
// aiuser dans le contrôle (`forge-team problems --json`) ; null si le contrôle
// ou le canal ne répond pas, ce qui n'est pas une erreur.
const PROBLEMS_MS = 8_000;
async function orchestratorProblems(ctx: Context, running: boolean): Promise<string[] | null> {
  if (!running) return null;
  const r = await execAsAgentArgv(ctx, CONTROL, ["forge-team", "problems", "--json"], { timeoutMs: PROBLEMS_MS });
  if (r.timedOut || r.code !== 0) return null;
  try {
    const v: unknown = JSON.parse(r.stdout);
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
  } catch {
    return null;
  }
}

// Les tickets en cours (de `spec` à `pr-review`), par priorité, lus comme les
// problèmes ; null si le contrôle ou le canal ne répond pas.
const UNDER_WAY = ["spec", "dev", "qa", "human-review", "pr-review"];
async function ticketsUnderWay(ctx: Context, p: ProjectConfig, running: boolean): Promise<TicketLine[] | null> {
  if (!running) return null;
  const r = await execAsAgentArgv(ctx, CONTROL, ["forge-team", "tickets", "--json", ...UNDER_WAY], { timeoutMs: PROBLEMS_MS });
  if (r.timedOut || r.code !== 0) return null;
  try {
    const v: unknown = JSON.parse(r.stdout);
    const ok = (t: unknown): t is TicketLine => {
      const o = t as Record<string, unknown>;
      return typeof t === "object" && t !== null && typeof o.id === "string" && typeof o.title === "string" &&
        typeof o.status === "string" && typeof o.priority === "number" && Number.isSafeInteger(o.waiting);
    };
    if (!Array.isArray(v) || !v.every(ok)) return null;
    const lines: TicketLine[] = [];
    for (const { stack, rebasing, ...line } of v as (TicketLine & { stack?: unknown; rebasing?: unknown })[]) {
      if (stack === undefined) {
        lines.push(line);
        continue;
      }
      const { base, baseBranch } = await baseState(ctx, p, stack, rebasing === true);
      lines.push({ ...line, base, baseBranch });
    }
    return lines;
  } catch {
    return null;
  }
}

// Aucun miroir à rafraîchir en mode projet. `--quick` ne demande pas les
// problèmes de l'orchestrateur.
async function status(ctx: Context, p: ProjectConfig, json: boolean, quick: boolean): Promise<number> {
  const instances = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  const members: ProjectMemberStatus[] = [];
  const rows: string[][] = [];
  for (const m of projectMembers(p)) {
    const inst = instances.get(m.name);
    const held = m.kind === "executor" ? heldMission(inst) : null;
    if (held === "unreadable") ctx.err(`WARNING: ${m.name} has an unreadable ${MISSION_KEY}: release it.`);
    const session = inst?.status === "Running" ? await sessionState(ctx, m.name) : "none";
    // L'agent attend à son écran (l'écran de confiance de Claude Code, une
    // question) : la mission n'avance plus sans l'humain.
    if (m.kind === "executor" && held !== null && held !== "unreadable" && session === "blocked") {
      ctx.err(`WARNING: ${m.name} holds ${held.subtask} but its agent is blocked, waiting for an answer on its screen: read it with hc read <machine>/agent`);
    }
    // Un exécuteur libre dont un clone a des changements suivis refuserait
    // toute mission : l'API le dit `unknown` à l'orchestrateur, qui ne lui en
    // donne plus ; l'humain, lui, l'apprend ici.
    if (m.kind === "executor" && held === null && inst?.status === "Running") {
      for (const c of await cloneStates(ctx, m.name, p)) {
        if (c.state === "clean") continue;
        ctx.err(c.state === "dirty"
          ? `WARNING: ${m.name} is free but /workspace/${c.repository} has uncommitted changes: it gets no mission until they are committed or discarded.`
          : `WARNING: ${m.name} is free but git status in /workspace/${c.repository} failed or did not answer: it gets no mission until it does.`);
      }
    }
    const row: ProjectMemberStatus = { name: m.name, kind: m.kind, present: inst !== undefined, mission: held === "unreadable" ? null : held, session };
    let label = missionLabel(m, held);
    if (m.kind === "control") {
      row.orchestrator = inst?.status === "Running" ? await orchestratorState(ctx, m.name) : "inactive";
      label = `orchestrator ${row.orchestrator}`;
    }
    members.push(row);
    rows.push([m.name, m.kind, inst?.status ?? "Missing", session, label]);
  }
  const controlUp = instances.get(CONTROL)?.status === "Running";
  const problems = quick ? null : await orchestratorProblems(ctx, controlUp);
  const tickets = quick ? null : await ticketsUnderWay(ctx, p, controlUp);
  if (json) {
    ctx.out(JSON.stringify({ members, problems, tickets } satisfies ProjectStatus));
    return 0;
  }
  printTable(ctx, rows, ["NAME", "KIND", "STATUS", "SESSION", "MISSION"]);
  if (quick) return 0;
  if (tickets === null) {
    ctx.out("tickets: unavailable");
  } else if (tickets.length === 0) {
    ctx.out("");
    ctx.out("TICKETS");
    ctx.out("no ticket under way");
  } else {
    ctx.out("");
    ctx.out("TICKETS");
    const idWidth = Math.max(...tickets.map((t) => t.id.length));
    const statusWidth = Math.max(...tickets.map((t) => t.status.length));
    for (const t of tickets) {
      const waits = t.held === true ? "  (waits for you after two failed QAs)"
        : t.waiting > 0 ? `  (waits for ${t.waiting} answer${t.waiting === 1 ? "" : "s"})` : "";
      const b = t.base === "behind" ? `  (behind ${t.baseBranch})` : t.base === "rebasing" ? `  (rebasing on ${t.baseBranch})` : "";
      ctx.out(printableText(`${t.id.padEnd(idWidth)}  ${t.status.padEnd(statusWidth)}  ${t.title}${waits}${b}`));
    }
  }
  if (problems === null) {
    ctx.out("orchestrator's problems: unavailable");
  } else if (problems.length > 0) {
    ctx.out("");
    ctx.out("PROBLEMS");
    for (const line of problems) ctx.out(printableText(line));
  }
  return 0;
}

// La session du Pilote : lancée si elle ne tourne pas ; une session qui parle
// avec l'humain n'est jamais coupée, un changement de ses instructions se dit.
// Une session qui ne démarre pas est un avertissement : le reste du projet tourne.
async function pilotSession(ctx: Context, instructionsChanged: boolean): Promise<void> {
  try {
    if ((await ensurePilot(ctx)) === "started") {
      ctx.out(`Started the Pilot's session in ${CONTROL}.`);
    } else if (instructionsChanged) {
      ctx.out("NOTE: the Pilot's instructions changed; its session keeps the old ones until you run forge pilot <ticket> --fresh.");
    }
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(`WARNING: the Pilot's session did not start: ${e.message}`);
  }
}

// Le miroir d'origine d'un dépôt, depuis GitHub par l'agent SSH transmis.
async function sync(ctx: Context, p: ProjectConfig, name: string | undefined): Promise<number> {
  const repo = requireRepository(p, name);
  await refreshOriginMirror(ctx, p, repo);
  ctx.out(`Synced ${repo}.`);
  return 0;
}

// Rafraîchit le miroir d'origine d'un dépôt déclaré (et ses objets LFS) ; un
// échec dit comment faire passer l'agent SSH. `forge pilot` l'appelle aussi.
export async function refreshOriginMirror(ctx: Context, p: ProjectConfig, repo: string): Promise<void> {
  const { repo: ownerRepo, lfs, deployKey } = p.repositories[repo];
  // Avec une clé de déploiement, elle seule (décision 51) ; sinon l'agent transmis.
  const key = deployKey === null ? undefined : hostPath(deployKey);
  // Avant tout fetch : sans le paquet, l'étape LFS échouerait sur un message de git.
  if (lfs) await requireHostLfs(ctx);
  const hint = `Did your SSH agent reach the host? Run forge team sync ${repo} from your machine: it forwards the agent.`;
  const r = await refreshMirror(ctx, repoOriginMirror(repo), ownerRepo, undefined, key);
  if (r.code !== 0) throw new ForgeError(`refreshing the mirror of ${ownerRepo} failed: ${r.stderr.trim() || `exit code ${r.code}`}\n${hint}`);
  if ((await learnBase(ctx, p, repo, ownerRepo, repoOriginMirror(repo), { key })) === null) {
    ctx.err(`WARNING: ${EMPTY_REPO(repo, ownerRepo)}`);
    return;
  }
  if (lfs) {
    const l = await fetchMirrorLfs(ctx, repoOriginMirror(repo), ownerRepo, undefined, key);
    if (l.code !== 0) throw new ForgeError(`fetching the LFS objects of ${ownerRepo} failed: ${l.stderr.trim() || `exit code ${l.code}`}\n${hint}`);
    if (l.warning) ctx.err(`WARNING: ${l.warning}`);
  }
}

// Le laptop demande quel dépôt du projet est son clone : le nom sur stdout
// (le remote forge-<nom> du clone), ou rien et 1.
async function forRepo(ctx: Context, p: ProjectConfig, ownerRepo: string | undefined): Promise<number> {
  if (ownerRepo === undefined) throw new ForgeError(`an owner/repo is required.\n${USAGE}`);
  const found = Object.entries(p.repositories).find(([, r]) => r.repo.toLowerCase() === ownerRepo.toLowerCase());
  if (!found) return 1;
  ctx.out(found[0]);
  return 0;
}

// Une ligne `<sous-tâche>\t<base>` par branche `agent/<sous-tâche>` du dépôt,
// triées, depuis les enregistrements de branches : la forme que lisent fetch et
// ship (la tâche sans `agent/`, la base `origin/<b>` ou `agent/<x>`). Une base
// qui n'est pas une ref sûre est écartée (safeRef).
// Une valeur qui n'est pas une ref sûre se lit comme « inconnue » : le
// consommateur ne doit jamais recevoir de quoi injecter une option ou un
// séparateur de commande.
function safeRef(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    validateGitRef(value);
    return value;
  } catch {
    return "";
  }
}

async function taskBase(ctx: Context, p: ProjectConfig, name: string | undefined): Promise<number> {
  const repo = requireRepository(p, name);
  const bases = new Map<string, string>();
  for (const r of readBranchRecords()) {
    if (r.repository !== repo || !r.branch.startsWith("agent/")) continue;
    const base = safeRef(r.base);
    if (base) bases.set(r.branch.slice("agent/".length), base);
  }
  for (const task of [...bases.keys()].sort()) ctx.out(`${task}\t${bases.get(task)}`);
  return 0;
}

// Invoqué par le `git fetch` du laptop (remote.forge-<nom>.uploadpack) : le
// miroir des agents du dépôt, tel que les `done` l'ont rempli. stdout porte le
// protocole git : rien n'y est écrit avant l'attach. Le chemin que git ajoute est ignoré.
async function uploadPack(ctx: Context, p: ProjectConfig, name: string | undefined): Promise<number> {
  const repo = requireRepository(p, name);
  const protocol = process.env.GIT_PROTOCOL;
  const env = protocol !== undefined && /^version=[0-9]$/.test(protocol) ? { GIT_PROTOCOL: protocol } : undefined;
  return ctx.attach(["git", "-c", "core.hooksPath=/dev/null", "upload-pack", repoTeamMirror(repo)], env ? { env } : undefined);
}

// ------------------------------------------------ un ticket, pour le laptop (plan 3d, tâche 2)

// Le contrôle répond en 15 s, ou c'est un refus qui le dit (sortie 2).
const TICKET_MS = 15_000;

function requireTicketId(id: string | undefined): string {
  if (!isTicketId(id)) throw new ForgeError(`a ticket id is required, such as T-3\n${USAGE}`);
  return id;
}

type ReplySubtask = { id: string; repository: string; position: number; status: string; kind: string; pr: string | null; text: string };
type ReplyTicket = {
  ticket: { id: string; title: string; status: string; repositories: { name: string; base: string }[] };
  subtasks: ReplySubtask[];
  comments: Comment[];
};

// `forge team ticket <ticket>` : une ligne JSON, la pile de chaque dépôt du
// ticket (ses sous-tâches d'implémentation par position, le bas d'abord), le
// nombre de correctifs, ce qui n'est pas fini et les fichiers de mission. Lu
// par le canal du Pilote, en aiuser, comme `forge team status`.
async function ticketCommand(ctx: Context, p: ProjectConfig, raw: string | undefined): Promise<number> {
  const id = requireTicketId(raw);
  const read = async (argv: string[]): Promise<unknown | number> => {
    const r = await execAsAgentArgv(ctx, CONTROL, argv, { timeoutMs: TICKET_MS });
    if (r.timedOut) {
      ctx.err(`${CONTROL} did not answer in ${TICKET_MS / 1000} s`);
      return 2;
    }
    if (r.code !== 0) {
      ctx.err(printableText(r.stderr.trim().replace(/^forge-team: /, "") || `forge-team exited with code ${r.code}`));
      return r.code === 1 ? 1 : 2;
    }
    try {
      return JSON.parse(r.stdout) as unknown;
    } catch {
      ctx.err(`${CONTROL} answered something that is not JSON`);
      return 2;
    }
  };
  const t = await read(["forge-team", "ticket", id, "--json"]);
  if (typeof t === "number") return t;
  const m = await read(["forge-team", "mission", id, "--json"]);
  if (typeof m === "number") return m;
  const { ticket, subtasks } = t as ReplyTicket;
  const mission = m as { spec: string | null; answers: string | null };
  const stacks = ticket.repositories.map((r) => {
    if (r.base.startsWith("stack:")) throw new ForgeError(`${id}: ${r.name} is based on another ticket's stack, which comes with part 4`);
    const own = subtasks.filter((s) => s.kind === "implementation" && s.repository === r.name && s.status !== "cancelled")
      .sort((a, b) => a.position - b.position);
    return {
      repository: r.name, base: `origin/${r.base}`, specDir: p.repositories[r.name]?.specDir ?? null,
      subtasks: own.map((s) => ({ id: s.id, branch: `agent/${s.id}`, text: s.text.split("\n", 1)[0] ?? "", pr: s.pr })),
    };
  }).filter((s) => s.subtasks.length > 0);
  ctx.out(JSON.stringify({
    id: ticket.id, title: ticket.title, status: ticket.status, stacks,
    fixes: subtasks.filter((s) => s.kind === "fix" && s.status !== "cancelled").length,
    unfinished: subtasks.filter((s) => s.status !== "done" && s.status !== "cancelled").map((s) => s.id),
    cancelled: subtasks.filter((s) => s.status === "cancelled").length,
    spec: mission.spec, answers: mission.answers,
    // Le dernier verdict de QA (la borne de la boucle) : forge ship demande avant de livrer un ko.
    lastQa: lastVerdict(ticketComments(id, t))?.verdict ?? null,
  }));
  return 0;
}

// Les commentaires de la réponse de `forge-team ticket` : sans eux, le dernier
// verdict de QA serait illisible, jamais « aucune QA ».
function ticketComments(id: string, t: unknown): Comment[] {
  const list = (t as { comments?: unknown }).comments;
  const readable = Array.isArray(list) && list.every((c) => typeof c === "object" && c !== null &&
    typeof (c as Comment).author === "string" && typeof (c as Comment).kind === "string" && typeof (c as Comment).text === "string");
  if (!readable) throw new ForgeError(`${id}: the control's reply has no readable comments: its last QA cannot be read`);
  return list as Comment[];
}

// ---------------------------------------------------------------- les lectures de la machine de l'humain (plan d)

// Le canal du Pilote, lu en aiuser dans le contrôle. Un contrôle arrêté, ou qui
// ne répond pas : 2, nommé, rien sur stdout ; un refus du canal : 1.
async function readControl(ctx: Context, argv: string[]): Promise<unknown | number> {
  const control = (await listInstances(ctx)).find((i) => i.name === CONTROL);
  if (control?.status !== "Running") {
    ctx.err(`${CONTROL} is not running: forge team up`);
    return 2;
  }
  const r = await execAsAgentArgv(ctx, CONTROL, argv, { timeoutMs: TICKET_MS });
  if (r.timedOut) {
    ctx.err(`${CONTROL} did not answer in ${TICKET_MS / 1000} s`);
    return 2;
  }
  if (r.code !== 0) {
    ctx.err(printableText(r.stderr.trim().replace(/^forge-team: /, "") || `forge-team exited with code ${r.code}`));
    return r.code === 1 ? 1 : 2;
  }
  try {
    return JSON.parse(r.stdout) as unknown;
  } catch {
    ctx.err(`${CONTROL} answered something that is not JSON`);
    return 2;
  }
}

// `forge team tickets-read [<status>…]` : sans statut, ceux qui ne sont ni `done` ni `cancelled`.
async function ticketsRead(ctx: Context, p: ProjectConfig, raw: string[]): Promise<number> {
  for (const s of raw) {
    if (!(TICKET_STATUSES as readonly string[]).includes(s)) throw new ForgeError(`${printableText(s)} is not a ticket status (${TICKET_STATUSES.join(", ")})`);
  }
  const statuses = raw.length > 0 ? raw : TICKET_STATUSES.filter((s) => s !== "done" && s !== "cancelled");
  const r = await readControl(ctx, ["forge-team", "tickets", ...statuses, "--json", "--full"]);
  if (typeof r === "number") return r;
  const { tickets, problems } = r as { tickets: Record<string, unknown>[]; problems: unknown[] };
  const lines = [];
  for (const { stack, rebasing, ...line } of tickets) {
    lines.push({ ...line, ...(await baseState(ctx, p, stack, rebasing === true)) });
  }
  ctx.out(JSON.stringify({ version: 1, tickets: lines, problems }));
  return 0;
}

// L'état de la base d'un ticket (conflits, §5.5) : `rebasing` pendant un rebase ;
// sinon le bas de sa pile comparé à la pointe de sa base dans le miroir
// d'origine : `current` s'il y est posé, `behind` sinon ; null sans branche
// posée (ni fiche ni `builtOn`) ou sans pile. `repository` : le owner/repo,
// pour forge sync.
async function baseState(
  ctx: Context, p: ProjectConfig, stack: unknown, rebasing: boolean,
): Promise<{ base: "current" | "behind" | "rebasing" | null; baseBranch: string | null; repository: string | null }> {
  const s = stack as { repository?: unknown; branch?: unknown; base?: unknown } | null | undefined;
  if (typeof s !== "object" || s === null || typeof s.repository !== "string" || typeof s.branch !== "string" || typeof s.base !== "string" ||
    !Object.hasOwn(p.repositories, s.repository)) {
    return { base: null, baseBranch: null, repository: null };
  }
  const repository = p.repositories[s.repository]!.repo;
  const plain = s.base.startsWith("stack:") ? null : s.base;
  if (plain === null) return { base: null, baseBranch: null, repository };
  if (rebasing) return { base: "rebasing", baseBranch: plain, repository };
  const builtOn = branchRecord(s.repository, s.branch)?.builtOn ?? null;
  if (builtOn === null) return { base: null, baseBranch: plain, repository };
  const tip = await mirrorTip(ctx, repoOriginMirror(s.repository), `refs/heads/${plain}`);
  if (tip === null) return { base: null, baseBranch: plain, repository };
  return { base: tip === builtOn ? "current" : "behind", baseBranch: plain, repository };
}

// `forge team repositories` : les dépôts du projet, et lesquels ont une clé de
// déploiement (jamais son chemin) ; lu par forge sync.
function repositories(ctx: Context, p: ProjectConfig): number {
  ctx.out(JSON.stringify({
    version: 1,
    repositories: Object.entries(p.repositories).map(([name, r]) => ({ name, repo: r.repo, deployKey: r.deployKey !== null, base: repoBase(p, name) })),
  }));
  return 0;
}

// `forge team ticket-read <ticket>` : le ticket entier, ses briefs (présents ou
// non dans le dossier des briefs, que l'hôte lit lui-même) et ses fichiers de mission.
async function ticketRead(ctx: Context, p: ProjectConfig, raw: string | undefined): Promise<number> {
  const id = requireTicketId(raw);
  const t = await readControl(ctx, ["forge-team", "ticket", id, "--json"]);
  if (typeof t === "number") return t;
  const m = await readControl(ctx, ["forge-team", "mission", id, "--json"]);
  if (typeof m === "number") return m;
  const reply = t as {
    ticket: Ticket; subtasks: Subtask[]; requests: Request[]; runs?: Run[]; briefs?: { path: string; hash: string | null }[];
    problems?: { text: string; retryAt: string | null }[];
    // Un ticket préparé sur un écran (lot 4) ; absents d'un contrôle d'avant.
    preparation?: Preparation | null; questions?: Request[]; revisions?: Revision[];
  };
  const mission = m as { spec: string | null; answers: string | null; split: string | null };
  const prep = reply.preparation ?? null;
  const questions = reply.questions ?? [];
  const revisions = reply.revisions ?? [];
  const comments = ticketComments(id, t);
  const store = briefsDir(p);
  const tk = reply.ticket;
  // Où en est sa pile face à sa base (#240, lot 2), comme dans la liste : le bas
  // de la pile sans les sous-tâches fusionnées, et un rebase pas fini.
  const repo = tk.repositories[0];
  const bottom = repo === undefined ? undefined : stackOf(reply.subtasks, repo.name, mergedOf(comments))[0];
  const stack = repo === undefined || bottom === undefined ? null : { repository: repo.name, branch: `agent/${bottom.id}`, base: repo.base };
  const rebasing = reply.subtasks.some((x) => x.reason === "rebase" && x.status !== "done" && x.status !== "cancelled");
  const { base, baseBranch, repository } = await baseState(ctx, p, stack, rebasing);
  // Depuis quand il attend l'humain (#240, lot 3), par la règle de la liste.
  const held = heldForHuman(tk, comments);
  // Les demandes des développeurs (`requests`) et les questions du Pilote : ce qu'attend sa préparation passe avant.
  const { awaits, waitingSince } = awaitsAndSince(tk.status, held, prep, [...reply.requests, ...questions], revisions, comments);
  // Un contrôle d'avant le lot 3 : ni passages, ni titres, ni date (null, jamais deviné).
  const runs = reply.runs ?? [];
  ctx.out(JSON.stringify({
    version: 1,
    ticket: { id: tk.id, title: tk.title, description: tk.description, status: tk.status, priority: tk.priority,
      repositories: tk.repositories.map((r) => ({ name: r.name, base: r.base })), updatedAt: tk.updatedAt ?? null,
      // Le nom donné par l'écran qui l'a créé (décision 96) ; null d'un contrôle d'avant.
      createdBy: tk.createdBy ?? null },
    held,
    // Pourquoi il est retenu (#240) : two-kos, no-defect, ou null.
    heldReason: heldReason(tk, comments),
    lastQa: lastVerdict(comments)?.verdict ?? null,
    awaits, waitingSince,
    base, baseBranch, repository,
    briefs: (reply.briefs ?? []).map((b) => ({ path: b.path, hash: b.hash, present: briefFile(store, b.path) !== null })),
    subtasks: reply.subtasks.map((s) => ({ id: s.id, repository: s.repository, position: s.position, rank: s.rank, status: s.status,
      kind: s.kind, fixes: s.fixes, reason: s.reason, branch: s.branch, pr: s.pr, title: s.title ?? null, text: s.text,
      // Ses passages, du plus ancien au plus récent : qui y a travaillé, quand, et comment ça a fini.
      runs: runs.filter((r) => r.subtask === s.id).map((r) => ({ id: r.id, executor: r.executor, kind: r.kind, startedAt: r.startedAt, endedAt: r.endedAt, outcome: r.outcome })) })),
    requests: reply.requests.map((r) => ({ id: r.id, subtask: r.subtask, text: r.text, recommended: r.recommended, answer: r.answer })),
    // La sous-tâche que la base garde (#240, lot 3) ; null pour un commentaire d'avant.
    // `gesture` et `by` : ceux d'un texte de l'humain sur un écran (lot 4), null sinon.
    comments: comments.map((c) => ({
      id: c.id, author: c.author, kind: c.kind, subtask: c.subtask ?? null, at: c.at, text: c.text, gesture: c.gesture ?? null, by: c.by ?? null,
    })),
    mission: { spec: mission.spec ?? null, answers: mission.answers ?? null, split: mission.split ?? null },
    // Ce qui bloque le ticket au dernier tour de l'orchestrateur (première installation, §6.1).
    problems: reply.problems ?? [],
    // Chaque passage de QA, relu des verdicts de l'orchestrateur (#240).
    qa: qaPasses(comments),
    // Lot 4 : la préparation d'un ticket préparé sur un écran, null pour un ticket du terminal.
    preparation: prep === null ? null : preparationReading(prep, questions, revisions, comments),
  }));
  return 0;
}

// `forge team revision-read <ticket> <spec|split> <n>` : une version entière (lot 4, §7).
async function revisionRead(ctx: Context, raw: string | undefined, file: string | undefined, n: string | undefined): Promise<number> {
  const id = requireTicketId(raw);
  if ((file !== "spec" && file !== "split") || n === undefined || !/^[1-9][0-9]{0,8}$/.test(n)) {
    throw new ForgeError("forge team revision-read <ticket> <spec|split> <n>: a file and a revision number");
  }
  const t = await readControl(ctx, ["forge-team", "ticket", id, "--json"]);
  if (typeof t === "number") return t;
  const v = ((t as { revisions?: Revision[] }).revisions ?? []).find((r) => r.file === file && r.revision === Number(n));
  if (v === undefined) throw new ForgeError(`${id} has no ${file} revision ${n}`);
  ctx.out(JSON.stringify({ version: 1, ...v }));
  return 0;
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

// `forge team brief-read <set>[/<path>]` : les fichiers d'un jeu, ou un fichier,
// lus par l'hôte dans son dossier des briefs, sans suivre de lien.
function briefRead(ctx: Context, p: ProjectConfig, raw: string | undefined): number {
  const store = briefsDir(p);
  if (isSetName(raw)) {
    if (!isSetFolder(store, raw)) throw new ForgeError(`no brief set ${raw}`);
    const files = listSet(store, raw).map((f) => ({
      path: f.path, bytes: f.bytes, text: f.bytes <= BRIEF_SHOW_MAX && asText(readStoreFile(store, `${raw}/${f.path}`)) !== null,
    }));
    ctx.out(JSON.stringify({ version: 1, set: raw, files }));
    return 0;
  }
  if (splitStorePath(raw) === null) throw new ForgeError(`${printableText(String(raw ?? ""))} is not a brief set nor a file of one (<set> or <set>/<path>)`);
  const f = briefFile(store, raw!);
  if (f === null) throw new ForgeError(`${printableText(raw!)} is not a file of the brief store`);
  const text = f.bytes > BRIEF_SHOW_MAX ? null : asText(readStoreFile(store, raw!));
  ctx.out(JSON.stringify({ version: 1, path: raw, bytes: f.bytes, text }));
  return 0;
}

// `forge team pr-states <ticket>` : la liste JSON des sous-tâches fusionnées,
// sur stdin, au canal réservé ; une ligne `{"done": …}`.
// `forge team retry <ticket>` : l'orchestrateur oublie les attentes du ticket,
// par le canal réservé ; `{"cleared":<n>}` sur stdout (lu par forge retry).
async function retryCommand(ctx: Context, raw: string | undefined): Promise<number> {
  const id = requireTicketId(raw);
  const r = await humanClient(ctx, { op: "retry", id });
  if (r.code !== 0) return r.code;
  let cleared: unknown;
  try {
    cleared = (JSON.parse(r.reply) as { cleared?: unknown }).cleared;
  } catch {}
  if (typeof cleared !== "number") {
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  ctx.out(JSON.stringify({ cleared }));
  return 0;
}

async function prStatesCommand(ctx: Context, raw: string | undefined, stdin: () => Promise<string>): Promise<number> {
  const id = requireTicketId(raw);
  let merged: unknown;
  try {
    merged = JSON.parse(await stdin());
  } catch {
    throw new ForgeError("forge team pr-states reads a JSON array of sub-task ids on stdin");
  }
  if (!Array.isArray(merged)) throw new ForgeError("forge team pr-states reads a JSON array of sub-task ids on stdin");
  const r = await humanClient(ctx, { op: "pr-states", id, merged });
  if (r.code !== 0) return r.code;
  let done: unknown;
  try {
    done = (JSON.parse(r.reply) as { done?: unknown }).done;
  } catch {}
  if (typeof done !== "boolean") {
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  ctx.out(JSON.stringify({ done }));
  return 0;
}

// Le tableau [{subtask, url}…] de `forge team shipped`, lu sur stdin.
function readPrs(text: string): unknown[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ForgeError("forge team shipped reads a JSON array of {subtask, url} on stdin");
  }
  if (!Array.isArray(v)) throw new ForgeError("forge team shipped reads a JSON array of {subtask, url} on stdin");
  return v;
}

// Un geste de l'humain (`shipped`, `merged`) : le client du canal réservé,
// lancé dans le contrôle sous l'utilisateur de l'orchestrateur (son uid lu
// dans le container ; ni aiuser, ni root), la requête sur stdin, jamais dans
// un argv. Son code de sortie et son message sont relayés.
async function humanGesture(ctx: Context, raw: string | undefined, request: (id: string) => Promise<object>): Promise<number> {
  const id = requireTicketId(raw);
  return (await humanClient(ctx, await request(id))).code;
}

// Le client du canal réservé : son code (0, 1, 2) et sa ligne de réponse.
async function humanClient(ctx: Context, req: object): Promise<{ code: number; reply: string }> {
  const ids: string[] = [];
  for (const flag of ["-u", "-g"]) {
    const r = await ctx.exec(incus("exec", CONTROL, "--", "id", flag, ORCH_USER), { timeoutMs: TICKET_MS });
    const n = r.stdout.trim();
    if (r.timedOut || r.code !== 0 || !/^[1-9][0-9]*$/.test(n)) {
      ctx.err(`cannot read ${ORCH_USER}'s ids in ${CONTROL}: is the control container running?`);
      return { code: 2, reply: "" };
    }
    ids.push(n);
  }
  const r = await ctx.exec(incus("exec", CONTROL, "--user", ids[0]!, "--group", ids[1]!, "--env", `HOME=${ORCH_HOME}`, "--",
    "/usr/bin/node", `${ORCH_DIR}/lib/orchestrator/human-client.ts`), { input: JSON.stringify(req), timeoutMs: TICKET_MS });
  if (r.timedOut) {
    ctx.err(`${CONTROL} did not answer in ${TICKET_MS / 1000} s`);
    return { code: 2, reply: "" };
  }
  if (r.code !== 0) {
    ctx.err(printableText(r.stderr.trim() || `the reserved channel's client exited with code ${r.code}`));
    // Un refus : la ligne du canal, qui peut porter un code (lot 4).
    return { code: r.code === 1 ? 1 : 2, reply: r.code === 1 ? r.stdout.trim() : "" };
  }
  return { code: 0, reply: r.stdout.trim() };
}

// Les gestes d'un écran sur un ticket qu'il prépare (lot 4, §6), tels que le canal réservé les nomme.
// `new`, `cancel` et `retry` : créer un ticket, l'annuler, réessayer (décisions 97 et 98).
const SCREEN_GESTURES = ["prepare", "note", "answer", "tell", "spec-request", "request-change", "approve", "new", "cancel", "retry"];
const wakeLine = (id: string) => `[forge] ${id}: the human acted; read it with forge-team inbox ${id}`;

// `forge team gesture` : un geste, sa requête en JSON sur stdin (les textes et
// les noms jamais dans un argv), au canal réservé. Puis, pour `prepare`, les
// clones du Pilote mis à jour depuis les miroirs, sans atteindre l'origine
// (décision 94) ; quand la réponse dit `wake`, la session du Pilote lancée si
// elle est morte (ses clones d'abord), puis la ligne fixe qui le réveille, le
// ticket seul (décision 90). Une ligne JSON. Un refus qui a un code (`phase`,
// `stale`) finit stderr par la ligne du diagnostic, que lit la machine de dev.
async function gestureCommand(ctx: Context, p: ProjectConfig, stdin: () => Promise<string>): Promise<number> {
  let req: unknown;
  try {
    req = JSON.parse(await stdin());
  } catch {
    throw new ForgeError("forge team gesture reads a JSON object on stdin");
  }
  const r0 = req as { op?: unknown; id?: unknown };
  if (typeof req !== "object" || req === null || Array.isArray(req) || typeof r0.op !== "string" || !SCREEN_GESTURES.includes(r0.op)) {
    throw new ForgeError(`forge team gesture: not a gesture of a screen (${SCREEN_GESTURES.join(", ")})`);
  }
  // `new` n'a pas encore d'id : son dépôt, rempli quand le projet n'en déclare qu'un.
  let id = r0.op === "new" ? null : requireTicketId(r0.id as string | undefined);
  if (r0.op === "new" && (req as { repository?: unknown }).repository === undefined) {
    const repos = Object.keys(p.repositories);
    if (repos.length !== 1) throw new ForgeError(`the project has several repositories: say which one with --repository (${repos.join(", ")})`);
    (req as { repository?: string }).repository = repos[0]!;
  }
  const r = await humanClient(ctx, req);
  if (r.code === 2) return 2;
  let reply: Record<string, unknown>;
  try {
    reply = JSON.parse(r.reply) as Record<string, unknown>;
  } catch {
    if (r.code === 1) return 1;
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  if (r.code === 1) {
    const code = reply.code;
    if ((code === "phase" || code === "stale") && typeof reply.error === "string") {
      ctx.err(JSON.stringify({ version: 1, error: { code, message: reply.error, ...(Number.isSafeInteger(reply.current) ? { current: reply.current } : {}) } }));
    }
    return 1;
  }
  if (id === null) {
    // La réponse de `new` porte l'id du ticket créé.
    if (!isTicketId(reply.ticket)) {
      ctx.err("the reserved channel answered something unreadable");
      return 2;
    }
    id = reply.ticket;
  }
  if (r0.op === "prepare") await refreshPilotClones(ctx, Object.keys(p.repositories));
  let pilot: "told" | "started" | "not told" | null = null;
  if (reply.wake === true) {
    // Le geste est appliqué : un réveil qui échoue est un avertissement, jamais
    // un échec du geste (le renvoyer répond `already` et réveille de nouveau).
    try {
      let started = false;
      if (PILOT_DOWN.includes(await sessionState(ctx, CONTROL))) {
        if (r0.op !== "prepare") await refreshPilotClones(ctx, Object.keys(p.repositories));
        await ensurePilot(ctx);
        started = true;
      }
      await typeNotice(ctx, CONTROL, wakeLine(id));
      pilot = started ? "started" : "told";
    } catch (e) {
      ctx.err(`WARNING: ${id}: the gesture is applied, but the Pilot was not told: ${printableText(e instanceof Error ? e.message : String(e))}; send the gesture again to tell it`);
      pilot = "not told";
    }
  }
  const { ok: _ok, ...rest } = reply;
  ctx.out(JSON.stringify({ version: 1, ticket: id, ...rest, pilot }));
  return 0;
}

// La session du Pilote qui ne tourne pas : rien n'y est tapé, elle n'est pas lancée.
const PILOT_DOWN: readonly SessionState[] = ["none", "exited", "lost"];

// `forge team peer-comments <ticket>` : les commentaires des pairs, lus sur
// stdin, gardés par le canal réservé ; puis, s'il y en a de nouveaux, une ligne
// dans la session du Pilote, le geste de l'humain (décision 31) : l'id du
// ticket et un nombre, jamais le texte des commentaires. Le reçu distingue
// le nombre enregistré, l’accusé historique (pilot) et celui du lot (pilotDelivery).
async function peerCommentsCommand(ctx: Context, raw: string | undefined, stdin: () => Promise<string>): Promise<number> {
  const id = requireTicketId(raw);
  let comments: unknown;
  try {
    comments = JSON.parse(await stdin());
  } catch {
    throw new ForgeError("forge team peer-comments reads a JSON array of comments on stdin");
  }
  if (!Array.isArray(comments)) throw new ForgeError("forge team peer-comments reads a JSON array of comments on stdin");
  const r = await humanClient(ctx, { op: "peer-comments", id, comments });
  if (r.code !== 0) return r.code;
  let added: number;
  try {
    const v = JSON.parse(r.reply) as { added?: unknown };
    if (!Number.isSafeInteger(v.added)) throw new Error("no added");
    added = v.added as number;
  } catch {
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  if (added === 0) {
    ctx.out(JSON.stringify({ added, pilot: "nothing new" }));
    return 0;
  }
  const delivery = await tellPilot(ctx, `[forge] ticket ${id}: ${added} new peer comment${added === 1 ? "" : "s"}. Read all peer comments on this ticket (forge-team ticket ${id})`);
  // Only a short batch is known to be the last one on a 509182f workstation.
  // Its notice covers every stored comment, including earlier batches.
  ctx.out(JSON.stringify({ added, ...noticeReceipt(delivery, comments.length < PEER_COMMENT_BATCH) }));
  return 0;
}
