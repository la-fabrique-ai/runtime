// The engine of the screens, on the runtime: the same actions and replies as
// contract.ts, each answered by requests of the protocol (forge.ts, rpc.ts). The runtime
// holds the state; this process keeps the discovered aliases and what it has observed on each ticket.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { printable, printableText } from "../../../shared/src/safe-text/printable.ts";
import { INVISIBLE, stripHidden } from "../../../shared/src/safe-text/title.ts";
import { CommandError, type Action, type BriefsLocal, type DepositedBrief, type IssueDetail, type IssueSummary, type MissionDetail, type TeamMember, type Payloads, type PreparedFile, type Reply } from "./contract.ts";
import { OPTION_NAMES, TICKET_STATUSES, TICKET_TITLE_MAX } from "../../../shared/src/ticket/model.ts";
import { isBriefPath, isSetName } from "../../../shared/src/ticket/brief-links.ts";
import { BRIEF_BOUNDS } from "../../../shared/src/workstation-api/briefs-archive.ts";
import type { Warning } from "../../../shared/src/workstation-api/envelope.ts";
import { previewRepository } from "../../../shared/src/ticket/previewed.ts";
import { forgetHostAlerts, answer as answerTicket, closeAfterCancelling, briefEntriesRead, briefFile, briefSets, briefTickets, consolidateNotebook, forgePath, gesture, isHostAlias, listBriefs, members, openPilot, readAgents, readNotebookEntries, readSize, restartPilot, dropPilotRestart, sendPilot, setAgents, teamStatus, pilotMessages, projects, pushBriefs, readPrepare, readPrepareOutput, removePrepare, writeCi, REFUSED, syncNow, ticket, tickets, hasLaunchList, launchRepository, plainVerb, readLaunchList, readPreviewEnv, writeLaunchList, writePreviewEnv, type Forge } from "./forge.ts";
import { GestureRun, recordRelease } from "./gesture-times.ts";
import { performance } from "node:perf_hooks";
import { searchTickets } from "./ticket-search.ts";
import { searchNotebook, type NotebookData } from "./notebook-search.ts";
import { readWhole, WHOLE_NOTEBOOK_MS, type Whole } from "./notebook-whole.ts";
import { readDiff, readLocal } from "./briefs-local.ts";
import { readDeposited } from "./briefs-deposited.ts";
import { readBriefPage, readBriefPageFile } from "./briefs-page.ts";
import { requestTickets, setOptions, withdrawRequest } from "./briefs-request.ts";
import { pushOneBrief } from "./briefs-push.ts";
import { searchBriefs } from "./briefs-search.ts";
import { cleanLine } from "./brief-text.ts";
import { call, forgetReadsInFlight, hostMessage, protocolCode, reconnect, UNKNOWN } from "./rpc.ts";
import { liftHumanWait } from "../../src/services/host/human-wait.ts";
import { shownEffective, type EffectivePriority } from "../../../shared/src/ticket/effective-priority.ts";
import { consoleTicketText, qaSummaryOf } from "./ticket-text.ts";
import { readPrepareOverview } from "./prepare-state.ts";
import { chooseBriefsFolder, listBriefsFolders } from "./briefs-folder-picker.ts";
import { detachHost } from "./host-detach.ts";
import { readHostsState, recordRead } from "./hosts-state.ts";
import { readHostRun } from "./host-run-read.ts";
import { runHost } from "./host-run.ts";
import { repoRoot } from "../../src/services/install/paths.ts";
import { beginMarker, readMarker, setMarkerAddress } from "./terminal-marker.ts";
import { chooseClone, listFolder } from "./folder-picker.ts";
import { prepareSend } from "./prepare-send.ts";
import { loadHosts } from "../../src/services/host/state.ts";
import { capturesOf } from "./captures-view.ts";
import { CapturesCache } from "../../src/services/captures/cache.ts";
import { decodeCapture } from "../../src/services/captures/sync.ts";
import { issueOf, missionOf, offersSplitApproval, planChangeOf, observe, stageOf, withElsewhere, type Seen } from "./from-runtime.ts";
import { codeFetch, codeRead, repositoryOf as ticketRepository, teamInProject, type CodeDeps } from "./code-read.ts";
import { connectionOpen } from "../../src/services/host/connection.ts";
import { createContext } from "../../../shared/src/system/context.ts";
import { readManualMirrors, readSyncNotes } from "../../src/services/git/sync-notes.ts";

/** What a gesture that reads the ticket back replies: the mission (`data`), the ticket as `issues.show` gives it (`read`), and what the runtime said. */
type Written = { data: MissionDetail; read: IssueDetail; warnings?: Warning[] };
/** T-247.4: the reply of a write the screen asked quick: the host said yes, nothing read back (the screen shows the certain result and reads behind). */
type Said = { data: null; warnings?: Warning[] };
type Handlers = { [A in Action]: (payload: Payloads[A]) => Promise<Reply<A>> };
/** A whole list older than this is read again by a search. */
const WHOLE_LIST_MS = 20_000;
// The last whole list the page read (every status) per host, for the search to run on. At module level: the daemon calls command() once per request, so a
// cache inside it would never be there.
const wholeLists = new Map<string, { at: number; lines: IssueSummary[] }>();
// T-196: what the page « Briefs » last read, per host, for its search.
// T-213: the whole notebook the search last read, per host, for a short time (module level, forgotten by `forgetEngineState()`, for the same reasons as `wholeLists`).
const wholeNotebooks = new Map<string, Whole>();
const briefsRead = new Map<string, { local?: BriefsLocal; deposited?: DepositedBrief[] }>();
/** The list the page of a ticket takes its effective priority from (T-207.1): older than this, it is not used, and the own priority shows. */
const SHOWN_LIST_MS = 60_000;
// The last list `issues.list` read per host, with or without `all`: the open tickets give the same effective priority as the whole list. Only the display reads it,
// never a gesture. At module level for the same reason as `wholeLists`; forgotten by `forgetEngineState()`.
const shownLists = new Map<string, { at: number; tickets: Parameters<typeof shownEffective>[0] }>();
interface Kept { opened?: true; seen?: Seen }

const effectiveOf = (e: EffectivePriority | undefined) => (e === undefined || e.for === null ? {} : { effectivePriority: { priority: e.priority, for: e.for } });
/** The team as the screen reads it (`team.list`, and `crew` of a mission read: the same `status`, read once). */
// What the host says of an executor's preparation (T-169), checked field by field and cleaned: its tail is a text of the machine.
const FINGERPRINT = /^[0-9a-f]{64}$/;
export function prepareOf(raw: unknown): TeamMember["prepare"] | undefined {
  const p = raw as { state?: unknown; fingerprint?: unknown; at?: unknown; seconds?: unknown; tail?: unknown } | null | undefined;
  if (typeof p !== "object" || p === null) return undefined;
  if (p.state !== "prepared" && p.state !== "failed" && p.state !== "redo") return undefined;
  if (typeof p.at !== "string" || typeof p.seconds !== "number" || !Number.isFinite(p.seconds)) return undefined;
  const fingerprint = typeof p.fingerprint === "string" && FINGERPRINT.test(p.fingerprint) ? p.fingerprint : null;
  return { state: p.state, fingerprint, at: printable(p.at).slice(0, 40), seconds: p.seconds, ...(p.state === "failed" && typeof p.tail === "string" ? { tail: printableText(p.tail).slice(0, 16_384) } : {}) };
}
// What the host says of a CI check run in an executor (T-189): a repository and a branch, short printable texts, nothing else.
export function ciOf(raw: unknown): TeamMember["ci"] | undefined {
  const c = raw as { repository?: unknown; branch?: unknown } | null | undefined;
  if (typeof c !== "object" || c === null || typeof c.repository !== "string" || typeof c.branch !== "string") return undefined;
  return { repository: printable(c.repository).slice(0, 80), branch: printable(c.branch).slice(0, 120) };
}
// What the host says of an executor set aside, being rebuilt, paused or stopped (T-183, T-184, T-30, T-132): closed words and short dates, checked field by field;
// a word this console does not know is left out, never passed on or guessed (a newer host's word reads as no state).
const date = (v: unknown): string | null => (typeof v === "string" ? printable(v).slice(0, 40) : null);
export function asideOf(raw: unknown): TeamMember["aside"] | undefined {
  const a = raw as { state?: unknown; reason?: unknown; since?: unknown } | null | undefined;
  if (typeof a !== "object" || a === null) return undefined;
  if (a.state !== "redo" && a.state !== "redone" && a.state !== "human") return undefined;
  if (a.reason !== "lost-twice" && a.reason !== "lost-after-redo") return undefined;
  const since = date(a.since);
  return since === null ? undefined : { state: a.state, reason: a.reason, since };
}
const STEPS = ["removed", "created", "packages", "script", "clones", "token"] as const;
export function rebuildOf(raw: unknown): TeamMember["rebuild"] | undefined {
  const r = raw as { state?: unknown; step?: unknown; behind?: unknown; since?: unknown } | null | undefined;
  if (typeof r !== "object" || r === null) return undefined;
  const since = date(r.since);
  if (r.state === "rebuilding") return { state: "rebuilding", step: STEPS.find((s) => s === r.step) ?? null, since };
  if (r.state === "queued") return { state: "queued", behind: typeof r.behind === "string" ? printable(r.behind).slice(0, 80) : null, since };
  return undefined;
}
export function pauseOf(raw: unknown): TeamMember["pause"] | undefined {
  const p = raw as { state?: unknown; by?: unknown; since?: unknown } | null | undefined;
  if (typeof p !== "object" || p === null || (p.state !== "pausing" && p.state !== "paused") || (p.by !== "human" && p.by !== "preview")) return undefined;
  const since = date(p.since);
  return since === null ? undefined : { state: p.state, by: p.by, since };
}
export function stoppingOf(raw: unknown): TeamMember["stopping"] | undefined {
  const since = date((raw as { since?: unknown } | null | undefined)?.since);
  return since === null ? undefined : { since };
}
const crewOf = (team: Awaited<ReturnType<typeof members>>) => team.map(({ name, kind, present, session, mission, orchestrator, vm, restart, prepare, ci, aside, rebuild, pause, stopping }) => ({ name, kind, present, session,
  ...(prepareOf(prepare) ? { prepare: prepareOf(prepare) } : {}),
  ...(ciOf(ci) ? { ci: ciOf(ci) } : {}),
  ...(asideOf(aside) ? { aside: asideOf(aside) } : {}),
  ...(rebuildOf(rebuild) ? { rebuild: rebuildOf(rebuild) } : {}),
  ...(pauseOf(pause) ? { pause: pauseOf(pause) } : {}),
  ...(stoppingOf(stopping) ? { stopping: stoppingOf(stopping) } : {}),
  mission: mission ? { kind: mission.kind, ticket: mission.ticket, subtask: mission.subtask } : null,
  ...(orchestrator ? { orchestrator } : {}), ...(vm ? { vm } : {}), ...(restart ? { restart } : {}) }));

const TERMINAL = "Ce geste se fait dans le terminal de Pilot : le runtime n’a pas encore de commande pour lui.";
const AGENTS = "Cette action n’est pas autorisée pour cet agent.";
const NEWER = "Une version plus récente existe : rien n’est envoyé. Relisez-la.";

// Older settings may name aliases such as ai-dev. They only label a project or guard implicit selection.
const settingsAlias = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);

// Voir : le dépôt du ticket a-t-il une liste de lancement ? L'aperçu la lance sur l'hôte, sans rien de ce Mac. Lue une
// fois par minute, par hôte et par dépôt ; une erreur de lecture (un hôte d'avant, sans liste par dépôt) vaut non.
const repositoryOf = (value: unknown): string => {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value)) throw new CommandError("Dépôt invalide.");
  return value;
};
const launchSeen = new Map<string, { at: number; has: boolean }>();
async function launchListed(forge: Forge, repository: string | null): Promise<boolean> {
  if (repository === null) return false;
  const key = `${forge.host} ${repository}`;
  const seen = launchSeen.get(key);
  if (seen !== undefined && Date.now() - seen.at < 60_000) return seen.has;
  const has = await hasLaunchList(forge, repository).catch(() => false);
  launchSeen.set(key, { at: Date.now(), has });
  return has;
}

// Une capacité de `hello`, lue une fois par minute et par hôte (et par dossier de réglages) : une erreur de lecture vaut non (l'écran reste comme avant).
const announced = new Map<string, { at: number; capabilities: readonly string[] }>();
async function hostAnnounces(forge: Forge, home: string, capability: string): Promise<boolean> {
  const key = `${home}\0${forge.host}`;
  const seen = announced.get(key);
  if (seen !== undefined && Date.now() - seen.at < 60_000) return seen.capabilities.includes(capability);
  const capabilities = await call(forge.host, "hello", {}).then((reply) => reply.data.capabilities ?? [], () => [] as readonly string[]);
  announced.set(key, { at: Date.now(), capabilities });
  return capabilities.includes(capability);
}

/** `status.host-alerts` as the list reads it: a `hello` that fails is « unread » (not kept, unlike `hostAnnounces`), so that the list says its alerts could not be read (T-225.5). */
async function hostAlertsAnnounced(forge: Forge, home: string): Promise<boolean | "unread"> {
  const seen = announced.get(`${home}\0${forge.host}`);
  if (seen !== undefined && Date.now() - seen.at < 60_000) return seen.capabilities.includes("status.host-alerts");
  let capabilities: readonly string[];
  try { capabilities = (await call(forge.host, "hello", {})).data.capabilities ?? []; } catch { return "unread"; }
  announced.set(`${home}\0${forge.host}`, { at: Date.now(), capabilities });
  return capabilities.includes("status.host-alerts");
}

// T-238.1: the connection is asked of ssh's own check (no signature, nothing opened); the team of a repository is what the host's project says (`project.read`, the answer of `forge team for-repo`), read only over an open connection.
const hostConnected = async (host: string): Promise<boolean> => {
  const known = loadHosts().find((h) => h.name === host);
  return known !== undefined && (await connectionOpen(createContext(), known).catch(() => false));
};
const codeDeps: CodeDeps = {
  clonePath: (host, repository) => loadHosts().find((h) => h.name === host)?.clones?.[repository],
  connected: hostConnected,
  teamOf: async (host, ownerRepo) => {
    // Asked again just before the read: a connection that closed in between must not be reopened by it (no signature without the human's gesture).
    if (!(await hostConnected(host))) return { none: "unsaid" };
    try { return teamInProject((await call(host, "project.read", {})).data.project, ownerRepo); } catch { return { none: "unsaid" }; }
  },
};

function saveSnapshot(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + "." + process.pid + ".tmp";
  writeFileSync(tmp, JSON.stringify(value) + "\n");
  renameSync(tmp, path);
}

/** The most of an older version the engine hands the screen; past it, a last line of text says what is not there (the contract has no field for it). */
const MAX_VERSION = 262_144;
function boundedVersion(text: string): string {
  if (text.length <= MAX_VERSION) return text;
  return `${text.slice(0, MAX_VERSION)}\n\nTexte coupé : ${text.length - MAX_VERSION} caractères de cette version ne sont pas montrés. Le texte entier se lit par « forge ticket <id> --spec » (ou « --split » pour le plan), ou dans l’ancienne console.`;
}

/** The tests' door: what this process remembers between two gestures (the three caches above) is forgotten, as a new process would have it. */
export function forgetEngineState(): void {
  wholeLists.clear();
  wholeNotebooks.clear();
  shownLists.clear();
  launchSeen.clear();
  announced.clear();
  forgetHostAlerts();
  forgetReadsInFlight();
}

export async function command<A extends Action>(action: A, json = "{}"): Promise<Reply<A>> {
  try {
    // What this machine keeps: the settings (which host, which forge) and what it has seen.
    const home = process.env.FORGE_CONSOLE_HOME ?? process.env.MISSION_CONTROL_HOME ?? join(homedir(), ".config", "agent-forge", "console");
    let settings: { runtimeHost?: string; forge?: string; autoPreview?: boolean; hosts?: { host: string; name?: string }[] } = {};
    const names = new Map<string, string>();
    try {
      settings = JSON.parse(readFileSync(join(home, "settings.json"), "utf8"));
      if (settings.runtimeHost !== undefined && !settingsAlias(settings.runtimeHost)) throw new Error();
      if (settings.autoPreview !== undefined && typeof settings.autoPreview !== "boolean") throw new Error();
      for (const entry of settings.hosts ?? []) {
        if (!settingsAlias(entry.host)) throw new Error();
        const name = entry.name?.trim();
        if (name) names.set(entry.host, name);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new CommandError("Impossible de lire les réglages du projet.");
    }
    const configuredBin = settings.forge || join(import.meta.dirname, "..", "..", "..", "cli", "forge");
    const autoPreview = settings.autoPreview === true;
    const inventoryFile = join(home, "hosts.json");
    const discover = async (withPreview = false) => {
      const installed = await projects(names);
      // T-210.2: a host that answered is a reading to keep (the time, the version and its commit): the Hosts page shows it, marked as read, when the host no longer answers.
      for (const project of installed) if (project.forge?.hostCommit !== undefined) recordRead(home, project.host, new Date(), { version: project.forge.host, commit: project.forge.hostCommit ?? null });
      // Lancer main (spec 2026-12-14 §3): the command goes with every project whose first repository has a launch
      // list, whether or not autoPreview is on — the button is a manual gesture. autoPreview only decides whether
      // the screen starts it by itself when the console opens.
      if (withPreview) await Promise.all(installed.map(async (project) => {
        if (autoPreview) project.autoPreview = true;
        try {
          const forge = { host: project.host, bin: configuredBin };
          const first = (await readSize(forge)).repositories[0]?.name;
          if (first !== undefined && await launchListed(forge, first)) project.mainPreview = [configuredBin, "preview", "--main", "--yes", "--host", project.host];
        } catch { /* no launch list, or the host does not answer: no main preview */ }
      }));
      try { saveSnapshot(inventoryFile, installed.map(project => project.host)); } catch { /* The live inventory is still usable. */ }
      return installed;
    };
    const terminal = (): never => { throw new CommandError(TERMINAL); };
    const agents = (): never => { throw new CommandError(AGENTS); };
    const local = {
      // T-210.2: this machine's side of every host and of itself (no host is read: `projects.list` is the reading, and it keeps what it read).
      "hosts.state": async ({ unreachable }: Payloads["hosts.state"]) => {
        if (unreachable !== undefined && !(Array.isArray(unreachable) && unreachable.length <= 50 && unreachable.every(isHostAlias))) throw new CommandError("Demande invalide.");
        return { data: await readHostsState(home, unreachable ?? [], undefined, configuredBin) };
      },
      // T-211.1: the Hosts page's gestures on this machine: detach an attached host (the page asked), and the picker of a host's briefs folder (list, then choose; the engine checks the path again).
      // T-246.1: the marker of a terminal gesture (the screen cannot read a file): a new launch, the terminal's address, and what the marker says.
      "marker.begin": async ({ slot }: Payloads["marker.begin"]) => ({ data: beginMarker(home, slot) }),
      "marker.address": async ({ slot, address }: Payloads["marker.address"]) => ({ data: setMarkerAddress(home, slot, address) }),
      "marker.read": async ({ slot }: Payloads["marker.read"]) => ({ data: readMarker(home, slot) }),
      "hosts.detach": async ({ host }: Payloads["hosts.detach"]) => ({ data: await detachHost(home, host, configuredBin) }),
      // T-241.3: the last run of a host's command, and what stops a new one (reads; the connection is only looked at, never opened); and `forge update` started detached, after the screen's yes.
      "hosts.run-state": async ({ host }: Payloads["hosts.run-state"]) => ({ data: await readHostRun(host, repoRoot(), forgePath(configuredBin)) }),
      "hosts.run": async ({ host, answers }: Payloads["hosts.run"]) => ({ data: await runHost(host, answers, repoRoot(), forgePath(configuredBin)) }),
      "briefs-folder.list": async ({ host, path }: Payloads["briefs-folder.list"]) => ({ data: listBriefsFolders(host, path) }),
      "briefs-folder.choose": async ({ host, path }: Payloads["briefs-folder.choose"]) => ({ data: chooseBriefsFolder(host, path) }),
      "projects.list": async (): Promise<Reply<"projects.list">> => {
        try { return { data: await discover(true) }; } catch (error) {
          let aliases: unknown;
          try { aliases = JSON.parse(readFileSync(inventoryFile, "utf8")); } catch { throw error; }
          if (!Array.isArray(aliases) || aliases.length === 0 || !aliases.every(isHostAlias)) throw error;
          return { data: aliases.map(host => ({ host, name: names.get(host) ?? host, reachable: true })), stale: true };
        }
      },
      "pilot.tell": terminal, "spec.write": terminal, "plan.team": terminal,
      "pilot.questions": agents, "pilot.propose": agents, "pilot.spec": agents, "pilot.ticket": agents, "pilot.plan": agents,
      "lead.build": agents, "dev.done": agents, "review.verdict": agents, "request.ask": agents,
    };
    const payload: Payloads[A] = JSON.parse(json);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new CommandError("Demande illisible.");
    const selectHost = async (): Promise<string> => {
      const wanted = payload.host;
      if (wanted !== undefined) {
        if (!isHostAlias(wanted)) throw new CommandError("Hôte inconnu.");
        return wanted;
      }
      const installed = await discover();
      if (!installed.length) throw new CommandError("Aucun hôte installé.");
      if (installed.length !== 1) throw new CommandError("Choisissez le projet de ce ticket.");
      if (settings.runtimeHost && settings.runtimeHost !== installed[0]!.host) throw new CommandError("L’hôte configuré est introuvable.");
      return installed[0]!.host;
    };
    const id = (key: unknown): string => {
      if (typeof key !== "string" || !/^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/.test(key)) throw new CommandError("Ticket inconnu.");
      return key;
    };
    const briefSet = (set: unknown): string => {
      if (typeof set !== "string" || !isSetName(set)) throw new CommandError("Indiquez un nom de jeu de briefs comme « notes-v2 ».", "invalid_brief_set_name");
      return set;
    };
    // La réponse de l'hôte telle quelle (plus l'hôte pour les briefs), avec ses avertissements.
    const verb = <D extends object>(called: { data: D; warnings: Warning[] }, more: object = {}) =>
      ({ data: { ...called.data, ...more }, ...(called.warnings.length > 0 ? { warnings: called.warnings } : {}) }) as { data: any; warnings?: Warning[] };
    const TICKET = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;
    // A key names a file here: one that is not a ticket id, from the screen or from the host, reads and writes nothing.
    const kept = (key: string): Kept => {
      if (!TICKET.test(key)) return {};
      try { return JSON.parse(readFileSync(join(dir, key + ".json"), "utf8")); } catch { return {}; }
    };
    const keep = (key: string, value: Kept) => {
      if (!TICKET.test(key)) return;
      saveSnapshot(join(dir, key + ".json"), value);
    };
    // T-181.2: the cache of the QA's captures, one folder per host (two hosts have a T-1 each), in the console's own folder.
    // `image()` of the screen resolves under the Herdr App's folder, which the engine inherits (HERDR_APP_HOME): the cache lives there.
    const appRoot = process.env.HERDR_APP_HOME ?? null;
    const capturesCache = () => new CapturesCache(join(appRoot ?? home, "captures", forge.host));
    // The mission of a ticket already read: `read` and `team` come from one `ticket.read` and one `status`, which start together.
    const missionOf_ = async (key: string, read: Awaited<ReturnType<typeof ticket>>, team: Awaited<ReturnType<typeof members>> | undefined): Promise<MissionDetail> => {
      const notes = readSyncNotes(host)[key];
      const whole = withElsewhere({ ...read, status: read.ticket.status }, notes);
      const was = kept(key);
      const stage = stageOf(whole.ticket.status, was.opened);
      if (!stage) throw new CommandError("Mission introuvable.");
      const seen = observe(was.seen ?? {}, whole.subtasks, new Date().toISOString());
      if (JSON.stringify(seen) !== JSON.stringify(was.seen ?? {})) keep(key, { ...was, seen });
      const mission = missionOf(whole, stage, seen, team ?? [], forge.host);
      if (mission.preparing !== undefined && await hostAnnounces(forge, home, "ticket.launch")) mission.launchable = true;
      // T-164.2: a launched ticket whose plan changes shows the fate of each sub-task before its approval; a host without the capability (or a read that fails) shows the page as before.
      if (offersSplitApproval(whole)) {
        const fates = planChangeOf(whole, await hostAnnounces(forge, home, "ticket.plan-fates"));
        if (fates !== undefined) mission.planChange = fates;
      }
      if (team === undefined) mission.team = "unavailable";
      else mission.crew = crewOf(team);
      // T-181.2: the captures of the last QA folder, from the cache of this machine (a host that does not announce them is said, never guessed).
      const captures = await capturesOf({
        ticket: key, status: whole.ticket.status, qaPasses: (whole.qa ?? []).length, reading: (read as { captures?: unknown }).captures,
        announced: () => hostAnnounces(forge, home, "ticket.captures"), cache: capturesCache(), appRoot, briefs: whole.briefs?.map((b) => b.path),
        fetchImage: async (capture) => {
          const got = decodeCapture((await call(forge.host, "capture.read", { id: key, capture })).data, capture);
          if (got === null) throw new Error("the host's image is not the one asked for");
          return got;
        },
      }).catch(() => undefined);
      if (captures !== undefined) mission.captures = captures;
      if (whole.ticket.status === "pr-review" && notes?.length) {
        mission.pullRequests = notes.map(({ subtask, state, url, mergedInto, base, openInto }) =>
          ({ subtask, state, url, mergedInto, base, ...(openInto ? { openInto } : {}) }));
      }
      if (mission.delivery) {
        // Voir runs the list of the ticket's repository: its name goes with the commands, so the screen says which list is missing.
        const ticketRepositories = (read.ticket as { repositories?: unknown }).repositories;
        const repository = previewRepository(Array.isArray(ticketRepositories) ? ticketRepositories as { name: string }[] : [], read.subtasks as { kind: string; repository: string; status: string }[]);
        mission.deliveryCommands = {
          fetch: [bin, "fetch", key, "--host", host],
          ship: [bin, "ship", key, "--host", host],
          ...(mission.heldOffers?.accept === true ? { accept: [bin, "ticket", key, "accept", "--host", host] } : {}),
          ...(mission.heldOffers?.relaunch === true ? { relaunch: [bin, "ticket", key, "relaunch", "--host", host] } : {}),
          ...(repository !== null ? { previewRepository: repository } : {}),
          ...(await launchListed(forge, repository) ? { preview: [bin, "preview", key, "--yes", "--host", host] } : {}),
        };
      }
      return mission;
    };
    const show = async (key: string, fresh = false): Promise<MissionDetail> => {
      // The ticket and the team do not wait for each other; a team that fails is said by the mission, not thrown.
      const [read, team] = await Promise.all([ticket(forge, id(key), fresh), members(forge, fresh).catch(() => undefined)]);
      return missionOf_(key, read, team);
    };
    /** The ticket as `issues.show` gives it, from one read (the one function for a read and for what a write reads back: the same cleaning). */
    const issueShown = (key: string, whole: Awaited<ReturnType<typeof ticket>>, mission: MissionDetail | undefined) => {
      const { ticket: t, problems } = withElsewhere({ ...whole, status: whole.ticket.status }, readSyncNotes(host)[key]);
      // What it waits for is at the root of forge's answer; the answers awaited are its developers' open requests.
      const line = { ...t, problems, held: whole.held, dependsOn: whole.dependsOn, retained: whole.retained, startsFrom: whole.startsFrom, awaits: whole.awaits, waitingSince: whole.waitingSince, stage: whole.stage, state: whole.state, stateReason: whole.stateReason, stateSince: whole.stateSince, briefs: whole.briefs?.map((b) => b.path), screenUnseen: whole.screenUnseen, sensitivity: whole.tour?.sensitivity ?? undefined, waiting: whole.requests.filter((request) => request.answer === null && request.subtask !== null).length }; // a developer's, as the list counts them
      // Who waits for it is in the list, not in the ticket: the list the engine already holds (never a read of its own, the page does not wait for it);
      // without one, or an old one, the own priority shows and the next read of the page completes it.
      const held = shownLists.get(host);
      const waited = held !== undefined && nowMs() - held.at <= SHOWN_LIST_MS ? shownEffective(held.tickets).get(key) : undefined;
      return { ...issueOf(line, kept(key).opened), host, ...effectiveOf(waited), description: consoleTicketText(t.description, whole.dossier), ...qaSummaryOf(whole.dossier), url: "", ...(mission ? { mission } : {}) };
    };
    /**
     * T-247.2: the one read after a write: the ticket and the team, once. The reply carries the mission (`data`, as before) and the ticket as `issues.show` gives
     * it (`read`), so the screen takes what the engine read and does not read again.
     */
    const readBack = async (key: string) => {
      const [whole, team] = await Promise.all([ticket(forge, id(key), true), members(forge, true).catch(() => undefined)]);
      const mission = await missionOf_(key, whole, team);
      return { data: mission, read: issueShown(key, whole, mission) };
    };
    // T-247.1: the steps of a write, timed for the measure tool (engine/gesture-times.ts: names and numbers only).
    const timing = (gestureName: string) => new GestureRun(home, gestureName, () => performance.now());
    // Un geste de l'humain sur un ticket ouvert, puis le ticket tel que l'hôte l'a. `done` dit, d'après la lecture, que le geste a eu lieu.
    const ticketGesture = async (issueKey: unknown, verb: "ticket.pause" | "ticket.resume" | "ticket.comment", more: { text?: string; gesture?: string },
      done: (raw: Awaited<ReturnType<typeof ticket>>) => boolean, quick = false): Promise<Written | Said> => {
      const ticketKey = id(issueKey);
      const run = timing(verb.replace("ticket.", "tickets."));
      try { return await ticketGestureRun(run, ticketKey, verb, more, done, quick); } finally { run.finish(); }
    };
    const ticketGestureRun = async (run: GestureRun, ticketKey: string, verb: "ticket.pause" | "ticket.resume" | "ticket.comment", more: { text?: string; gesture?: string },
      done: (raw: Awaited<ReturnType<typeof ticket>>) => boolean, quick = false): Promise<Written | Said> => {
      let warnings: Warning[] = [];
      let sure = true;
      try {
        warnings = (verb === "ticket.comment" ? await gesture(forge, verb, { id: ticketKey, text: more.text!, gesture: more.gesture! }, run) : await gesture(forge, verb, { id: ticketKey }, run)).warnings;
      } catch (error) {
        const code = protocolCode(error), said = hostMessage(error);
        if ((code === "refused" || code === "usage") && said) throw new CommandError(said);
        if (!(error instanceof CommandError) || error.code !== "outcome_unknown") throw error;
        const raw = await ticket(forge, ticketKey, true).catch(() => undefined);
        if (raw === undefined || !done(raw)) throw new CommandError(UNKNOWN, "outcome_unknown");
        sure = false;
      }
      // The host said yes: a quick gesture replies now, the screen shows the certain result and reads behind (T-247.4).
      if (quick && sure) return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      const after = await run.time("after", () => readBack(ticketKey)).catch(() => undefined);
      if (after === undefined) throw new CommandError("Le geste est enregistré, mais le ticket ne se relit pas : la console le relit.", "outcome_unknown");
      return { ...after, ...(warnings.length > 0 ? { warnings } : {}) };
    };
    // Only what the protocol says decides: a refusal throws at once (a question no longer at the screen's revision:
    // `stale`); an unknown outcome reads the ticket back once.
    const answer = async (key: string, n: string, mode: "request" | "reply" | "validate", supplied?: string, revision?: number, quick = false) => {
      const run = timing(mode === "request" ? "requests.answer" : mode === "validate" ? "questions.validate" : "questions.reply");
      try { return await answerRun(run, key, n, mode, supplied, revision, quick); } finally { run.finish(); }
    };
    const answerRun = async (run: GestureRun, key: string, n: string, mode: "request" | "reply" | "validate", supplied?: string, revision?: number, quick = false): Promise<Written | Said> => {
      if (typeof n !== "string" || !/^[1-9][0-9]{0,8}$/.test(n)) throw new CommandError("Demande introuvable.");
      // A Pilot's question goes with the revision the screen saw; the host alone says whether it is still current.
      if (mode !== "request" && !(Number.isSafeInteger(revision) && revision! >= 0)) throw new CommandError("Demande introuvable.");
      // T-247.2: no read before. The screen read the ticket (or holds a fresh reading) and sent the revision it saw; the host alone refuses what is no longer
      // current. Only accepting a proposal reads first: the text is the proposal the ticket holds.
      let text = supplied;
      if (mode === "validate") {
        const target = (await run.time("before", () => show(key, true))).questions.find((q) => q.id === n);
        if (!target) throw new CommandError("Demande introuvable.");
        if (target.answer !== undefined) throw new CommandError(REFUSED);
        text = target.proposals.at(-1);
      }
      if (typeof text !== "string" || !text.trim()) throw new CommandError("Réponse vide.");
      const how = mode === "request" ? { text }
        : mode === "validate" ? { accept: true as const, revision: revision! }
        : { text, revision: revision! };
      const { receipt, warnings } = await answerTicket(forge, key, n, how, run);
      const extra = warnings.length > 0 ? { warnings } : {};
      // T-247.4: the host accepted the answer: a quick gesture replies now, the screen shows it and reads behind.
      if (quick && receipt === "accepted") return { data: null, ...extra };
      const after = await run.time("after", () => readBack(key)).catch(() => undefined);
      const mission = after?.data;
      const target = mission === undefined ? undefined : mode === "request" ? mission.development?.requests.find((r) => r.id === n) : mission.questions.find((q) => q.id === n);
      if (receipt === "accepted") {
        if (after) return { ...after, ...extra };
        throw new CommandError("Le geste est enregistré, mais le ticket ne se relit pas : la console le relit.", "outcome_unknown");
      }
      if (after && target) {
        if (target.answer === text.replace(/[\r\n]+$/, "")) return { ...after };
        if (target.answer !== undefined) throw new CommandError("Une autre réponse est enregistrée pour cette demande.");
      }
      throw new CommandError("Forge n’a pas confirmé l’action. Vérifiez le ticket avant de réessayer.", "outcome_unknown");
    };
    // Approve the spec or the split, or ask a change of it, at the version the screen showed. A refusal throws at once
    // (`stale`: a newer version); an unknown outcome reads the ticket back once: the version approved, or the change
    // recorded under its gesture, is a success. A change's gesture is its content: sent again, the host answers `already`.
    const prepared = async (key: string, file: PreparedFile, revision: unknown, supplied?: unknown) => {
      const run = timing(supplied !== undefined ? (file === "spec" ? "spec.change" : "plan.change") : file === "spec" ? "spec.validate" : "plan.launch");
      try { return await preparedRun(run, key, file, revision, supplied); } finally { run.finish(); }
    };
    const preparedRun = async (run: GestureRun, key: string, file: PreparedFile, revision: unknown, supplied?: unknown) => {
      if (!Number.isSafeInteger(revision) || (revision as number) < 1) throw new CommandError("Version introuvable.");
      const change = supplied !== undefined;
      if (change && (typeof supplied !== "string" || !supplied.trim())) throw new CommandError("Décrivez le changement.");
      const ticketKey = id(key);
      const tag = change ? createHash("sha256").update(JSON.stringify([ticketKey, file, revision, supplied])).digest("hex") : "";
      try {
        if (change) await gesture(forge, "ticket.request-change", { id: ticketKey, file, revision: revision as number, text: supplied as string, gesture: tag }, run);
        else await gesture(forge, "ticket.approve", { id: ticketKey, file, revision: revision as number }, run);
      } catch (error) {
        if (protocolCode(error) === "stale") throw new CommandError(NEWER, "stale");
        if (!(error instanceof CommandError) || error.code !== "outcome_unknown") throw error;
        const raw = await ticket(forge, ticketKey, true).catch(() => undefined);
        const done = change ? raw?.comments.some((c) => c.gesture === tag)
          : raw?.preparation?.[file].revisions.some((r) => r.revision === revision && r.approvedAt !== null);
        if (!done) throw new CommandError(UNKNOWN, "outcome_unknown");
      }
      // The reply is the mission alone (the screen reads a success of another form as an unknown outcome). Done but not
      // read back: the screen reads the ticket again, as after an outcome it does not know.
      const after = await run.time("after", () => readBack(ticketKey)).catch(() => undefined);
      if (after === undefined) throw new CommandError("Le geste est enregistré, mais le ticket ne se relit pas : la console le relit.", "outcome_unknown");
      return after;
    };
    const nowMs = (): number => Date.now();
    /** T-206.2: the GitHub name of a repository the project declares (the host's list, never the screen's word). */
    const repoOf = async (name: unknown): Promise<string> => {
      const one = (await readSize(forge)).repositories.find((r) => r.name === name);
      if (one === undefined) throw new CommandError("Ce dépôt n’est pas dans le projet.");
      return one.repo;
    };
    const handlers: Handlers = {
      ...local,
      "pilot.messages": async () => ({ data: await pilotMessages(forge) }),
      "pilot.send": async ({ text, conversation }) => {
        const warnings = await sendPilot(forge, text, conversation);
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      // A gesture of the human aimed at this host (T-130): the wait for the human is lifted, the command makes one request.
      "briefs.push": async ({ folder, name, brief }) => {
        liftHumanWait({ name: forge.host });
        // T-196: one brief of the host's briefs folder (hosts.json), with no path from the screen: `folder` and `name` are not given with it.
        if (brief !== undefined) {
          if (folder !== undefined || name !== undefined) throw new CommandError("Un brief se dépose sans dossier ni nom de jeu : ils sont ceux de l’hôte.");
          return { data: await pushOneBrief(forge, brief) };
        }
        if (typeof folder !== "string") throw new CommandError("Choisissez un dossier de briefs existant sur cette machine.");
        return { data: await pushBriefs(forge, folder, name) };
      },
      "briefs.local": async () => { const data = await readLocal(forge); briefsRead.set(host, { ...briefsRead.get(host), local: data }); return { data }; },
      "briefs.deposited": async () => { const data = await readDeposited(forge); briefsRead.set(host, { ...briefsRead.get(host), deposited: data.entries }); return { data }; },
      "briefs.diff": async ({ brief }) => ({ data: await readDiff(forge, brief) }),
      // T-197: the page of one deposited brief and one of its files; a name is checked as a name of the root of a set, and what the host gives is cleaned (briefs-page.ts).
      "briefs.page": async ({ set, entry }) => ({ data: await readBriefPage(forge, { set, entry }) }),
      "briefs.pageFile": async ({ set, entry, path }) => ({ data: await readBriefPageFile(forge, { set, entry, path }, appRoot, home) }),
      // T-196: the search runs on what the page last read of the folder and of the host; what it has not read is read first.
      "briefs.search": async ({ text }) => {
        if (typeof text !== "string") throw new CommandError("Recherche invalide.");
        let seen = briefsRead.get(host);
        if (seen?.local === undefined) await handlers["briefs.local"]({});
        if (seen?.deposited === undefined) await handlers["briefs.deposited"]({});
        seen = briefsRead.get(host);
        return { data: searchBriefs(seen?.local ?? null, seen?.deposited ?? [], { text }) };
      },
      "briefs.list": async ({ set }) => ({ data: await listBriefs(forge, set) }),
      "briefs.sets": async () => ({ data: await briefSets(forge) }),
      "briefs.file": async ({ path }) => ({ data: await briefFile(forge, path) }),
      "briefs.tickets": async () => ({ data: await briefTickets(forge) }),
      "briefs.entries": async ({ set, files, tickets: cited, unread }) => ({ data: await briefEntriesRead(forge, set, files && cited ? { files, tickets: cited, unread: unread ?? 0 } : undefined) }),
      "notebook.read": async ({ offset, limit }) => ({ data: await readNotebookEntries(forge, { offset, limit }) }),
      // T-213: the search runs here, on the whole notebook read page by page (bounded, kept a minute); the host is asked nothing but `notebook.read`.
      "notebook.search": async ({ text, kind, importance }) => {
        if (typeof text !== "string") throw new CommandError("Recherche invalide.");
        let whole = wholeNotebooks.get(host);
        if (text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim() !== "" && (whole === undefined || nowMs() - whole.at > WHOLE_NOTEBOOK_MS)) {
          const read = await readWhole((page) => readNotebookEntries(forge, page));
          if (read.kept) { whole = { at: nowMs(), data: read.data }; wholeNotebooks.set(host, whole); } else whole = { at: 0, data: read.data };
        }
        const data: NotebookData = whole?.data ?? { host, entries: [], truncated: false, canPage: false };
        return { data: { ...searchNotebook(data, { text, kind: kind ?? null, importance: importance ?? null }), host } };
      },
      "notebook.consolidate": async () => ({ data: await consolidateNotebook(forge) }),
      // T-178: the search runs on the last list the page read (`all`), or on a read of its own when there is none yet or it is old; nothing is added to the host's protocol.
      "issues.search": async ({ text, filter, brief }) => {
        if (typeof text !== "string") throw new CommandError("Recherche invalide.");
        let whole = wholeLists.get(host);
        if (whole === undefined || nowMs() - whole.at > WHOLE_LIST_MS) { await handlers["issues.list"]({ all: true }); whole = wholeLists.get(host); }
        return { data: searchTickets(whole?.lines ?? [], { text, ...(filter === undefined ? {} : { filter }), ...(brief === undefined ? {} : { brief }) }) };
      },
      "issues.list": async ({ all }) => {
        // `all`: every status, the done and the cancelled too (a page that lists the whole project); the host's `statuses` parameter says it.
        const list = await tickets(forge, all === true ? [...TICKET_STATUSES] : undefined, () => hostAlertsAnnounced(forge, home));
        // The captures kept for a ticket that is not in the list (finished or cancelled) go with it: only a list without those says which they are.
        // A whole list says it by `done` and `cancelled`: the open ones are the others.
        try { capturesCache().prune(new Set(list.tickets.filter((t) => all !== true || (t.status !== "done" && t.status !== "cancelled")).map((t) => t.id))); } catch { /* the list does not depend on the cache */ }
        const notes = readSyncNotes(host);
        // The effective priority (T-79), by the hand-out's own calculation, ; the list keeps the host's order (the screen orders it by sprint and rank).
        const effective = shownEffective(list.tickets);
        const lines = list.tickets.map((line) => ({ ...issueOf(withElsewhere(line, notes[line.id]), kept(line.id).opened), host, ...effectiveOf(effective.get(line.id)) }));
        shownLists.set(host, { at: nowMs(), tickets: list.tickets });
        if (all === true) wholeLists.set(host, { at: nowMs(), lines });
        return { data: lines, problems: list.problems };
      },
      "issues.show": async ({ key, fresh }) => {
        // One `ticket.read` and one `status`, started together: the issue and, when the ticket has a mission, the mission too.
        const [whole, team] = await Promise.all([ticket(forge, id(key), fresh === true), members(forge, fresh === true).catch(() => undefined)]);
        const mission = await missionOf_(key, whole, team).catch(() => undefined);
        return { data: issueShown(key, whole, mission) };
      },
      "agents.read": async ({ models }) => ({ data: await readAgents(forge, models !== false) }),
      "agents.set": async ({ target, profile }) => ({ data: await setAgents(forge, target, profile ?? null) }),
      // The Pilot's session anew: it starts with its setting (forge pilot --fresh, no ticket).
      "agents.restartPilot": async ({ cut }) => {
        const { working, warnings } = await restartPilot(forge, cut === true);
        return { data: { working }, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      // A repository's launch list (the one asked; else the project's first, until the screen asks for one).
      "launch.read": async ({ repository }) => {
        const name = await launchRepository(forge, repository);
        return { data: { repository: name, launch: await readLaunchList(forge, name) } };
      },
      "launch.write": async ({ repository, launch }) => {
        // Only an explicit null removes the list: a payload without one never does.
        if (launch !== null && (typeof launch !== "object" || Array.isArray(launch))) throw new CommandError("Liste de lancement invalide.");
        const name = await launchRepository(forge, repository);
        return { data: { repository: name, launch: await writeLaunchList(forge, name, launch) } };
      },
      // A repository's preview variables: the screen always names the repository (nothing is guessed for values).
      "preview-env.read": async ({ repository }) => ({ data: await readPreviewEnv(forge, repositoryOf(repository)) }),
      "preview-env.write": async ({ repository, env }) => {
        // Only an explicit null removes the variables: a payload without them never does.
        if (env !== null && (typeof env !== "object" || Array.isArray(env))) throw new CommandError("Variables invalides.");
        return { data: await writePreviewEnv(forge, repositoryOf(repository), env) };
      },
      "sync.mirrors": async () => ({ data: { manual: readManualMirrors(host) } }),
      // Not a lift: its pass forwards the agent in a connection of its own, which would be a second request after the first.
      "sync.run": async () => ({ data: await syncNow(forge) }),
      "host.reconnect": async () => ({ data: { connection: await reconnect(forge.host) } }),
      "tickets.retry": async ({ issueKey }) => {
        const { warnings } = await gesture(forge, "ticket.retry", { id: id(issueKey) });
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      // Le geste de l'humain, confirmé sur l'écran.
      "tickets.cancel": async ({ issueKey }) => {
        const { warnings } = await gesture(forge, "ticket.cancel", { id: id(issueKey) });
        await closeAfterCancelling(forge, id(issueKey));
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      // Le geste de l'humain (T-56) : un ticket relu repasse par le replacement, puis la QA.
      "tickets.replace": async ({ issueKey }) => {
        const { warnings } = await gesture(forge, "ticket.replace", { id: id(issueKey) });
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      // T-171 : retirer le changement demandé d'un ticket parti, décider d'un brief changé (« continuer », la seule décision que cet écran porte :
      // les deux autres sont une version demandée ou l'annulation, par leurs gestes) ; l'hôte les offre dans `actions`, il les revérifie.
      "tickets.withdrawChange": async ({ issueKey }) => {
        const { warnings } = await gesture(forge, "ticket.withdraw-change", { id: id(issueKey) });
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      "tickets.decideBrief": async ({ issueKey, decision }) => {
        if (decision !== "continue") throw new CommandError("Décision invalide.");
        const { warnings } = await gesture(forge, "ticket.decide-brief", { id: id(issueKey), decision: "continue" });
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      // Une version plus ancienne de la spec ou du plan (T-171) : lecture seule ; le texte est celui d'un agent, nettoyé ici comme les autres.
      "tickets.revision": async ({ issueKey, file, revision }) => {
        if ((file !== "spec" && file !== "split") || !Number.isSafeInteger(revision) || revision < 1) throw new CommandError("Version introuvable.");
        const { data } = await call(forge.host, "ticket.revision", { id: id(issueKey), file, revision });
        const v = data as unknown as { text: string | null; note?: unknown; at?: unknown };
        const line = (x: unknown, max: number) => stripHidden(String(x ?? "").replace(/\s+/g, " ")).trim().slice(0, max);
        return { data: { issueKey: id(issueKey), file, revision, text: typeof v.text === "string" ? boundedVersion(printableText(v.text.replace(/\r\n?/g, "\n")).replace(INVISIBLE, "").trim()) : null, note: line(v.note, 8_192), at: line(v.at, 40) } };
      },
      // La pause, la reprise et le commentaire (T-151), les gestes de l'humain, offerts par l'hôte à tout ticket ouvert. Un refus garde la
      // phrase de l'hôte ; une issue inconnue relit le ticket une fois : la marque de pause, ou le commentaire de ce geste, y est ou non.
      // Jamais `ticket.note` ni `ticket.tell` ; la pause ne rend pas l'avertissement « Pilote pas prévenu », le Pilote n'est donc jamais relancé pour elle.
      "tickets.pause": ({ issueKey, quick }) => ticketGesture(issueKey, "ticket.pause", {}, (raw) => raw.parked != null, quick === true),
      "tickets.resume": ({ issueKey, quick }) => ticketGesture(issueKey, "ticket.resume", {}, (raw) => raw.parked == null, quick === true),
      "tickets.comment": ({ issueKey, text, gesture: said, quick }) => {
        if (typeof text !== "string" || text.trim() === "" || new TextEncoder().encode(text).length > 65_536) throw new CommandError("Commentaire vide ou trop long.");
        if (typeof said !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(said)) throw new CommandError("Geste invalide.");
        return ticketGesture(issueKey, "ticket.comment", { text, gesture: said }, (raw) => raw.comments.some((c) => c.gesture === said), quick === true);
      },
      // « Nouveau ticket » de la nouvelle console (T-178) : `ticket.new` sans dépôt ni base ni brief, les bornes du verbe (le titre de TICKET_TITLE_MAX, le besoin de 65 536
      // caractères, le geste), jamais de commande ni de fichier. Le titre et le besoin sont la donnée de l'humain : jamais écrits dans un journal ni dans un message d'erreur.
      // Un refus de l'hôte garde sa phrase ; une issue inconnue se dit telle quelle : le même geste renvoyé répond `already`, sans second ticket.
      "tickets.new": async ({ title, text, gesture: said }) => {
        if (typeof title !== "string" || title.trim() === "" || title.length > TICKET_TITLE_MAX) throw new CommandError("Titre vide ou trop long.");
        if (typeof text !== "string" || text.trim() === "" || text.length > 65_536) throw new CommandError("Besoin vide ou trop long.");
        if (typeof said !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(said)) throw new CommandError("Geste invalide.");
        try {
          const { data, warnings } = await gesture(forge, "ticket.new", { title: title.trim(), text, gesture: said });
          return { data: { issueKey: data.ticket, already: data.already }, ...(warnings.length > 0 ? { warnings } : {}) };
        } catch (error) {
          const code = protocolCode(error), told = hostMessage(error);
          if ((code === "refused" || code === "usage") && told) throw new CommandError(told);
          throw error;
        }
      },
      // Enchaîner, faire passer, fermer un ticket fusionné (T-160) : deux temps, la lecture sans `confirm`, puis le geste avec. Le moteur ne lance jamais
      // la commande forge pour eux, ne relance pas le Pilote (pas de `gesture`) et ne relit rien : la réponse de l'hôte (`ticket`, `confirmed`) est la donnée.
      "tickets.chain": async ({ issueKey, on, confirm }) => {
        if (typeof on !== "boolean") throw new CommandError("Option invalide.");
        return verb(await plainVerb(forge, "ticket.chain", { id: id(issueKey), on, ...(confirm === true ? { confirm: true as const } : {}) }));
      },
      "tickets.pass": async ({ issueKey, on, confirm }) => {
        if (typeof on !== "boolean") throw new CommandError("Option invalide.");
        return verb(await plainVerb(forge, "ticket.pass", { id: id(issueKey), on, ...(confirm === true ? { confirm: true as const } : {}) }));
      },
      "tickets.merged": async ({ issueKey, confirm }) => verb(await plainVerb(forge, "ticket.merged", { id: id(issueKey), ...(confirm === true ? { confirm: true as const } : {}) })),
      // Les briefs (T-160) : retirer, accuser réception, lire les versions. Un nom n'est jamais un chemin sans être vérifié (l'hôte le revérifie).
      // L'envoi d'un jeu (briefs.push) reste la commande forge : une requête du protocole tient 2 Mio, une archive jusqu'à environ 200 Mio.
      "briefs.remove": async ({ set, brief }) => {
        const name = briefSet(set);
        if (brief !== undefined && (typeof brief !== "string" || !isBriefPath(brief) || brief.includes("/"))) throw new CommandError("Nom de brief invalide.");
        const removed = verb(await plainVerb(forge, "briefs.remove", { set: name, ...(brief === undefined ? {} : { brief }) }), { host });
        // The tickets a link led there are the host's words: cleaned before they go on.
        return { ...removed, data: { ...removed.data, tickets: (removed.data.tickets ?? []).map((t: unknown) => cleanLine(t, 40)) } };
      },
      // T-214 (capability `briefs.requests`): « Créer les tickets » d'un brief sans ticket, son retrait et ses options. Rien ne part sans le geste de l'humain ; briefs-request.ts dit les règles.
      "briefs.requestTickets": async (p) => ({ data: await requestTickets(forge, p) }),
      "briefs.requestWithdraw": async (p) => ({ data: await withdrawRequest(forge, p) }),
      "briefs.optionsSet": async (p) => ({ data: await setOptions(forge, p) }),
      "briefs.sent": async ({ set, files }) => {
        const name = briefSet(set);
        if (!Array.isArray(files) || files.length > BRIEF_BOUNDS.files
          || !files.every((f) => f && typeof f.path === "string" && isBriefPath(f.path) && typeof f.hash === "string" && /^[0-9a-f]{64}$/.test(f.hash))) throw new CommandError("Fichiers invalides.");
        return verb(await plainVerb(forge, "briefs.sent", { set: name, files: files.map(({ path, hash }) => ({ path, hash })) }), { host });
      },
      "briefs.versions": async ({ set }) => {
        const answer = verb(await plainVerb(forge, "briefs.versions", { set: briefSet(set) }), { host });
        // What the host names is checked as a path of a set before it goes on: a name or a hash of another form is dropped.
        const entries: Record<string, { version: number; files: Record<string, string> }> = Object.create(null);
        for (const [name, e] of Object.entries((answer.data.entries ?? {}) as Record<string, { version: number; files: Record<string, string> }>)) {
          if (!isBriefPath(name) || name.includes("/") || !Number.isSafeInteger(e?.version)) continue;
          entries[name] = { version: e.version, files: Object.fromEntries(Object.entries(e.files ?? {}).filter(([p, h]) => isBriefPath(p) && typeof h === "string" && /^[0-9a-f]{64}$/.test(h))) };
        }
        return { ...answer, data: { ...answer.data, entries } };
      },
      // T-180.2: the code of the ticket, read in this machine's clone with git-read.ts (nothing of the repository is run). The host says the ticket; the clone is this machine's.
      "code.fetch": async ({ issueKey, repository }) => {
        const whole = await ticket(forge, id(issueKey));
        const repo = ticketRepository(whole, repository);
        if (repo === null) throw new CommandError("Choisissez le dépôt de ce ticket.");
        return { data: await codeFetch(host, whole, repo, codeDeps) };
      },
      "code.read": async ({ issueKey, repository, subtask, files }) => {
        const whole = await ticket(forge, id(issueKey));
        const repo = ticketRepository(whole, repository);
        if (repo === null) throw new CommandError("Choisissez le dépôt de ce ticket.");
        if (typeof subtask !== "string" || !whole.subtasks.some((s) => s.id === subtask)) throw new CommandError("Sous-tâche inconnue.");
        if (files !== undefined && !(Array.isArray(files) && files.length <= 400 && files.every((f) => typeof f === "string"))) throw new CommandError("Demande illisible.");
        return { data: await codeRead(host, whole, repo, subtask, files, codeDeps) };
      },
      // Le geste de l'humain, confirmé sur l'écran : la raison est écrite dans le ticket, l'exécuteur libéré.
      "tickets.cancelSubtask": async ({ issueKey, subtask, reason, confirm }) => {
        const { warnings } = await gesture(forge, "ticket.cancel-subtask", { id: id(issueKey), subtask, reason, ...(confirm === true ? { confirm: true } : {}) });
        await closeAfterCancelling(forge, id(issueKey));
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      // T-197: « Ouvrir la préparation » of a brief's page. The ticket is read again first and nothing is sent unless the host still offers `ticket.prepare` on it; the host's answer is given as it is.
      // An answer that does not come is read back before any other gesture: the preparation is there or it is not.
      "tickets.prepare": async ({ issueKey }) => {
        const ticketKey = id(issueKey);
        const whole = await ticket(forge, ticketKey);
        if (!(whole.actions ?? []).some((a) => a.verb === "ticket.prepare")) throw new CommandError("L’hôte n’offre plus l’ouverture de la préparation de ce ticket : relisez-le.", "stale");
        try {
          const { data, warnings } = await gesture(forge, "ticket.prepare", { id: ticketKey });
          return { data: { host, ticket: ticketKey, already: data.already, phase: data.phase, pilot: data.pilot }, ...(warnings.length > 0 ? { warnings } : {}) };
        } catch (error) {
          if (!(error instanceof CommandError) || error.code !== "outcome_unknown") throw error;
          const raw = await ticket(forge, ticketKey).catch(() => undefined);
          if (raw?.preparation === undefined || raw.preparation === null) throw new CommandError(UNKNOWN, "outcome_unknown");
          return { data: { host, ticket: ticketKey, already: true, phase: raw.preparation.phase, pilot: null, readBack: true as const } };
        }
      },
      // What a ticket waits for, added or removed by the human (T-12); forge refuses what the rule refuses, said as it says it.
      "tickets.depend": async ({ issueKey, on }) => {
        const { warnings } = await gesture(forge, "ticket.depends-add", { id: id(issueKey), on: id(on) });
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      "tickets.undepend": async ({ issueKey, on }) => {
        const { warnings } = await gesture(forge, "ticket.depends-remove", { id: id(issueKey), on: id(on) });
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      // T-247.1: the screen's own step of a write, the time the button stayed grey (a gesture name and a number, nothing else).
      "gesture.released": async ({ gesture: name, ms }) => { recordRelease(home, name, ms); return { data: null }; },
      // Le geste de l'humain : la priorité compte à la prochaine distribution ; un adaptateur qui ne la change pas la refuse, avec où la changer.
      "tickets.priority": async ({ issueKey, priority }) => {
        if (!Number.isInteger(priority) || priority < 0 || priority > 4) throw new CommandError("La priorité va de 0 (aucune) à 4.");
        const run = timing("tickets.priority");
        const { warnings } = await gesture(forge, "ticket.priority", { id: id(issueKey), priority }, run).finally(() => run.finish());
        return { data: null, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      "missions.list": async () => {
        const list = await tickets(forge, undefined, () => hostAlertsAnnounced(forge, home));
        const data = list.tickets.flatMap((line) => {
          const { key, title, missionStage, waits, waitingSince, working, subtasks, problems, phase } = issueOf(line, kept(line.id).opened);
          return missionStage ? [{ issueKey: key, title, stage: missionStage, host, phase,
            ...(waits ? { waits } : {}), ...(waitingSince ? { waitingSince } : {}), ...(working ? { working } : {}), ...(subtasks ? { subtasks } : {}), ...(problems?.length ? { problems } : {}) }] : [];
        });
        return { data, problems: list.problems };
      },
      "missions.show": async ({ issueKey }) => ({ data: await show(issueKey) }),
      "team.list": async () => {
        const { members: team, pilotStale, pilotRestart } = await teamStatus(forge);
        const crew = crewOf(team);
        // T-167: the restart owed and the last fresh start, as the host says them (a host of before says none); "do not restart" is offered only when announced.
        const restart = pilotRestart ? { ...(pilotRestart.pending ? { pending: { reason: pilotRestart.pending.reason, at: pilotRestart.pending.at, ...(pilotRestart.pending.since ? { since: pilotRestart.pending.since } : {}) } } : {}), ...(pilotRestart.last ? { last: pilotRestart.last } : {}), ...(await hostAnnounces(forge, home, "pilot.restart-note") ? { canDrop: true as const } : {}) } : undefined;
        return { data: pilotStale || restart ? crew.map((one) => one.kind === "control" ? { ...one, ...(pilotStale ? { pilotStale: true as const } : {}), ...(restart ? { pilotRestart: restart } : {}) } : one) : crew };
      },
      // T-167: "do not restart" (the human's verb): the note goes, the session keeps its instructions.
      "agents.dropRestart": async () => ({ data: await dropPilotRestart(forge) }),
      // The project's preparation script (T-169): what the host keeps, one executor's whole output, and the removal the screen asked for.
      "prepare.read": async () => ({ data: await readPrepare(forge) }),
      // T-205.2: the version the host keeps, played on n of N, the rebuilds, and whether the clone's `.runtime/prepare/` folder here is that version (a reading).
      "prepare.state": async () => ({ data: await readPrepareOverview(forge) }),
      "prepare.output": async ({ executor }) => {
        if (typeof executor !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(executor)) throw new CommandError("Nom d’exécuteur invalide.");
        return { data: await readPrepareOutput(forge, executor) };
      },
      "prepare.remove": async () => { liftHumanWait({ name: forge.host }); return { data: await removePrepare(forge) }; },
      // T-206.2: the clone on this machine (a folder picker whose every folder is checked by the engine, git-read.ts) and « Envoyer une version » (two steps: what would go, then the send).
      "folders.list": async ({ repository, path }) => ({ data: await listFolder(forge.host, repositoryOf(repository), await repoOf(repository), path) }),
      "clone.choose": async ({ repository, path }) => ({ data: await chooseClone(forge.host, repositoryOf(repository), await repoOf(repository), path) }),
      "prepare.send": async ({ repository, confirm, fingerprint }) => {
        const name = repositoryOf(repository);
        if (confirm === true) liftHumanWait({ name: forge.host });
        return { data: await prepareSend(forge, name, confirm, fingerprint) };
      },
      "host.size": async () => {
        const size = await readSize(forge);
        // T-210.2: the summary of the project is the other part of the last successful reading.
        recordRead(home, forge.host, new Date(), { project: { repositories: size.repositories.map((r) => r.name), executors: size.executors.count, mode: size.repositories.length === 0 ? null : size.repositories.some((r) => r.contributor === true) ? "contributor" : "supervised" } });
        return { data: { ...size, ...(await hostAnnounces(forge, home, "project.ci-write") ? { ciWrite: true as const } : {}) } };
      },
      // T-206.3: the CI of one repository; the repository is the host's own list (a name the host does not declare is refused by it), the bounds and `from` are checked by the host.
      "ci.write": async ({ repository, ci, from }) => {
        // The shape is checked here (the bounds are the host's): a command that is a string, a delay that is a number, both optional values `null` or such an object.
        const value = (v: unknown): v is { command: string; timeoutSeconds?: number } | null =>
          v === null || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).every((k) => k === "command" || k === "timeoutSeconds")
            && typeof (v as { command?: unknown }).command === "string" && ((v as { timeoutSeconds?: unknown }).timeoutSeconds === undefined || typeof (v as { timeoutSeconds?: unknown }).timeoutSeconds === "number"));
        if (!value(ci) || !value(from)) throw new CommandError("Demande invalide.");
        const name = repositoryOf(repository);
        liftHumanWait({ name: forge.host });
        return { data: await writeCi(forge, name, ci, from) };
      },
      "missions.create": async ({ issueKey, details = [], fresh = false }) => {
        // The runtime has no command that adds a detail to a ticket: saying it beats losing it silently.
        if (details.length) throw new CommandError("Le runtime ne sait pas encore ajouter une précision à un ticket : donnez-la à Pilot dans son terminal.");
        if (typeof fresh !== "boolean") throw new CommandError("Option de nouvelle conversation invalide.");
        const warnings = await openPilot(forge, id(issueKey), fresh);
        // Pilot has the ticket: what follows only reads it back, and never turns that into a failure.
        try { keep(issueKey, { ...kept(issueKey), opened: true }); } catch { /* the stage comes from the runtime at the next read */ }
        const { title, stage } = await show(issueKey, true).catch(() => ({ title: issueKey, stage: "prepare" as const }));
        return { data: { issueKey, title, stage, host }, ...(warnings.length > 0 ? { warnings } : {}) };
      },
      "questions.validate": ({ issueKey, questionId, revision, quick }) => answer(issueKey, questionId, "validate", undefined, revision, quick === true),
      "questions.reply": ({ issueKey, questionId, text, revision, quick }) => answer(issueKey, questionId, "reply", text, revision, quick === true),
      "requests.answer": ({ issueKey, requestId, text, quick }) => answer(issueKey, requestId, "request", text, undefined, quick === true),
      "develop.start": async ({ issueKey }) => ({ data: await show(issueKey, true) }),
      "spec.validate": ({ issueKey, revision }) => prepared(issueKey, "spec", revision),
      "spec.change": ({ issueKey, revision, text }) => prepared(issueKey, "spec", revision, text ?? ""),
      "plan.launch": ({ issueKey, revision }) => prepared(issueKey, "split", revision),
      // Lancer (T-133), le troisième geste : la pile est créée et le ticket part. Une issue inconnue se relit une fois :
      // la phase `launched` est un succès.
      "plan.start": async ({ issueKey }) => {
        const ticketKey = id(issueKey);
        try {
          await gesture(forge, "ticket.launch", { id: ticketKey });
        } catch (error) {
          if (!(error instanceof CommandError) || error.code !== "outcome_unknown") throw error;
          const raw = await ticket(forge, ticketKey, true).catch(() => undefined);
          if (raw?.preparation?.phase !== "launched") throw new CommandError(UNKNOWN, "outcome_unknown");
        }
        const after = await readBack(ticketKey).catch(() => undefined);
        if (after === undefined) throw new CommandError("Le geste est enregistré, mais le ticket ne se relit pas : la console le relit.", "outcome_unknown");
        return after;
      },
      // Cocher ou décocher une option (T-133), au canal de l'humain : le ticket relu dit où elle en est.
      "plan.option": async ({ issueKey, option, on }) => {
        if (!(OPTION_NAMES as readonly string[]).includes(option)) throw new CommandError("Option inconnue.");
        if (typeof on !== "boolean") throw new CommandError("Option invalide.");
        const ticketKey = id(issueKey);
        try {
          await gesture(forge, "ticket.option", { id: ticketKey, option, on });
        } catch (error) {
          if (!(error instanceof CommandError) || error.code !== "outcome_unknown") throw error;
          const raw = await ticket(forge, ticketKey, true).catch(() => undefined);
          if (raw === undefined || (raw.ticket.options ?? []).some((o) => o.option === option) !== on) throw new CommandError(UNKNOWN, "outcome_unknown");
        }
        const after = await readBack(ticketKey).catch(() => undefined);
        if (after === undefined) throw new CommandError("Le geste est enregistré, mais le ticket ne se relit pas : la console le relit.", "outcome_unknown");
        return after;
      },
      "plan.change": ({ issueKey, revision, text }) => prepared(issueKey, "split", revision, text ?? ""),
    };
    if (!Object.hasOwn(handlers, action)) throw new CommandError("Action inconnue.");
    if (Object.hasOwn(local, action)) return await handlers[action](payload);
    const bin = forgePath(configuredBin);
    const host = await selectHost();
    const forge = { bin, host };
    const dir = join(home, "runtime", host);
    return await handlers[action](payload);
  } catch (cause) {
    const { code, message } = cause instanceof CommandError ? cause : new CommandError("Le moteur a rencontré une erreur.");
    return { error: { code, message } };
  }
}
