// The runtime, read and driven through the protocol (runtime
// docs/superpowers/specs/2026-12-06-host-rpc-design.md): one `forge rpc` request per call,
// over the host's SSH alias (rpc.ts). A refusal says nothing was written; an unknown outcome
// may have taken effect, and the engine reads back before saying anything else.
// `briefs.push` alone still runs the console's `forge` (briefs push, §11 of the design).
import type { GestureRun } from "./gesture-times.ts";
import type { AgentEffort, AgentProfile, AgentsView, HostSize, LaunchList, PreviewEnv } from "./contract.ts";
import { accessSync, constants, lstatSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, resolve } from "node:path";
import { isBriefPath, isSetName } from "../../../shared/src/ticket/brief-links.ts";
import { projectSettings, repositorySettings } from "./project-settings.ts";
import { printable, printableText } from "../../../shared/src/safe-text/printable.ts";
import { INVISIBLE } from "../../../shared/src/safe-text/title.ts";
import { briefEntries, entryState, orphanTickets, ticketsOfEntry } from "../../../shared/src/ticket/brief-entries.ts";
import type { ProjectMemberStatus, ProjectStatus } from "../../../shared/src/workstation-api/results.ts";
import { createContext } from "../../../shared/src/system/context.ts";
import type { TicketLine, TicketWhole as ForgeTicket } from "../../src/services/host/reading.ts";
import { loadHosts, validHostName } from "../../src/services/host/state.ts";
import { ownStamp, stampText } from "../../src/services/host/capability.ts";
import { closeAfterCancel } from "../../src/services/git/pr-close.ts";
import type { Warning } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, VerbName } from "../../../shared/src/workstation-api/verbs.ts";
import { parseLaunch } from "../../../shared/src/workstation-api/launch.ts";
import { parsePreviewEnv } from "../../../shared/src/workstation-api/preview-env.ts";
import { pilotConversation } from "../../../shared/src/workstation-api/pilot-reading.ts";
import { isConversationId } from "../../../shared/src/workstation-api/pilot-conversation.ts";
import { SUBTASK_STATUSES, TICKET_STATUSES, type Subtask as RuntimeSubtask } from "../../../shared/src/ticket/model.ts";
import { CommandError, type BriefEntryView, type BriefFolder, type BriefTicket, type Project, type Results } from "./contract.ts";
import { issueOf, notebookOf } from "./from-runtime.ts";
import { cleanLine, cleanText } from "./brief-text.ts";
import { call, hostMessage, outdated, protocolCode, REFUSED, SEND_REFUSED, UNREACHABLE, type Called } from "./rpc.ts";

export { REFUSED };
export type { TicketLine };
export type Subtask = ForgeTicket["subtasks"][number] & Pick<RuntimeSubtask, "kind" | "status">;
type TicketRequest = Omit<ForgeTicket["requests"][number], "subtask"> & { subtask: string | null };
export type TicketWhole = Omit<ForgeTicket, "subtasks" | "requests"> & { subtasks: Subtask[]; requests: TicketRequest[]; /** T-232 (capability `ticket.screens`): the host's mark « screen not looked at »; absent from an older host. */ screenUnseen?: unknown };
export type Member = ProjectMemberStatus;

/** `bin`: the console's forge, for briefs.push only; `host`: the SSH alias of the host. */
export interface Forge { bin: string; host: string }

const BRIEF_PUSH_TIMEOUT_MS = 180_000;
export const STALE = "La question a changé depuis que l’écran l’a lue : rien n’est envoyé. Relisez-la.";

/** Pin the engine and the visible terminal to the same executable across working directories and PATHs. */
export function forgePath(bin: string): string {
  if (bin.includes("/")) return resolve(bin);
  for (const dir of (process.env.PATH ?? "/usr/bin:/bin").split(delimiter)) {
    const candidate = resolve(dir, bin);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch { /* Continue the executable search. */ }
  }
  throw new CommandError("L’exécutable forge est introuvable.");
}

/** The same alias names the forge host and its local cache directory. */
export function isHostAlias(value: unknown): value is string {
  return typeof value === "string" && validHostName(value);
}

/** The hosts of this checkout (hosts.json), each read by `status`, all at once (§4 of the design). */
export async function projects(names: Map<string, string>): Promise<Project[]> {
  const hosts = loadHosts().map((h) => h.name);
  const own = await ownStamp(createContext());
  const mine = stampText(own);
  return Promise.all(hosts.map(async (host) => {
    // The commit and date of both sides, as `hello` says them: an older host says none, and that is no failure.
    const forge = async (): Promise<{ forge: Project["forge"]; hostNewer?: true }> => {
      try {
        const { data } = await call(host, "hello", {});
        const stamp = { commit: data.commit ?? null, date: data.commitDate ?? null };
        return { forge: { workstation: mine, host: stampText(stamp), ...(typeof stamp.commit === "string" && /^[0-9a-f]{7,64}$/.test(stamp.commit) ? { hostCommit: stamp.commit } : {}) }, ...(hostIsNewer(own, stamp) ? { hostNewer: true as const } : {}) };
      } catch {
        return { forge: { workstation: mine, host: null } };
      }
    };
    try {
      // This read is made for every command already: the alerts it carries are kept (T-225.2), so the lists need no read of their own.
      const { data } = await call(host, "status", {});
      if (data.hostAlerts) keepAlerts(host, data.hostAlerts.lines);
      const alerts = data.hostAlerts === undefined ? [] : shownAlerts(data.hostAlerts.lines);
      return { host, name: names.get(host) ?? host, reachable: true, connection: "connected", ...(alerts.length > 0 ? { alerts } : {}), ...await forge() };
    } catch (error) {
      // A host that does not answer stays selectable: its reason goes with it. One that waits for the human (a signature asked
      // and not given) is not one that does not answer: the screen says which, and offers the button.
      const connection = protocolCode(error) === "awaiting-human" ? "awaiting-human" as const : protocolCode(error) === "unreachable" ? "unreachable" as const : undefined;
      return { host, name: names.get(host) ?? host, reachable: true, error: (error as Error).message, ...(connection ? { connection } : {}) };
    }
  }));
}

/** The alert lines the Hosts page draws: each cleaned of control and invisible characters, one line, bounded in length and number (the text is the host's). */
const ALERT_LINES_MAX = 20, ALERT_CHARS_MAX = 300;
const shownAlerts = (lines: string[]): string[] => lines
  .map((text) => [...printable(String(text)).replace(INVISIBLE, "").replace(/\s+/g, " ").trim()].slice(0, ALERT_CHARS_MAX).join(""))
  .filter((text) => text !== "").slice(0, ALERT_LINES_MAX);

/** How long a host's alerts, read in `status`, are kept before `status` is read again (T-225.2). */
export const ALERTS_MS = 30_000;
const alertsKept = new Map<string, { at: number; lines: string[] }>();
/** The tests' door: what was kept of the hosts' alerts is forgotten, as a new process would have it. */
export function forgetHostAlerts(): void { alertsKept.clear(); }
/** The line shown when the host's alerts cannot be read (the read is not kept: the next list tries again). */
export const ALERTS_UNREAD = "The host's alerts could not be read (status did not answer).";
const keepAlerts = (host: string, lines: string[]): void => { alertsKept.set(host, { at: Date.now(), lines }); };

/** The host's alerts as `status` keeps them: kept 30 seconds (a `status` read for another reason refreshes them, with no read of its own). */
async function hostAlertLines(forge: Forge): Promise<string[]> {
  const seen = alertsKept.get(forge.host);
  if (seen !== undefined && Date.now() - seen.at < ALERTS_MS) return seen.lines;
  const { data } = await call(forge.host, "status", {});
  const lines = data.hostAlerts?.lines ?? [];
  keepAlerts(forge.host, lines);
  return lines;
}

/**
 * The host's tickets. Without `statuses`, the host leaves out those done or cancelled.
 * `alertsInStatus`: whether the host announces `status.host-alerts` (`"unread"`: `hello` could not be read). The host's alerts are then read in
 * `status` (at most every 30 seconds); the list carries only the control's problems. A `status` or `hello` that fails shows one line saying
 * the alerts could not be read, never nothing (T-225.5); without the capability, the list's problems are all there is.
 */
export async function tickets(forge: Forge, statuses?: Params<"tickets.list">["statuses"], alertsInStatus?: () => Promise<boolean | "unread">): Promise<{ tickets: TicketLine[]; problems: string[] }> {
  const { data } = await call(forge.host, "tickets.list", statuses ? { statuses } : {});
  const { tickets, problems } = data as unknown as { tickets: TicketLine[]; problems: string[] };
  const control = problems.filter((text) => text.trim());
  let alerts: string[] = [];
  const announced = alertsInStatus === undefined ? false : await alertsInStatus();
  if (announced === "unread") alerts = [ALERTS_UNREAD];
  else if (announced) {
    try { alerts = (await hostAlertLines(forge)).filter((text) => text.trim()); } catch { alerts = [ALERTS_UNREAD]; }
  }
  return { tickets, problems: [...control, ...alerts].map((text) => `${forge.host}: ${text}`) };
}

export async function ticket(forge: Forge, id: string, fresh = false): Promise<TicketWhole> {
  // The host's own « not-found » is told apart from a read that failed: the screen says « missing » only for the first.
  const whole = (await call(forge.host, "ticket.read", { id }, fresh ? { fresh } : {}).catch((error: unknown) => {
    if (protocolCode(error) === "not-found") throw new CommandError("L’hôte ne connaît pas ce ticket.", "ticket_not_found");
    throw error;
  })).data as unknown as TicketWhole;
  if (!whole.ticket || !Array.isArray(whole.subtasks) || !Array.isArray(whole.requests) || !Array.isArray(whole.comments) || !whole.mission) throw outdated();
  if (!whole.requests.every(r => r && typeof r.id === "string" && (r.answer === null || typeof r.answer === "string"))) throw outdated();
  // A ticket prepared on a screen: absent from an older host, null for a ticket of the terminal.
  if (whole.preparation !== undefined && whole.preparation !== null && !preparationOk(whole.preparation)) throw outdated();
  if (whole.actions !== undefined && !(Array.isArray(whole.actions) && whole.actions.every((a) => a && typeof a.verb === "string"))) throw outdated();
  if (whole.ticket.id !== id) throw new CommandError("Le ticket reçu ne correspond pas au ticket demandé.");
  if (!whole.subtasks.every((s) => SUBTASK_STATUSES.includes(s.status) && (s.kind === "implementation" || s.kind === "fix"))) throw outdated();
  if (!Array.isArray(whole.qa)) delete whole.qa;
  return whole;
}

const strOrNull = (v: unknown) => v === null || typeof v === "string";
const count = (v: unknown, min: number) => Number.isSafeInteger(v) && (v as number) >= min;
/** What the engine reads of a preparation: the phase, who owes the next step, the questions, each version, the spec's text and the split's items. */
function preparationOk(p: NonNullable<TicketWhole["preparation"]>): boolean {
  const versions = (v: { revisions?: unknown }) => Array.isArray(v?.revisions) && v.revisions.every((r) => r && count(r.revision, 1) && typeof r.note === "string" && strOrNull(r.approvedAt));
  return typeof p.phase === "string" && !!p.pilot && (p.pilot.state === "working" || p.pilot.state === "waiting") && strOrNull(p.pilot.on)
    && Array.isArray(p.questions) && p.questions.every((q) => q && typeof q.id === "string" && typeof q.text === "string" && strOrNull(q.context)
      && strOrNull(q.recommended) && strOrNull(q.answer) && count(q.revision, 0))
    && versions(p.spec) && strOrNull(p.spec.text)
    && versions(p.split) && (p.split.items === null || (Array.isArray(p.split.items) && p.split.items.every((i) => i && typeof i.repository === "string"
      && typeof i.title === "string" && typeof i.text === "string" && Array.isArray(i.covers) && i.covers.every((c) => typeof c === "string"))));
}

/** The containers and their sessions. */
export async function members(forge: Forge, fresh = false): Promise<Member[]> {
  return (await teamStatus(forge, fresh)).members;
}

/** `status` whole: the members, and whether the Pilot's session runs on old instructions (a host that does not say it says no). */
export async function teamStatus(forge: Forge, fresh = false): Promise<{ members: Member[]; pilotStale: boolean; pilotRestart?: NonNullable<ProjectStatus["pilotRestart"]> }> {
  const { data } = await call(forge.host, "status", {}, fresh ? { fresh } : {});
  if (data.hostAlerts) keepAlerts(forge.host, data.hostAlerts.lines);
  return { members: data.members as unknown as Member[], pilotStale: data.pilotStale === true, ...(data.pilotRestart ? { pilotRestart: data.pilotRestart } : {}) };
}

/** T-167, "do not restart": the host drops its restart note (the human's verb; the session and its instructions stay). */
export async function dropPilotRestart(forge: Forge): Promise<{ dropped: boolean }> {
  const { data } = await call(forge.host, "pilot.restart-drop", {});
  return { dropped: data.dropped === true };
}

/** Whether the host's commit is later than the clone's: both dates read, the commits differ. Anything unknown is no. */
export function hostIsNewer(own: { commit: string | null; date: string | null }, host: { commit: string | null; date: string | null }): boolean {
  if (!own.commit || !host.commit || own.commit === host.commit) return false;
  const mine = Date.parse(own.date ?? "");
  const theirs = Date.parse(host.date ?? "");
  return Number.isFinite(mine) && Number.isFinite(theirs) && theirs > mine;
}

export async function pilotMessages(forge: Forge): Promise<Results["pilot.messages"]> {
  const { data } = await call(forge.host, "pilot.messages", {}, { pilot: true });
  const reply = pilotConversation({ version: 1, ...data });
  if (!reply) throw outdated();
  const { version: _v, ...conversation } = reply;
  // The engine is the frontier: what the Pilot or forge wrote is cleaned before the panel draws it, in `shown`. `text` stays as the host stored it:
  // the read-back of a send compares it with the typed text, and a cleaning would break that for an emoji with a joiner or a Persian text.
  const messages = conversation.messages.map((m) => ({ ...m, at: printable(m.at).slice(0, 40), shown: printableText(m.text).replace(INVISIBLE, "") }));
  return { host: forge.host, ...conversation, messages };
}

export async function sendPilot(forge: Forge, text: string, conversation?: string): Promise<Warning[]> {
  if (typeof text !== "string") throw new CommandError(SEND_REFUSED.pilot_message_empty!, "pilot_message_empty");
  if (conversation !== undefined && !isConversationId(conversation)) {
    throw new CommandError(SEND_REFUSED.pilot_conversation_invalid!, "pilot_conversation_invalid");
  }
  return (await call(forge.host, "pilot.send", { text, ...(conversation === undefined ? {} : { conversation }) }, { pilot: true })).warnings;
}

type GestureVerb = Extract<VerbName, `ticket.${string}` | "request.answer">;

/**
 * A gesture of the screen. A gesture leaves only what is left of its own budget to start a
 * stopped Pilot: when its answer says `pilot-not-told`, the engine starts the Pilot with
 * pilot.start (180 s), then sends the same gesture once more, which answers `already` and,
 * the Pilot now running, wakes it. A refusal is never read as "already applied": a refused
 * replay, or a failed start, leaves the gesture's success with its warning.
 */
export async function gesture<V extends GestureVerb>(forge: Forge, verb: V, params: Params<V>, run?: GestureRun): Promise<Called<V>> {
  // T-247.1: `run` times the write (the host's own answer, its wake of the Pilot included) and, apart, the wake this engine asks when the host did not tell the Pilot.
  const first = await (run ? run.time("write", () => call(forge.host, verb, params)) : call(forge.host, verb, params));
  if (!first.warnings.some((w) => w.code === "pilot-not-told")) return first;
  const wake = async (): Promise<Called<V>> => {
    await call(forge.host, "pilot.start", {}, { pilot: true });
    return call(forge.host, verb, params);
  };
  try {
    const again = await (run ? run.time("wake", wake) : wake());
    return { data: first.data, warnings: [...first.warnings.filter((w) => w.code !== "pilot-not-told"), ...again.warnings] };
  } catch {
    return first;
  }
}

/**
 * T-221: after a cancellation that went through (a ticket, or a sub-task), the pull requests without object are closed with this machine's gh,
 * by the one function the command and forge sync use. Nothing here fails the gesture: a line the screen does not show, and forge sync tries again.
 */
export async function closeAfterCancelling(forge: Forge, ticketId: string): Promise<void> {
  const host = loadHosts().find((h) => h.name === forge.host);
  if (host === undefined) return;
  await closeAfterCancel(createContext(), host, ticketId, homedir(), () => {});
}

/**
 * An answer: a developer's request by its text, a Pilot's question with the revision the
 * screen saw, by its text or by accepting its proposal. "unknown": the host could not say
 * whether it was stored; the caller reads the ticket back.
 */
export async function answer(
  forge: Forge, id: string, n: string, how: { text: string; revision?: number } | { accept: true; revision: number }, run?: GestureRun,
): Promise<{ receipt: "accepted" | "unknown"; warnings: Warning[] }> {
  try {
    const { warnings } = await gesture(forge, "request.answer", { id, request: Number(n), ...how }, run);
    return { receipt: "accepted", warnings };
  } catch (error) {
    if (error instanceof CommandError && error.code === "outcome_unknown") return { receipt: "unknown", warnings: [] };
    // The question changed since the screen read it: nothing was written, the screen reads it again.
    if (protocolCode(error) === "stale") throw new CommandError(STALE, "stale");
    throw error;
  }
}

/** Opening a ticket with the Pilot (the SSH agent forwarded, as forge pilot <ticket>). */
export async function openPilot(forge: Forge, id: string, fresh: boolean): Promise<Warning[]> {
  // The console already asked the operator before a fresh conversation on a ticket: it says yes to the host's own question too.
  return (await call(forge.host, "pilot.open", { id, ...(fresh ? { fresh, cut: true } : {}) }, { pilot: true })).warnings;
}

/**
 * The Pilot's session anew, on no ticket, with its setting: a "clear". When the Pilot works the host cuts nothing
 * and answers `working`; the operator is asked, and `cut` is the yes.
 */
export async function restartPilot(forge: Forge, cut: boolean): Promise<{ working: boolean; warnings: Warning[] }> {
  const { data, warnings } = await call(forge.host, "pilot.start", { fresh: true, ...(cut ? { cut: true } : {}) }, { pilot: true });
  return { working: data.working === true, warnings };
}

const SYNC_TIMEOUT_MS = 170_000;

/**
 * The human's own `forge sync` (the console's button): the agent is forwarded in a connection of its own, as the
 * command does when typed. Its `--json` line says what was fetched; the pull requests it reads too are not shown here.
 */
export async function syncNow(forge: Forge): Promise<Results["sync.run"]> {
  const result = await createContext().exec([forge.bin, "sync", "--json", "--host", forge.host], { timeoutMs: SYNC_TIMEOUT_MS });
  if (result.timedOut) throw new CommandError("La synchronisation n’a pas fini à temps : une carte attend peut-être un appui.");
  let pass: { repositories?: unknown } | null = null;
  try { pass = JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "") as { repositories?: unknown }; } catch { /* Not a pass. */ }
  if (result.code !== 0 || pass === null || !Array.isArray(pass.repositories)) {
    throw new CommandError(result.code === 2 ? UNREACHABLE : "La synchronisation a échoué : lancez forge sync dans un terminal pour la raison.");
  }
  const out: Results["sync.run"] = { manual: [], refreshed: [], failed: [] };
  for (const r of pass.repositories as { name?: unknown; refreshed?: unknown; by?: unknown; error?: unknown }[]) {
    if (typeof r?.name !== "string" || r.by !== "agent") continue;
    out.manual.push(r.name);
    if (r.refreshed === true) out.refreshed.push(r.name);
    else out.failed.push({ name: r.name, error: typeof r.error === "string" ? r.error.slice(0, 200) : "" });
  }
  return out;
}

function briefFolder(folder: string): string {
  if (typeof folder === "string" && folder.length > 0) {
    const path = resolve(folder);
    try { if (lstatSync(path).isDirectory()) return path; } catch { /* Missing or inaccessible. */ }
  }
  throw new CommandError("Choisissez un dossier de briefs existant sur cette machine.");
}

function briefName(name: unknown): string {
  if (!isSetName(name)) throw new CommandError("Indiquez un nom de jeu de briefs comme « notes-v2 ».", "invalid_brief_set_name");
  return name;
}

// `forge briefs push` stays a command of the console's forge: its archive is not a request
// of the protocol. Its exit code and its diagnostic lines are read as before.
export async function pushBriefs(forge: Forge, folder: string, name?: string): Promise<Results["briefs.push"]> {
  const dir = briefFolder(folder);
  const set = briefName(name === undefined ? basename(dir).toLowerCase() : name);
  const argv = [forge.bin, "briefs", "push", dir, ...(name === undefined ? [] : ["--name", set]), "--host", forge.host];
  const result = await createContext().exec(argv, { timeoutMs: BRIEF_PUSH_TIMEOUT_MS });
  if (result.code !== 0 || result.timedOut) {
    const unknown = new CommandError("Forge n’a pas confirmé le dépôt. Vérifiez le jeu de briefs avant de réessayer.", "outcome_unknown");
    if (!result.timedOut && result.code === 127) throw new CommandError(UNREACHABLE);
    if (result.timedOut || result.code !== 1) throw unknown;
    const reason = result.stderr.split("\n").filter(line => !line.startsWith("pilot_notice_unconfirmed:")).join("\n").trimStart().replace(/^Error: /, "");
    if (!result.stdout && reason.startsWith("brief_push_refused:")) {
      // Lit le texte du refus de l'hôte (`forge briefs pull first`, `<brief> is at version N on the host`), que
      // host/src/services/briefs/receive.ts écrit : le tester (console-engine.test.ts) si on le reformule.
      // L'hôte tient une version que ce poste n'a pas vue (T-41) : le même remède que le terminal, rapatrier d'abord.
      if (/forge briefs pull first/.test(reason)) {
        const named = [...reason.matchAll(/(?:^|[;:] )([A-Za-z0-9._ -]+) is at version \d+ on the host/g)].map((m) => m[1]!);
        throw new CommandError(`Dépôt refusé : l’hôte a une version${named.length === 1 ? "" : "s"} plus récente${named.length === 1 ? "" : "s"} ${named.length > 0 ? `de « ${named.join(" », « ")} » ` : "d’un brief "}que cette machine n’a pas vue${named.length === 1 ? "" : "s"}. Rapatriez d’abord avec « forge briefs pull », puis déposez à nouveau.`, "brief_stale");
      }
      throw new CommandError(REFUSED);
    }
    try { await listBriefs(forge, set); } catch { throw unknown; }
    // A previous deposit may have left a readable set under this name. Only the
    // post-acknowledgement receipt diagnostic establishes this push reached the host.
    if (!reason.startsWith("brief_receipt_failed:")) throw unknown;
  }
  const missed = /^pilot_notice_unconfirmed:/m.test(result.stderr);
  return { host: forge.host, set, ...(missed ? { pilotNotified: false as const } : {}) };
}

export async function listBriefs(forge: Forge, set?: string): Promise<Results["briefs.list"]> {
  if (set === undefined) throw new CommandError("Pour voir les fichiers, indiquez le nom du jeu. Retrouvez les jeux dans le terminal avec « forge briefs --host <hôte> ».", "brief_inventory_unavailable");
  const { data } = await call(forge.host, "brief.read", { path: briefName(set) });
  const reply = data as { set?: unknown; files?: unknown };
  if (reply.set !== set || !Array.isArray(reply.files)) throw outdated();
  const files = reply.files.map((file) => {
    if (!isBriefPath(file?.path) || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || typeof file.text !== "boolean") throw outdated();
    // `modified` : passé tel quel quand l'hôte le donne en nombre fini, omis sinon (capacité `briefs.dates`), jamais deviné.
    const modified = typeof file.modified === "number" && Number.isFinite(file.modified) ? { modified: file.modified as number } : {};
    return { path: file.path as string, bytes: file.bytes as number, text: file.text as boolean, ...modified };
  });
  return { host: forge.host, set, files };
}

const TOOLS = ["claude", "codex", "opencode"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:@/[\]-]{0,99}$/;
const isProfile = (p: unknown): p is AgentProfile => typeof p === "object" && p !== null
  && TOOLS.includes((p as AgentProfile).agent)
  && ((p as AgentProfile).model === null || (typeof (p as AgentProfile).model === "string" && MODEL_NAME.test((p as AgentProfile).model!)))
  && ((p as AgentProfile).effort === null || EFFORTS.includes((p as AgentProfile).effort!));

/** The agents' settings, checked: an answer of another shape is an older forge. */
function agentsOf(host: string, value: Record<string, unknown>): AgentsView {
  const settings = value.settings as { roles?: Record<string, unknown>; tickets?: Record<string, Record<string, unknown>> } | undefined;
  const credentials = value.credentials as Record<string, unknown> | undefined;
  const running = (value.running ?? {}) as Record<string, unknown>;
  if (!settings?.roles || !settings.tickets || !credentials) throw outdated();
  const roles = {} as AgentsView["roles"];
  for (const role of ["pilot", "dev", "qa"] as const) {
    if (!isProfile(settings.roles[role])) throw outdated();
    roles[role] = settings.roles[role] as AgentProfile;
  }
  const tickets: AgentsView["tickets"] = {};
  for (const [id, entry] of Object.entries(settings.tickets)) {
    if (!/^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/.test(id) || typeof entry !== "object" || entry === null) throw outdated();
    tickets[id] = {};
    for (const role of ["dev", "qa"] as const) {
      if (entry[role] === undefined) continue;
      if (!isProfile(entry[role])) throw outdated();
      tickets[id][role] = entry[role] as AgentProfile;
    }
  }
  const view: AgentsView = {
    host, roles, tickets,
    credentials: { claude: credentials.claude === true, codex: credentials.codex === true, opencode: credentials.opencode === true },
    running: Object.fromEntries(Object.entries(running).filter(([, p]) => isProfile(p))) as Record<string, AgentProfile>,
  };
  const models = value.models as Record<string, unknown> | undefined;
  if (models) {
    const list = (tool: string) => (Array.isArray(models[tool]) ? models[tool] as unknown[] : []).flatMap((m) => {
      const one = m as { name?: unknown; efforts?: unknown };
      if (typeof one?.name !== "string" || !MODEL_NAME.test(one.name)) return [];
      const efforts = Array.isArray(one.efforts) ? one.efforts.filter((e): e is AgentEffort => EFFORTS.includes(e as string)) : [];
      return [{ name: one.name, efforts }];
    });
    view.models = { claude: list("claude"), codex: list("codex"), opencode: list("opencode") };
  }
  return view;
}

/** The brief folders of the host (`briefs.list`): values, each checked; an answer of another shape is an older forge. */
export async function briefSets(forge: Forge): Promise<Results["briefs.sets"]> {
  const { data } = await call(forge.host, "briefs.list", {});
  const sets = (data as { sets?: unknown }).sets;
  if (!Array.isArray(sets)) throw outdated();
  const size = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
  return { host: forge.host, sets: sets.map((one: Record<string, unknown>) => {
    if (!isSetName(one?.set) || !size(one.files) || !size(one.bytes) || !size(one.pilot) || typeof one.modified !== "string" || Number.isNaN(Date.parse(one.modified))) throw outdated();
    // `actions` (T-160): the removal is offered unless the set is the Studio's; a host that does not send the field says nothing (never read as not offered).
    const removable = Array.isArray(one.actions) ? { removable: one.actions.some((a: { verb?: unknown }) => a?.verb === "briefs.remove") } : {};
    return { set: one.set as string, files: one.files, bytes: one.bytes, modified: one.modified, pilot: one.pilot, ...removable };
  }) };
}

/** One brief file (`brief.read`): its text when forge gives it. */
export async function briefFile(forge: Forge, path: string): Promise<Results["briefs.file"]> {
  if (!isBriefPath(path)) throw new CommandError("Ce fichier de brief n’a pas un chemin lisible.");
  const { data } = await call(forge.host, "brief.read", { path });
  const reply = data as { path?: unknown; bytes?: unknown; text?: unknown };
  if (reply.path !== path || !Number.isSafeInteger(reply.bytes) || (reply.bytes as number) < 0 || (reply.text !== null && typeof reply.text !== "string")) throw outdated();
  return { host: forge.host, path, bytes: reply.bytes as number, text: reply.text === null ? null : cleanText(reply.text) };
}

/**
 * The tickets that come from brief files, from the list of tickets itself (its `briefs`). A line without the field
 * comes from an older host: it is counted as unread, never read as a ticket without briefs.
 */
export function briefTicketsOf(lines: (Pick<TicketLine, "id" | "title" | "status"> & Partial<Omit<TicketLine, "briefs">> & { briefs?: unknown })[]): { tickets: BriefTicket[]; unread: number } {
  const found: BriefTicket[] = [];
  let unread = 0;
  for (const line of lines) {
    if (!Array.isArray(line.briefs)) { unread += 1; continue; }
    const paths = line.briefs.filter((path): path is string => isBriefPath(path));
    if (paths.length === 0) continue;
    // What the rule of « À vous » reads (T-196), as the list of tickets itself reads it (`issueOf`): the host's own words, then the console's fallback. Cleaned like any host text.
    const said = issueOf({ ...line, problems: line.problems ?? [], briefs: undefined } as Parameters<typeof issueOf>[0]);
    const reason = said.stateReason === undefined ? undefined : { code: cleanLine(said.stateReason.code, 60), ...(said.stateReason.id === undefined ? {} : { id: cleanLine(said.stateReason.id, 60) }) };
    found.push({
      key: cleanLine(line.id, 40), title: cleanLine(line.title, 200), status: cleanLine(line.status, 40), paths,
      ...(said.ticketStage === undefined ? {} : { ticketStage: cleanLine(said.ticketStage, 60) }), ...(said.ticketState === undefined ? {} : { ticketState: cleanLine(said.ticketState, 60) }),
      ...(reason === undefined ? {} : { stateReason: reason }), ...(said.waits === undefined ? {} : { waits: cleanLine(said.waits, 60) }),
      problems: said.problems?.length ?? 0, phase: cleanLine(line.status, 40), ...(said.missionStage === undefined ? {} : { missionStage: cleanLine(said.missionStage, 60) }),
    });
  }
  return { tickets: found, unread };
}

/** Every status is asked for: a folder whose tickets are all done or cancelled keeps them, and is not read as without a ticket. */
export async function briefTickets(forge: Forge): Promise<Results["briefs.tickets"]> {
  return { host: forge.host, ...briefTicketsOf((await tickets(forge, [...TICKET_STATUSES])).tickets) };
}

/** T-205.3: the clone this machine registered for a repository (`hosts.json`, `clones`: a reading, never written, no `git`), as a short text for the Project page: the home folder written `~`, cleaned, bounded. */
function cloneOf(host: string, repository: string): { clone?: string } {
  const path = loadHosts().find((h) => h.name === host)?.clones?.[repository];
  if (typeof path !== "string") return {};
  const home = homedir();
  const shown = [...printable(path).replace(INVISIBLE, "")].join("");
  const short = shown === home ? "~" : shown.startsWith(`${home}/`) ? `~${shown.slice(home.length)}` : shown;
  const clipped = [...short].slice(0, 300).join("");
  return clipped === "" ? {} : { clone: clipped };
}

/**
 * The forge's size (`project.read`). Each field is kept only when it is of the kind forge documents; anything else
 * is said as not given.
 */
export async function readSize(forge: Forge): Promise<HostSize> {
  const raw = (await call(forge.host, "project.read", {})).data as Record<string, unknown>;
  const object = (v: unknown) => (v && typeof v === "object" ? v as Record<string, unknown> : {});
  const text = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9. _-]{1,24}$/.test(v) ? v : null);
  const count = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null);
  const project = object(raw.project), executors = object(project.executors), control = object(project.control), machine = object(raw.host);
  const memoryBytes = count(machine.memoryBytes), cpus = count(machine.cpus), reserveBytes = count(machine.reserveBytes);
  return {
    executors: { count: count(executors.count), memory: text(executors.memory), cpu: count(executors.cpu), kind: text(executors.kind), disk: text(executors.disk) },
    control: { memory: text(control.memory) },
    ...(memoryBytes !== null && cpus !== null ? { machine: { memoryBytes, cpus, ...(reserveBytes !== null ? { reserveBytes } : {}) } } : {}),
    vm: raw.vm === true,
    repositories: Object.entries(object(project.repositories)).flatMap(([name, value]) => {
      const one = object(value), repo = typeof one.repo === "string" && /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/.test(one.repo) ? one.repo : null;
      const read = object(raw.read)[name];
      return repo === null || text(name) === null ? [] : [{ name, repo, base: text(object(raw.bases)[name]) ?? text(one.base), readable: typeof read === "boolean" ? read : null, deployKey: one.deployKey === true, contributor: one.contributor === true,
        ...repositorySettings(one.ci, object(object(raw.settings).repositories)[name]), ...cloneOf(forge.host, name) }];
    }),
    packages: Array.isArray(executors.packages) ? executors.packages.flatMap((one) => text(one) ?? []) : [],
    ...(typeof object(raw.studio).origin === "string" && /^https?:\/\/[A-Za-z0-9.:-]{1,120}$/.test(object(raw.studio).origin as string)
      ? { studio: { origin: object(raw.studio).origin as string, backlog: text(object(raw.studio).backlog), epic: text(object(raw.studio).epic),
        ...(typeof object(raw.studio).organisation === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(object(raw.studio).organisation as string)
          ? { organisation: object(raw.studio).organisation as string } : {}) } } : {}),
    ...(projectSettings(raw.settings) ? { settings: projectSettings(raw.settings) } : {}),
    // The argv of « Ouvrir forge project dans un terminal »: written here, checked again by the screen (terminal-argv.ts), exactly this and nothing more.
    command: [forge.bin, "project", "--host", forge.host],
  };
}

/** The settings, what runs and, with `models`, the models on offer (up to 20 s for Codex's and OpenCode's lists). */
export async function readAgents(forge: Forge, models = true): Promise<AgentsView> {
  return agentsOf(forge.host, (await call(forge.host, "agents.read", models ? { models } : {})).data as Record<string, unknown>);
}

export async function setAgents(forge: Forge, target: string, profile: AgentProfile | null): Promise<AgentsView> {
  if (!/^(pilot|dev|qa|[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}(\/(dev|qa))?)$/.test(target)) throw new CommandError("Cible inconnue.");
  if (profile !== null && !isProfile(profile)) throw new CommandError("Réglage invalide.");
  try {
    return agentsOf(forge.host, (await call(forge.host, "agents.write", { target, profile })).data as Record<string, unknown>);
  } catch (error) {
    // A refused setting keeps the host's reason (a model name, an effort), as the Agents page always showed it.
    const code = protocolCode(error), said = hostMessage(error);
    if ((code === "usage" || code === "refused") && said) throw new CommandError(`Forge a refusé : ${said}`);
    throw error;
  }
}

/** Whether the ticket's repository has a launch list on the host: Voir is offered only then (the preview runs it there). */
export async function hasLaunchList(forge: Forge, repository: string): Promise<boolean> {
  return (await call(forge.host, "launch.read", { repository })).data.launch !== null;
}

/** The repository a launch list is read or written for: the one asked, else the project's first (the screen of before). */
export async function launchRepository(forge: Forge, asked: unknown): Promise<string> {
  if (typeof asked === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(asked)) return asked;
  const first = (await readSize(forge)).repositories[0]?.name;
  if (first === undefined) throw new CommandError("Le projet n’a aucun dépôt.");
  return first;
}

// The launch list's own words, for the screen: an unreadable file on the host names itself, a refused list its fault.
const launchError = (error: unknown): unknown => {
  const code = protocolCode(error), said = hostMessage(error);
  if (code === "internal" && said) return new CommandError(`La liste de lancement est illisible sur l’hôte : ${said}`);
  if ((code === "usage" || code === "refused") && said) return new CommandError(`Forge a refusé la liste : ${said}`);
  return error;
};

/** A repository's launch list, as the host keeps it; null when it has none. Another shape is an older forge. */
export async function readLaunchList(forge: Forge, repository: string): Promise<LaunchList | null> {
  let data: { launch?: unknown };
  try { data = (await call(forge.host, "launch.read", { repository })).data; } catch (error) { throw launchError(error); }
  if (data.launch === null) return null;
  const parsed = parseLaunch(data.launch);
  if ("error" in parsed) throw outdated();
  return parsed.launch;
}

/**
 * Write the launch list (null removes it). Checked here by the host's own schema first: a list it would refuse never
 * leaves this machine, and the screen says the first fault with where it is.
 */
export async function writeLaunchList(forge: Forge, repository: string, launch: LaunchList | null): Promise<LaunchList | null> {
  let checked = null;
  if (launch !== null) {
    const parsed = parseLaunch(launch);
    if ("error" in parsed) throw new CommandError(`Liste de lancement invalide : ${parsed.error}`);
    checked = parsed.launch;
  }
  try {
    const { launch: written } = (await call(forge.host, "launch.write", { repository, launch: checked })).data;
    return written;
  } catch (error) { throw launchError(error); }
}

/**
 * A set's entries and where each stands, by the one rule of `shared/src/ticket/brief-entries.ts` (the same as
 * `forge briefs entries`). `unread > 0` is an older host, whose tickets do not name their briefs: no state is told,
 * never "no ticket". Host text (a ticket's title) passes the safe text before it is shown.
 */
export function entriesOf(set: string, files: { path: string; bytes: number; text: boolean }[], tickets: BriefTicket[], unread: number): { entries: BriefEntryView[]; gone: { key: string; entry: string }[] } {
  const found = briefEntries(files);
  const citing = tickets.map((t) => ({ ...t, title: cleanLine(t.title, 200) }));
  return {
    entries: found.map((e) => ({
      name: e.name, kind: e.kind, files: e.files, main: e.main, annexes: e.annexes,
      state: unread > 0 ? null : entryState(set, e.name, citing),
      tickets: unread > 0 ? [] : ticketsOfEntry(set, e.name, citing),
    })),
    gone: unread > 0 ? [] : orphanTickets(set, found, citing).map((o) => ({ key: o.ticket.key, entry: o.entry })),
  };
}

export async function briefEntriesRead(forge: Forge, set: string, known?: { files: { path: string; bytes: number; text: boolean }[]; tickets: BriefTicket[]; unread: number }): Promise<Results["briefs.entries"]> {
  // What the screen already read is used as it is: the page does not read the set and the tickets a second time (T-38).
  if (known) return { host: forge.host, set, ...entriesOf(set, known.files, known.tickets, known.unread) };
  const listed = await listBriefs(forge, set);
  const read = await briefTickets(forge);
  return { host: forge.host, set, ...entriesOf(set, listed.files, read.tickets, read.unread) };
}

// The variables' own words, for the screen: a refused set names its first fault, never its values.
const envError = (error: unknown): unknown => {
  const code = protocolCode(error), said = hostMessage(error);
  if (code === "internal" && said) return new CommandError(`Les variables sont illisibles sur l’hôte : ${said}`);
  if ((code === "usage" || code === "refused") && said) return new CommandError(`Forge a refusé les variables : ${said}`);
  return error;
};

type PreviewEnvRead = { repository: string; env: PreviewEnv | null; ignored: Record<string, boolean> };

/** What the host says of a repository's variables; another shape is an older forge. */
function envOf(data: { env?: unknown; ignored?: unknown }, repository: string): PreviewEnvRead {
  const ignored = data.ignored;
  if (typeof ignored !== "object" || ignored === null || Array.isArray(ignored) || !Object.values(ignored).every((v) => typeof v === "boolean")) throw outdated();
  if (data.env === null) return { repository, env: null, ignored: ignored as Record<string, boolean> };
  const parsed = parsePreviewEnv(data.env);
  if ("error" in parsed) throw outdated();
  return { repository, env: parsed.env, ignored: ignored as Record<string, boolean> };
}

/** A repository's preview variables, as the host keeps them (null: none), with what git said of each place at the last launch. */
export async function readPreviewEnv(forge: Forge, repository: string): Promise<PreviewEnvRead> {
  try { return envOf((await call(forge.host, "preview-env.read", { repository })).data, repository); } catch (error) { throw envError(error); }
}

/** Write them (null removes them), checked here by the host's own schema first: what it would refuse never leaves this machine. */
export async function writePreviewEnv(forge: Forge, repository: string, env: PreviewEnv | null): Promise<PreviewEnvRead> {
  let checked: PreviewEnv | null = null;
  if (env !== null) {
    const parsed = parsePreviewEnv(env);
    if ("error" in parsed) throw new CommandError(`Variables refusées : ${parsed.error}.`);
    checked = parsed.env;
  }
  try { return envOf((await call(forge.host, "preview-env.write", { repository, env: checked })).data, repository); } catch (error) { throw envError(error); }
}

/**
 * The host's notebook (T-113). A host that does not announce the `notebook.read` capability does not know the notebook:
 * nothing is asked of it, and the answer says to run `forge update --host` (never an empty page, which would read as a
 * notebook with nothing in it). What the host says is cleaned before it leaves the engine: it is agents' text.
 */
export async function readNotebookEntries(forge: Forge, page: { offset?: number; limit?: number } = {}): Promise<Results["notebook.read"]> {
  const { data: hello } = await call(forge.host, "hello", {});
  if (!(hello.capabilities ?? []).includes("notebook.read")) throw outdated("Cet hôte ne connaît pas encore le carnet : lancez forge update --host depuis cette machine.");
  // T-212.2: the page is asked of a host that announces `notebook.read-page` (its verb is strict: an unknown field is refused); any other gets the request of before.
  const canPage = (hello.capabilities ?? []).includes("notebook.read-page");
  const input: Record<string, number> = {};
  if (canPage && Number.isInteger(page.offset) && page.offset! >= 0) input.offset = page.offset!;
  if (canPage && Number.isInteger(page.limit) && page.limit! >= 1) input.limit = page.limit!;
  const { data } = await call(forge.host, "notebook.read", input);
  return { host: forge.host, canPage, ...notebookOf(data as unknown as Parameters<typeof notebookOf>[0]) };
}

/**
 * "Consolider maintenant" (T-128): the host's notebook consolidation takes the first free executor, ahead of every rank.
 * A host without the `notebook.consolidate` capability does not know it: nothing is sent, and the answer says to update it.
 */
export async function consolidateNotebook(forge: Forge): Promise<Results["notebook.consolidate"]> {
  const { data: hello } = await call(forge.host, "hello", {});
  if (!(hello.capabilities ?? []).includes("notebook.consolidate")) throw outdated("Cet hôte ne sait pas encore consolider le carnet : lancez forge update --host depuis cette machine.");
  const { data } = await call(forge.host, "notebook.consolidate", {});
  return { host: forge.host, pending: data.pending, running: data.running, already: data.already };
}

/**
 * The verbs of T-160 (chain, pass, close a merged ticket; remove a brief, acknowledge, read the versions), each under the capability that
 * announces it. The engine asks `hello` first: a host that lacks the capability, or does not list the verb, is never sent the request,
 * and the answer says to update it (`host_outdated`), instead of a silent failure. It never runs the `forge` command for them, and it never
 * wakes the Pilot: a verb here goes through `call`, not `gesture` (whose replay starts a stopped Pilot).
 */
export type PlainVerb = "executor.prepare-output" | "project.ci-write" | "ticket.chain" | "ticket.pass" | "ticket.merged" | "briefs.remove" | "briefs.sent" | "briefs.versions"
  | "briefs.requests" | "briefs.request-tickets" | "briefs.request-withdraw" | "briefs.options-set" | "briefs.citations";
export const CAPABILITY_OF: Record<PlainVerb, string> = {
  "executor.prepare-output": "project.prepare", "project.ci-write": "project.ci-write",
  "ticket.chain": "ticket.chain", "ticket.pass": "ticket.pass", "ticket.merged": "ticket.merged",
  "briefs.remove": "briefs.protocol", "briefs.sent": "briefs.protocol", "briefs.versions": "briefs.protocol",
  // T-214: « Créer les tickets » d'un brief déposé, une seule famille.
  "briefs.requests": "briefs.requests", "briefs.request-tickets": "briefs.requests", "briefs.request-withdraw": "briefs.requests", "briefs.options-set": "briefs.requests",
  // T-215.2: which briefs of a set other briefs cite (a read; capability of its own).
  "briefs.citations": "briefs.citations",
};
export async function plainVerb<V extends PlainVerb>(forge: Forge, verb: V, params: Params<V>): Promise<Called<V>> {
  const { data: hello } = await call(forge.host, "hello", {});
  if (!(hello.capabilities ?? []).includes(CAPABILITY_OF[verb]) || !hello.verbs.includes(verb)) {
    throw outdated("Cet hôte ne connaît pas encore ce geste : lancez forge update --host depuis cette machine.");
  }
  try {
    return await call(forge.host, verb, params);
  } catch (error) {
    // A refusal of the host keeps its own sentence (nothing was written); anything else (an unknown outcome included) is said as `call` says it.
    const code = protocolCode(error), said = hostMessage(error);
    if ((code === "refused" || code === "usage" || code === "phase" || code === "not-found" || code === "stale") && said) throw new CommandError(said, code === "stale" ? "stale" : "failed");
    throw error;
  }
}

// ---- The project's preparation script (T-169, capability `project.prepare`) --------------------------------------------------
// Reads and removals go through the forge command (the host's script commands are not verbs of the protocol: a redo takes
// minutes); only the output is a verb. Sending a folder stays the command `forge project prepare send`: it redoes executors
// (VMs take minutes each), longer than any request of this screen, and its effect is said in the terminal before it acts.
const PREPARE_REMOVE_TIMEOUT_MS = 30 * 60_000;
const PREPARE_READ_TIMEOUT_MS = 60_000;
const FP = /^[0-9a-f]{64}$/;

export async function prepareSupported(forge: Forge): Promise<boolean> {
  const { data: hello } = await call(forge.host, "hello", {});
  return (hello.capabilities ?? []).includes("project.prepare");
}

/** What the host keeps: a host without the capability says `supported: false` (the screen then offers nothing, as before), never an error. */
export async function readPrepare(forge: Forge): Promise<Results["prepare.read"]> {
  if (!(await prepareSupported(forge))) return { host: forge.host, supported: false, script: null };
  const r = await createContext().exec([forge.bin, "project", "prepare", "show", "--json", "--host", forge.host], { timeoutMs: PREPARE_READ_TIMEOUT_MS });
  if (r.code !== 0 || r.timedOut) throw outdated();
  let v: { script?: { fingerprint?: unknown; files?: unknown } | null };
  try { v = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? ""); } catch { throw outdated(); }
  const s = v.script;
  if (s === null || s === undefined) return { host: forge.host, supported: true, script: null };
  if (typeof s.fingerprint !== "string" || !FP.test(s.fingerprint) || !Array.isArray(s.files)) throw outdated();
  return { host: forge.host, supported: true, script: { fingerprint: s.fingerprint, files: s.files.length } };
}

/** The output of the script on one executor: the host cleaned and bounded it; it is cleaned again here, and stays a text of the machine. */
export async function readPrepareOutput(forge: Forge, executor: string): Promise<Results["prepare.output"]> {
  const called = await plainVerb(forge, "executor.prepare-output", { executor });
  const d = called.data;
  return { host: forge.host, executor: d.executor, state: d.state, fingerprint: d.fingerprint, at: d.at, seconds: d.seconds, text: printableText(d.text), bytes: d.bytes };
}

/** Remove the script (the screen asked): an exit that tells nothing, or a timeout, is an unknown outcome, never a refusal. */
export async function removePrepare(forge: Forge): Promise<Results["prepare.remove"]> {
  if (!(await prepareSupported(forge))) throw outdated("Cet hôte ne connaît pas encore le script de préparation : lancez forge update --host depuis cette machine.");
  const r = await createContext().exec([forge.bin, "project", "prepare", "remove", "--yes", "--json", "--host", forge.host], { timeoutMs: PREPARE_REMOVE_TIMEOUT_MS });
  const unknown = new CommandError("Forge n’a pas confirmé le retrait : la console relit l’état de la forge.", "outcome_unknown");
  if (r.timedOut) throw unknown;
  let v: { executors?: unknown } | undefined;
  try { v = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? ""); } catch { /* no line: the exit code says */ }
  // An executor whose preparation failed after the removal makes the command exit 1 with its line: the script is removed all the same.
  if (r.code !== 0 && r.code !== 1) throw unknown;
  if (v === undefined || !Array.isArray(v.executors)) {
    if (r.code === 1) throw new CommandError("Forge n’a pas retiré le script.", "failed");
    throw unknown;
  }
  const executors = (v.executors as { executor?: unknown; effect?: unknown }[]).filter((e) => typeof e.executor === "string" && typeof e.effect === "string")
    .map((e) => ({ executor: printable(e.executor as string), effect: printable(e.effect as string) }));
  return { host: forge.host, removed: true, executors };
}

/**
 * T-206.2: send the folder as the project's script (`forge project prepare send <folder> --json`): the human's gesture, already confirmed on the screen and checked by the caller (prepare-send.ts).
 * It redoes the executors, which takes minutes. A command that gives no line, or a timeout, is an unknown outcome, never a refusal: the screen reads the host again.
 */
export async function sendPrepare(forge: Forge, folder: string): Promise<{ executors: { executor: string; effect: string }[] }> {
  const r = await createContext().exec([forge.bin, "project", "prepare", "send", folder, "--json", "--host", forge.host], { timeoutMs: PREPARE_REMOVE_TIMEOUT_MS });
  const unknown = new CommandError("Forge n’a pas confirmé l’envoi : la console relit l’état de la forge.", "outcome_unknown");
  if (r.timedOut) throw unknown;
  let v: { executors?: unknown } | undefined;
  try { v = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? ""); } catch { /* no line: unknown */ }
  // An executor whose preparation failed makes the command exit 1 with its line: the script was sent all the same.
  if ((r.code !== 0 && r.code !== 1) || v === undefined || v === null || !Array.isArray(v.executors)) throw unknown;
  return { executors: (v.executors as { executor?: unknown; effect?: unknown }[]).filter((e) => e && typeof e.executor === "string" && typeof e.effect === "string")
    .map((e) => ({ executor: printable(e.executor as string).slice(0, 80), effect: printable(e.effect as string).slice(0, 40) })) };
}

/**
 * T-206.3: the CI of one repository, set or removed (`project.ci-write`, capability of the same name). The host checks the bounds, the repository and `from` (the CI the screen read);
 * a host without the capability is never sent the request. The answer is the CI the host read back. No key, no other setting goes through it.
 */
export async function writeCi(forge: Forge, repository: string, ci: { command: string; timeoutSeconds?: number } | null, from: { command: string; timeoutSeconds?: number } | null): Promise<Results["ci.write"]> {
  const { data } = await plainVerb(forge, "project.ci-write", { repository, ci, from });
  return { host: forge.host, repository: data.repository, ci: data.ci };
}
