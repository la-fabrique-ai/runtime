// The human opens a ticket, starts a first meeting or sends a chat message.
// Only opening a ticket forwards the SSH agent to refresh the origin mirrors.
import { pickTicketOr2 } from "../laptop/pick-ticket.ts";
import { isBriefPath, isSetName } from "../briefs.ts";
import type { Context } from "../context.ts";
import { ForgeError } from "../context.ts";
import { loadConfig } from "../config.ts";
import { execAsAgentArgv } from "../incus.ts";
import { remoteAttach, remoteAttachForwarding, remoteExec } from "../laptop/remote.ts";
import { selectHost, type LaptopHost } from "../laptop/state.ts";
import { configPath } from "../paths.ts";
import { SessionStartUnconfirmed } from "../hc-session.ts";
import { ensurePilot, pilotRunning, PilotRefusal, tellPilot } from "../pilot.ts";
import { hostPilotDeadline, hostUptimeMs, pilotHostUnreachable, PILOT_CLOCK_FAILURE, remotePilotEnv } from "../pilot-deadline.ts";
import { pilotSendRefusal } from "../pilot-diagnostics.ts";
import { printableText } from "../printable.ts";
import { isConversationId, isConversationText } from "../pilot-transcript.ts";
import type { ProjectConfig } from "../project-config.ts";
import { CONTROL } from "../project.ts";
import { cloneDir } from "../project-provision.ts";
import { isTicketId } from "../tickets/model.ts";
import { refreshOriginMirror } from "./team.ts";

const USAGE = "usage: forge pilot [<ticket>] [--fresh [--bypass-permissions]] [--host <name>]";
// Le code d'un forge pilot sans ticket quand une session tourne déjà : la
// machine de dev propose alors les tickets.
export const PILOT_RUNNING = 3;

export type PilotOptions = { host?: string; fresh?: boolean; bypassPermissions?: boolean; brief?: string };

const freshArgs = (opts: PilotOptions): string[] =>
  opts.fresh ? ["--fresh", ...(opts.bypassPermissions ? ["--bypass-permissions"] : [])] : [];

// Un brief nommé par forge init : <jeu>/<chemin>, vérifié avant d'être tapé.
function briefArg(brief: string): string {
  const slash = brief.indexOf("/");
  if (slash < 0 || !isSetName(brief.slice(0, slash)) || !isBriefPath(brief.slice(slash + 1))) {
    throw new ForgeError(`${brief} is not a brief, such as product/first-brief.md`);
  }
  return brief;
}
const TICKET_MS = 15_000;

function ticketArg(args: string[]): string {
  const [id, ...rest] = args;
  if (!isTicketId(id) || rest.length > 0) throw new ForgeError(`a ticket id is required (such as T-3).\n${USAGE}`);
  return id;
}

// Forge init and both laptop openings pass the deadline in the host's boot clock.
export async function pilotStartupCommand(ctx: Context, host: LaptopHost, args: string[]): Promise<string[]> {
  const env = await remotePilotEnv(ctx, host, new ForgeError("The Pilot startup deadline expired. Try again in a moment."));
  return [...env, "forge", "pilot", ...args, ...(env.length ? ["--bounded-pilot"] : [])];
}

// Sur la machine de dev : la même commande sur l'hôte, l'agent SSH transmis
// (les miroirs se rafraîchissent avec la clé de l'humain).
// Sans ticket : la session du Pilote démarrée sur aucun, sans l'agent (aucun
// miroir n'est rafraîchi, aucune connexion vers GitHub) ; une session qui tourne
// déjà (code 3) fait proposer les tickets, comme avant.
export async function cmdPilotLaptop(ctx: Context, args: string[], opts: PilotOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  if (args.length === 0) {
    const argv = await pilotStartupCommand(ctx, host, [...freshArgs(opts),
      ...(opts.brief !== undefined ? ["--brief", briefArg(opts.brief)] : [])]);
    const code = await remoteAttach(ctx, host, argv);
    if (code === 255) { ctx.err(`${host.name} does not answer: ssh ${host.name} failed (exit code 255)`); return 2; }
    if (code !== PILOT_RUNNING) return code;
  }
  const id = args.length === 0
    ? await pickTicketOr2(ctx, host, { statuses: ["todo", "spec", "human-review"], verb: "open with the Pilot", usage: USAGE })
    : ticketArg(args);
  if (id === null) return 2;
  return remoteAttachForwarding(ctx, host, await pilotStartupCommand(ctx, host, [id, ...freshArgs(opts)]));
}

// The operator's chat draft crosses SSH on stdin. The transcript projects only
// ordinary prompts, with up to 4096 code points of text per message.
export async function cmdPilotSend(ctx: Context, side: "host" | "laptop", alias?: string, input?: string, conversation?: string): Promise<number> {
  if (conversation !== undefined && !isConversationId(conversation)) throw new PilotRefusal("pilot_conversation_invalid");
  if (input === undefined) {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > 4096 * 4) throw new PilotRefusal("pilot_message_too_long");
      chunks.push(chunk);
    }
    input = Buffer.concat(chunks).toString("utf8");
  }
  const trimmed = input.trimStart();
  if ([...input].length > 4096) throw new PilotRefusal("pilot_message_too_long");
  if (printableText(input) !== input) throw new PilotRefusal("pilot_message_control");
  if (!trimmed) throw new PilotRefusal("pilot_message_empty");
  if (/^[!/]/u.test(trimmed)) throw new PilotRefusal("pilot_message_command");
  if (trimmed.startsWith("[forge] ")) throw new PilotRefusal("pilot_message_reserved");
  if (!isConversationText(input)) throw new PilotRefusal("pilot_message_markup");

  if (side === "laptop") {
    const host = await selectHost(ctx, alias);
    const env = await remotePilotEnv(ctx, host, new PilotRefusal("pilot_send_timeout"));
    const r = await remoteExec(ctx, host, [...env, "forge", "pilot", "send", ...(conversation === undefined ? [] : ["--conversation", conversation]), ...(env.length ? ["--bounded-pilot"] : [])], input);
    if (r.code === 0 && r.stdout === "") return 0;
    if (env.length && pilotHostUnreachable(r)) {
      ctx.err(PILOT_CLOCK_FAILURE);
      return 2;
    }
    if (r.code === 1) {
      const code = pilotSendRefusal(r.stderr, conversation !== undefined && r.stdout === "", env.length > 0 && r.stdout === "");
      ctx.err(code ? new PilotRefusal(code).message : "The host refused the Pilot message. Check the Pilot terminal.");
      return 1;
    }
  } else {
    let delivery;
    try {
      const deadline = await hostPilotDeadline(ctx);
      delivery = await tellPilot(ctx, input, conversation, deadline);
    } catch (error) {
      if (!(error instanceof PilotRefusal)) throw error;
      ctx.err(error.message);
      return 1;
    }
    if (delivery === "told") return 0;
    if (delivery !== "unconfirmed") {
      const code = { changed: "pilot_conversation_changed", "not running": "pilot_session_absent", blocked: "pilot_session_blocked", "not told": "pilot_session_unavailable" } as const;
      ctx.err(new PilotRefusal(code[delivery]).message);
      return 1;
    }
  }
  ctx.err("Message delivery unconfirmed. Check the Pilot conversation.");
  return 2;
}

// Les clones du Pilote restent sinon au commit de leur création : chacun, en
// aiuser, va chercher son origine (le miroir que l'on vient de rafraîchir) et
// se place, détaché, sur origin/HEAD. Le Pilote ne commite pas dans ces clones.
// Un échec est un avertissement : le Pilote lit alors un code plus ancien.
const CLONE_MS = 60_000;
export async function refreshPilotClones(ctx: Context, repos: string[]): Promise<void> {
  for (const repo of repos) {
    const dir = cloneDir(repo);
    for (const args of [["fetch", "origin"], ["checkout", "--detach", "origin/HEAD"]]) {
      const r = await execAsAgentArgv(ctx, CONTROL, ["git", "-C", dir, ...args], { timeoutMs: CLONE_MS });
      if (r.timedOut || r.code !== 0) {
        const why = r.timedOut ? `timed out after ${CLONE_MS / 1000} s` : r.stderr.trim().split("\n")[0] || `exit code ${r.code}`;
        ctx.err(`WARNING: the Pilot's clone ${dir} was not brought up to date (git ${args[0]}: ${why}): it reads older code.`);
        break;
      }
    }
  }
}

// Only opening a ticket refreshes the mirrors using the human's SSH agent.
async function refreshForTicket(ctx: Context, id: string, project: ProjectConfig): Promise<void> {
  const r = await execAsAgentArgv(ctx, CONTROL, ["forge-team", "ticket", id, "--json"], { timeoutMs: TICKET_MS });
  if (r.timedOut || r.code !== 0) {
    const why = r.timedOut ? `no answer from the control container in ${TICKET_MS / 1000} s` : r.stderr.trim().split("\n")[0] || `exit code ${r.code}`;
    throw new ForgeError(`ticket ${id}: ${why}`);
  }
  // Décision 84 : un ticket préparé sur un écran, jusqu'à son lancement, ne s'ouvre
  // pas dans le terminal. Un contrôle d'avant le lot 4 ne dit aucune préparation.
  let phase: unknown = null;
  try {
    phase = (JSON.parse(r.stdout) as { preparation?: { phase?: unknown } | null }).preparation?.phase ?? null;
  } catch {
    throw new ForgeError(`ticket ${id}: the control container answered something that is not JSON`);
  }
  if (phase !== null && phase !== "launched") {
    throw new ForgeError(`${id} is prepared on a screen (phase ${typeof phase === "string" ? phase : "unknown"}): the ticket goes on there; ` +
      "the Pilot's terminal stays open in Herdr App to talk it over");
  }
  for (const repo of Object.keys(project.repositories)) await refreshOriginMirror(ctx, project, repo);
}

export async function cmdPilot(ctx: Context, args: string[], opts: PilotOptions): Promise<number> {
  const id = args.length ? ticketArg(args) : undefined;
  const brief = id === undefined && opts.brief !== undefined ? briefArg(opts.brief) : undefined;
  const expiresAt = await hostPilotDeadline(ctx);
  if (expiresAt !== undefined && hostUptimeMs() >= expiresAt) throw new ForgeError("The Pilot startup deadline expired. Try again in a moment.");
  const project = loadConfig(configPath()).project;
  if (project === null) throw new ForgeError(`no project in ${configPath()}: declare it from your machine with forge project.`);
  const onlyStart = !id && !brief && !opts.fresh;
  const alreadyRunning = () => {
    ctx.err("The Pilot's session is running: name a ticket (forge pilot <ticket>), or start a new session with --fresh.");
    return PILOT_RUNNING;
  };
  if (onlyStart && await pilotRunning(ctx, expiresAt)) return alreadyRunning();
  if (id) await refreshForTicket(ctx, id, project);
  await refreshPilotClones(ctx, Object.keys(project.repositories));
  let session;
  try {
    session = await ensurePilot(ctx, { fresh: opts.fresh, bypassPermissions: opts.bypassPermissions, expiresAt, confirmRunning: onlyStart });
  } catch (error) {
    if (!(error instanceof SessionStartUnconfirmed)) throw error;
    const retry = id ? "opening the ticket again" : "trying again";
    ctx.err(`The Pilot session may have been replaced. Check its terminal before ${retry}. ${error.message}`);
    return 2;
  }
  if (onlyStart && session === "running") return alreadyRunning();
  const notice = id ? `[forge] ticket ${id}: the human opens it with you`
    : brief ? `[forge] brief ${brief}: the human wrote what they want to build; read it and start with them` : undefined;
  if (notice !== undefined) {
    let delivery;
    try {
      delivery = await tellPilot(ctx, notice, undefined, expiresAt);
    } catch (error) {
      if (!(error instanceof PilotRefusal)) throw error;
      delivery = "not told";
    }
    if (delivery !== "told") {
      if (session === "running" && delivery !== "unconfirmed") throw new ForgeError(`could not confirm the Pilot session to receive the ${id ? "ticket" : "brief"}`);
      ctx.err(id ? "Ticket opening unconfirmed. Check the Pilot terminal before opening the ticket again."
        : "Brief delivery unconfirmed. Check the Pilot terminal before sending it again.");
      return 2;
    }
  }
  if (session === "started" && opts.bypassPermissions) {
    ctx.err("WARNING: the Pilot runs without permission checks (bypassPermissions) until its next restart; forge pilot --fresh puts it back in auto mode.");
  }
  if (id) ctx.out(`The Pilot is on ${id}: talk to it in its terminal (its Herdr App machine).`);
  else ctx.out(session === "started"
    ? "Started the Pilot's session: talk to it in its terminal (its Herdr App machine). To open a ticket with it: forge pilot <ticket>."
    : "The Pilot was told: talk to it in its terminal (its Herdr App machine).");
  return 0;
}
