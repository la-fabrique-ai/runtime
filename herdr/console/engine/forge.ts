// The runtime, read and driven through the `forge … --json` commands of the
// operator's machine (runtime docs/reading.md): one JSON line per call,
// version 1. A write may have taken effect before a failure. Nothing
// here reads the host by another way.
import type { AgentEffort, AgentProfile, AgentsView } from "./contract.ts";
import { accessSync, constants, lstatSync, statSync } from "node:fs";
import { basename, delimiter, resolve } from "node:path";
import { isBriefPath, isSetName } from "../../../cli/lib/briefs.ts";
import type { ProjectMemberStatus } from "../../../cli/lib/commands/team.ts";
import { createContext } from "../../../cli/lib/context.ts";
import { readDiagnostic } from "../../../cli/lib/diagnostic.ts";
import type { TicketLine, TicketWhole as ForgeTicket } from "../../../cli/lib/laptop/reading.ts";
import { lacksPilotMessages, legacyPilotConversation, PILOT_MESSAGES_UNAVAILABLE } from "../../../cli/lib/pilot-conversation.ts";
import { pilotHostUnreachable } from "../../../cli/lib/pilot-deadline.ts";
import { pilotDiagnosticCode, pilotSendRefusal, PILOT_SESSION_UNVERIFIED, type PilotSendRefusal } from "../../../cli/lib/pilot-diagnostics.ts";
import { pilotConversation } from "../../../cli/lib/pilot-reading.ts";
import { isConversationId } from "../../../cli/lib/pilot-transcript.ts";
import { validHostName } from "../../../cli/lib/laptop/state.ts";
import { SUBTASK_STATUSES, type Subtask as RuntimeSubtask } from "../../../cli/lib/tickets/model.ts";
import { CommandError, type Project, type Results } from "./contract.ts";

export type { TicketLine };
export type Subtask = ForgeTicket["subtasks"][number] & Pick<RuntimeSubtask, "kind" | "status">;
type TicketRequest = Omit<ForgeTicket["requests"][number], "subtask"> & { subtask: string | null };
export type TicketWhole = Omit<ForgeTicket, "subtasks" | "requests"> & { subtasks: Subtask[]; requests: TicketRequest[] };
export type Member = ProjectMemberStatus;

export interface Forge { bin: string; host?: string }

const UNREACHABLE = "L’hôte du runtime ne répond pas.";
export const REFUSED = "Le runtime a refusé cette action.";
const OUTDATED = "forge doit être mis à jour, sur cette machine ou sur l’hôte.";
const UNREADABLE_DIAGNOSTIC = { code: undefined, message: "" };

// Screen deadlines must cover these sequential forge calls plus process startup and JSON handling.
// missions.show / develop.start = ticket + team (60 s).
// issues.list / missions.list / issues.show = one read (30 s).
// pilot.send = one checked send (300 s including startup retries, identity checks and hc draft wait).
// pilot.messages = one conversation read (30 s), including the host's read from the control.
// requests.answer / questions.reply / questions.validate = show + answer + show (150 s).
// tickets.retry = retry (30 s). tickets.cancel = cancel (30 s). missions.create = pilot + show (240 s). projects.list = one inventory (60 s).
// briefs.push shares 180 s between the transfer and, after exit 1, one verification read. briefs.list = one set read (30 s), or no forge call without a set.
// Without an explicit alias, add one inventory (60 s) to each host action.
const READ_TIMEOUT_MS = 30_000;
const WRITE_TIMEOUT_MS = 30_000;
const BRIEF_PUSH_TIMEOUT_MS = 180_000;
export const PILOT_SEND_TIMEOUT_MS = 300_000;
export const PILOT_TIMEOUT_MS = 180_000;
const INVENTORY_TIMEOUT_MS = 60_000;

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

async function run(forge: Forge, args: string[], input: string | undefined, timeoutMs: number) {
  const bounded = args[0] === "pilot" && args[1] !== "messages";
  const argv = [forge.bin, ...args, ...(bounded ? ["--bounded-pilot"] : []), ...(forge.host ? ["--host", forge.host] : [])];
  // Reserve time for SSH to return the host's receipt and for the engine to read it.
  const env = bounded
    ? { FORGE_PILOT_DEADLINE_MS: String(Number(process.hrtime.bigint() / 1_000_000n) + timeoutMs - 5_000) } : undefined;
  const result = await createContext().exec(argv, { input, timeoutMs, env });
  const last = result.stderr.trimEnd().split("\n").at(-1) ?? "";
  // Only a v1 envelope may supply a reason. Keep an unreadable envelope opaque,
  // including when a legacy-looking line precedes it.
  const diagnostic = result.code !== 0 && last.trimStart().startsWith("{")
    ? readDiagnostic(last) ?? UNREADABLE_DIAGNOSTIC : undefined;
  return { ...result, diagnostic, reason: diagnostic?.message ?? result.stderr };
}

const SEND_REFUSED: Record<PilotSendRefusal, string> = {
  pilot_message_empty: "Écrivez un message au Pilote.",
  pilot_message_too_long: "Raccourcissez le message à 4 096 caractères au maximum.",
  pilot_message_control: "Retirez les caractères de contrôle du message.",
  pilot_message_command: "Saisissez les commandes qui commencent par / ou ! dans le terminal du Pilote.",
  pilot_message_reserved: "Le préfixe [forge] est réservé aux notifications de Forge.",
  pilot_message_markup: "Une partie du message ressemble à une balise. Pour une comparaison, ajoutez des espaces autour de < et >. Pour envoyer une balise, utilisez le terminal du Pilote.",
  pilot_conversation_changed: "La conversation du Pilote a changé. Relisez-la avant d’envoyer votre message.",
  pilot_conversation_invalid: "L’identifiant de conversation est invalide. Rouvrez la conversation du Pilote.",
  pilot_conversation_unavailable: "Mettez forge à jour sur ce poste et sur l’hôte pour envoyer un message à cette conversation.",
  pilot_deadline_unavailable: "Mettez forge à jour sur ce poste et sur l’hôte pour que le Pilote respecte le délai de la console.",
  pilot_busy: "Le Pilote est occupé. Réessayez dans un instant. Si le Pilote reste occupé, vérifiez sur l’hôte le PID indiqué dans agent-forge/api/pilot.lock/owner sous XDG_DATA_HOME (par défaut ~/.local/share).",
  pilot_lock_error: "Vérifiez le fichier owner et les permissions du verrou agent-forge/api/pilot.lock sur l’hôte (sous XDG_DATA_HOME, par défaut ~/.local/share).",
  pilot_send_timeout: "Le délai d’envoi a expiré avant la saisie du message. Réessayez dans un instant.",
  pilot_session_absent: "La session du Pilote est absente ou terminée. Ouvrez-la avant d’envoyer le message.",
  pilot_session_blocked: "Le Pilote attend une réponse dans son terminal. Répondez-y avant d’envoyer le message.",
  pilot_session_unavailable: "La session du Pilote ne peut pas recevoir ce message. Vérifiez son terminal.",
};

export async function sendPilot(forge: Forge, text: string, conversation?: string): Promise<void> {
  if (typeof text !== "string") throw new CommandError(SEND_REFUSED.pilot_message_empty, "pilot_message_empty");
  if (conversation !== undefined && !isConversationId(conversation)) {
    throw new CommandError(SEND_REFUSED.pilot_conversation_invalid, "pilot_conversation_invalid");
  }
  await act(forge, ["pilot", "send", ...(conversation === undefined ? [] : ["--conversation", conversation])], text, PILOT_SEND_TIMEOUT_MS);
}

function lastReason(reason: string): string {
  return reason.trimEnd().split("\n").at(-1)?.replace(/^(?:Error: )+/, "") ?? "";
}

function answerRefused(reason: string, key: string, n: string): boolean {
  const last = lastReason(reason);
  const connector = last.replace(/^adapter .+?: /, "");
  if ([`request ${n} is already answered`, `request not found: ${n}`, `ticket not found: ${key}`, 'unknown op "answerRequest"'].includes(connector)) return true;
  return [
    `${key}'s request ${n} is already answered`, `${key} has no request ${n}`,
    "answer is not a verb of the channel", "the answer is empty: nothing was sent",
    "answer: text must be a non-empty text", "the request on stdin is not valid JSON",
  ].includes(last) || /^(?:answer: text|the request) is longer than \d+ bytes$/.test(last)
    || /^the instruction is longer than \d+ bytes\.$/.test(last);
}

export async function answerTicket(forge: Forge, key: string, n: string, text: string): Promise<"accepted" | "exit-1" | "interrupted"> {
  const { code, timedOut, stdout, diagnostic, reason } = await run(forge, ["answer", key, n], text, WRITE_TIMEOUT_MS);
  if (timedOut) return "interrupted";
  if (code === 0) return "accepted";
  if (code === 127) throw new CommandError(UNREACHABLE);
  if (code !== 1) return "interrupted";
  // The reserved channel also exits 1 on adapter failures after storage.
  // Only a known pre-write refusal settles the answer without a read.
  const businessRefusal = (!diagnostic || diagnostic.code === "failed") && answerRefused(reason, key, n);
  if (stdout === "" && (diagnostic?.code === "usage" || businessRefusal)) {
    throw new CommandError(REFUSED);
  }
  return "exit-1";
}

/** One action of the operator: nothing is read back. */
export async function act(forge: Forge, args: ["pilot" | "retry" | "cancel", ...string[]], input?: string, timeout = WRITE_TIMEOUT_MS): Promise<void> {
  const result = await run(forge, args, input, timeout);
  const { code, timedOut, stdout, reason, diagnostic } = result;
  const pilot = args[0] === "pilot";
  const pilotSend = pilot && args[1] === "send";
  if (pilot && (!diagnostic || diagnostic.code === "unreachable") && pilotHostUnreachable({ ...result, stderr: reason })) {
    throw new CommandError(UNREACHABLE);
  }
  if (!timedOut && code === 127) throw new CommandError(UNREACHABLE);
  if (!timedOut && code === 0 && !(pilotSend && stdout !== "")) return;
  // Only a clean exit 1 is a refusal. An internal failure or a bad retry
  // receipt can follow a successful write, even when forge printed nothing.
  const last = lastReason(reason);
  const unreadableRetry = args[0] === "retry" && last.endsWith(" answered something unreadable to retry");
  if (timedOut || code !== 1 || stdout !== "" || last === "internal error" || unreadableRetry ||
      (diagnostic && diagnostic.code !== "usage" && diagnostic.code !== "failed")) {
    throw new CommandError(pilot ? "Vérifiez la conversation du Pilote avant de réessayer. Forge n’a pas confirmé l’envoi."
      : "Forge n’a pas confirmé l’action. Vérifiez le ticket avant de réessayer.", "outcome_unknown");
  }
  if (pilot) {
    const refusal = pilotSendRefusal(reason, pilotSend && args.includes("--conversation"), true);
    if (refusal && (pilotSend || refusal === "pilot_busy" || refusal === "pilot_lock_error" || refusal === "pilot_deadline_unavailable")) {
      throw new CommandError(SEND_REFUSED[refusal], refusal);
    }
  }
  throw new CommandError(REFUSED);
}

async function read(forge: Forge, args: string[], timeout = READ_TIMEOUT_MS, refusal: string | ((stderr: string) => CommandError) = REFUSED, readError?: (stderr: string) => CommandError): Promise<Record<string, unknown>> {
  const { code, stdout, reason, timedOut, diagnostic } = await run(forge, [...args, "--json"], undefined, timeout);
  if (timedOut) throw new CommandError("Le délai de lecture du runtime est dépassé.");
  if (diagnostic === UNREADABLE_DIAGNOSTIC) throw new CommandError(OUTDATED);
  if (code === 1) {
    if (diagnostic?.code === "version-mismatch") throw new CommandError(OUTDATED);
    if (diagnostic?.code === "internal") throw new CommandError("Forge a rencontré une erreur interne.");
    if (typeof refusal === "string") throw new CommandError(refusal);
    if (diagnostic && diagnostic.code !== "failed" && diagnostic.code !== "usage") throw new CommandError(REFUSED);
    throw refusal(reason);
  }
  if (code !== 0) {
    if (code === 2 && readError && (!diagnostic || diagnostic.code === "unreachable")) throw readError(reason);
    throw new CommandError(UNREACHABLE);
  }
  let value: unknown;
  try {
    value = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
  } catch {
    throw new CommandError(OUTDATED);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CommandError(OUTDATED);
  return value as Record<string, unknown>;
}

/** The same alias names the forge host and its local cache directory. */
export function isHostAlias(value: unknown): value is string {
  return typeof value === "string" && validHostName(value);
}

export async function projects(bin: string, names: Map<string, string>): Promise<Project[]> {
  // forge probes hosts in sequence, up to 20 seconds each. Allow two slow hosts plus overhead.
  const { hosts } = await read({ bin }, ["team", "summary"], INVENTORY_TIMEOUT_MS, "forge n’a pas pu lire la liste des hôtes installés.");
  if (!Array.isArray(hosts)) throw new CommandError(OUTDATED);
  return hosts.map((row) => {
    if (!isHostAlias(row?.host) || (row.error !== null && typeof row.error !== "string")) throw new CommandError(OUTDATED);
    return { host: row.host, name: names.get(row.host) ?? row.host, reachable: true, error: row.error ?? undefined };
  });
}

async function versioned(forge: Forge, args: string[], timeout = READ_TIMEOUT_MS): Promise<Record<string, unknown>> {
  const value = await read(forge, args, timeout);
  if (value.version !== 1) throw new CommandError(OUTDATED);
  return value;
}

export async function pilotMessages(forge: Forge & { host: string }): Promise<Results["pilot.messages"]> {
  const legacy = new CommandError("Cette version de forge permet de suivre le Pilote dans son terminal.", PILOT_MESSAGES_UNAVAILABLE);
  const raw = await read(forge, ["pilot", "messages", "--typed-only", "--checked-send"], READ_TIMEOUT_MS, stderr =>
    (lacksPilotMessages(stderr) || lacksPilotMessages(stderr.trimEnd().split("\n").at(-1) ?? "")) ? legacy : new CommandError(REFUSED), stderr =>
    pilotDiagnosticCode(stderr) === PILOT_SESSION_UNVERIFIED
      ? new CommandError("Forge n’a pas pu vérifier la conversation du Pilote. Consultez son terminal.", PILOT_SESSION_UNVERIFIED)
      : new CommandError(UNREACHABLE));
  if (legacyPilotConversation(raw)) throw legacy;
  const reply = pilotConversation(raw);
  if (!reply) throw new CommandError(OUTDATED);
  const { version, ...conversation } = reply;
  return { host: forge.host, ...conversation };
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

export async function pushBriefs(forge: Forge & { host: string }, folder: string, name?: string): Promise<Results["briefs.push"]> {
  const dir = briefFolder(folder);
  const set = briefName(name === undefined ? basename(dir).toLowerCase() : name);
  const args = ["briefs", "push", dir, ...(name === undefined ? [] : ["--name", set])];
  const deadline = performance.now() + BRIEF_PUSH_TIMEOUT_MS;
  const result = await run(forge, args, undefined, BRIEF_PUSH_TIMEOUT_MS);
  if (result.code !== 0 || result.timedOut) {
    const unknown = new CommandError("Forge n’a pas confirmé le dépôt. Vérifiez le jeu de briefs avant de réessayer.", "outcome_unknown");
    if (!result.timedOut && result.code === 127) throw new CommandError(UNREACHABLE);
    if (result.timedOut || result.code !== 1) throw unknown;
    if (result.diagnostic && result.diagnostic.code !== "failed") throw unknown;
    const reason = result.reason.split("\n").filter(line => !line.startsWith("pilot_notice_unconfirmed:")).join("\n").trimStart().replace(/^Error: /, "");
    if (!result.stdout && reason.startsWith("brief_push_refused:")) throw new CommandError(REFUSED);
    const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
    try { await listBriefs(forge, set, Math.min(READ_TIMEOUT_MS, remaining)); } catch { throw unknown; }
    // A previous deposit may have left a readable set under this name. Only the
    // post-acknowledgement receipt diagnostic establishes this push reached the host.
    if (!reason.startsWith("brief_receipt_failed:")) throw unknown;
  }
  const missed = /^pilot_notice_unconfirmed:/m.test(result.stderr);
  return { host: forge.host, set, ...(missed ? { pilotNotified: false as const } : {}) };
}

export async function listBriefs(forge: Forge & { host: string }, set?: string, timeout = READ_TIMEOUT_MS): Promise<Results["briefs.list"]> {
  if (set === undefined) throw new CommandError("Pour voir les fichiers, indiquez le nom du jeu. Retrouvez les jeux dans le terminal avec « forge briefs --host <hôte> ».", "brief_inventory_unavailable");
  const reply = await versioned(forge, ["briefs", "show", briefName(set)], timeout);
  if (reply.set !== set || !Array.isArray(reply.files)) throw new CommandError(OUTDATED);
  const files = reply.files.map(file => {
    if (!isBriefPath(file?.path) || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || typeof file.text !== "boolean") throw new CommandError(OUTDATED);
    return { path: file.path, bytes: file.bytes, text: file.text };
  });
  return { host: forge.host, set, files };
}

export async function tickets(forge: Forge & { host: string }): Promise<{ tickets: TicketLine[]; problems: string[] }> {
  const { tickets, problems } = await versioned(forge, ["tickets"]);
  if (!Array.isArray(tickets) || !Array.isArray(problems) || !problems.every((p) => typeof p === "string")) throw new CommandError(OUTDATED);
  return { tickets, problems: problems.filter((text) => text.trim()).map((text) => `${forge.host}: ${text}`) };
}

export async function ticket(forge: Forge, id: string): Promise<TicketWhole> {
  const whole = await versioned(forge, ["ticket", id]) as unknown as TicketWhole;
  if (!whole.ticket || !Array.isArray(whole.subtasks) || !Array.isArray(whole.requests) || !Array.isArray(whole.comments) || !whole.mission) throw new CommandError(OUTDATED);
  if (!whole.requests.every(r => r && typeof r.id === "string" && (r.answer === null || typeof r.answer === "string"))) throw new CommandError(OUTDATED);
  if (whole.ticket.id !== id) throw new CommandError("Le ticket reçu ne correspond pas au ticket demandé.");
  if (!whole.subtasks.every((s) => SUBTASK_STATUSES.includes(s.status) && (s.kind === "implementation" || s.kind === "fix"))) throw new CommandError(OUTDATED);
  if (!Array.isArray(whole.qa)) delete whole.qa;
  return whole;
}

/** The containers and their sessions. `forge team status --json` carries no version. */
export async function members(forge: Forge): Promise<Member[]> {
  const { members } = await read(forge, ["team", "status", "--quick"]);
  if (!Array.isArray(members)) throw new CommandError(OUTDATED);
  return members as Member[];
}

const TOOLS = ["claude", "codex", "opencode"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:@/[\]-]{0,99}$/;
const isProfile = (p: unknown): p is AgentProfile => typeof p === "object" && p !== null
  && TOOLS.includes((p as AgentProfile).agent)
  && ((p as AgentProfile).model === null || (typeof (p as AgentProfile).model === "string" && MODEL_NAME.test((p as AgentProfile).model!)))
  && ((p as AgentProfile).effort === null || EFFORTS.includes((p as AgentProfile).effort!));

/** `forge agents … --json`, checked: an answer of another shape is an older forge. */
function agentsOf(host: string, value: Record<string, unknown>): AgentsView {
  const settings = value.settings as { roles?: Record<string, unknown>; tickets?: Record<string, Record<string, unknown>> } | undefined;
  const credentials = value.credentials as Record<string, unknown> | undefined;
  const running = (value.running ?? {}) as Record<string, unknown>;
  if (!settings?.roles || !settings.tickets || !credentials) throw new CommandError(OUTDATED);
  const roles = {} as AgentsView["roles"];
  for (const role of ["pilot", "dev", "qa"] as const) {
    if (!isProfile(settings.roles[role])) throw new CommandError(OUTDATED);
    roles[role] = settings.roles[role] as AgentProfile;
  }
  const tickets: AgentsView["tickets"] = {};
  for (const [id, entry] of Object.entries(settings.tickets)) {
    if (!/^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/.test(id) || typeof entry !== "object" || entry === null) throw new CommandError(OUTDATED);
    tickets[id] = {};
    for (const role of ["dev", "qa"] as const) {
      if (entry[role] === undefined) continue;
      if (!isProfile(entry[role])) throw new CommandError(OUTDATED);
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

const AGENTS_REFUSED = (stderr: string) => {
  const last = stderr.trimEnd().split("\n").at(-1)?.replace(/^(?:Error: )+/, "") ?? "";
  // An older forge on this machine knows no `agents` command.
  if (last.includes("unknown command 'agents'")) return new CommandError("Mettez forge à jour sur ce poste et sur l’hôte pour régler les agents.");
  return new CommandError(last ? `Forge a refusé : ${last}` : REFUSED);
};

/** The settings, what runs and the models on offer (`forge agents models`: up to 20 s for Codex's and OpenCode's lists);
 * without the models, `forge agents`: the settings alone, at once. */
export async function readAgents(forge: Forge & { host: string }, models = true): Promise<AgentsView> {
  return agentsOf(forge.host, await versionedOr(forge, models ? ["agents", "models"] : ["agents"], AGENTS_REFUSED));
}

export async function setAgents(forge: Forge & { host: string }, target: string, profile: AgentProfile | null): Promise<AgentsView> {
  if (!/^(pilot|dev|qa|[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}(\/(dev|qa))?)$/.test(target)) throw new CommandError("Cible inconnue.");
  if (profile !== null && !isProfile(profile)) throw new CommandError("Réglage invalide.");
  const args = profile === null ? ["agents", "unset", target]
    : ["agents", "set", target, profile.agent, ...(profile.model ? ["--model", profile.model] : []), ...(profile.effort ? ["--effort", profile.effort] : [])];
  return agentsOf(forge.host, await versionedOr(forge, args, AGENTS_REFUSED));
}

async function versionedOr(forge: Forge, args: string[], refusal: (stderr: string) => CommandError): Promise<Record<string, unknown>> {
  const value = await read(forge, args, READ_TIMEOUT_MS, refusal);
  if (value.version !== 1) throw new CommandError(OUTDATED);
  return value;
}
