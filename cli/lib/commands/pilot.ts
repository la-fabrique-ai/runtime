// The human opens a ticket, starts a first meeting or sends a chat message.
// Only opening a ticket forwards the SSH agent to refresh the origin mirrors.
import { pickTicketOr2 } from "../laptop/pick-ticket.ts";
import type { Context } from "../context.ts";
import { ForgeError } from "../context.ts";
import { loadConfig } from "../config.ts";
import { remoteAttach, remoteAttachForwarding, remoteExec } from "../laptop/remote.ts";
import { selectHost, type LaptopHost } from "../laptop/state.ts";
import { configPath } from "../paths.ts";
import { PilotRefusal } from "../pilot.ts";
import { hostPilotDeadline, hostUptimeMs, pilotHostUnreachable, PILOT_CLOCK_FAILURE, remotePilotEnv } from "../pilot-deadline.ts";
import { exitOf, UNKNOWN_OUTCOMES } from "../laptop/answered.ts";
import { callHost } from "../laptop/rpc-client.ts";
import { printableText } from "../printable.ts";
import { isConversationId } from "../pilot-transcript.ts";
import { RpcError } from "../protocol/envelope.ts";
import { checkPilotMessage, isBriefName, openPilot, pilotSend } from "../rpc/pilot.ts";
import { isTicketId } from "../tickets/model.ts";

const USAGE = "usage: forge pilot [<ticket>] [--fresh [--bypass-permissions]] [--host <name>]";
// Le code d'un forge pilot sans ticket quand une session tourne déjà : la
// machine de dev propose alors les tickets.
export const PILOT_RUNNING = 3;

export type PilotOptions = { host?: string; fresh?: boolean; bypassPermissions?: boolean; brief?: string };

const freshArgs = (opts: PilotOptions): string[] =>
  opts.fresh ? ["--fresh", ...(opts.bypassPermissions ? ["--bypass-permissions"] : [])] : [];

// Un brief nommé par forge init : <jeu>/<chemin>, vérifié avant d'être tapé.
function briefArg(brief: string): string {
  if (!isBriefName(brief)) throw new ForgeError(`${brief} is not a brief, such as product/first-brief.md`);
  return brief;
}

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
  checkPilotMessage(input);

  if (side === "laptop") {
    // pilot.send, within its budget (300 s): the answer says whether the message left.
    const host = await selectHost(ctx, alias);
    const a = await callHost(ctx, host, "pilot.send", { text: input, ...(conversation === undefined ? {} : { conversation }) });
    if (a.ok) {
      for (const w of a.data.warnings ?? []) ctx.err(`warning: ${printableText(w.message)}`);
      ctx.out("The message was sent to the Pilot.");
      return 0;
    }
    ctx.err(sendOutcome(a.error.code, a.error.message));
    return exitOf(a);
  } else {
    // pilotSend (cli/lib/rpc/pilot.ts) ; ses refus écrits comme aujourd'hui, `code: phrase`.
    try {
      await pilotSend(ctx, { text: input, conversation }, await hostPilotDeadline(ctx));
      return 0;
    } catch (error) {
      if (!(error instanceof RpcError)) throw error;
      if (error.code !== "pilot-send-unconfirmed") {
        ctx.err(`${error.code.replaceAll("-", "_")}: ${error.message}`);
        return 1;
      }
    }
  }
  ctx.err("Message delivery unconfirmed. Check the Pilot conversation.");
  return 2;
}

// A refusal of pilot.send in one sentence: at the limit, whether the message left, did not, or is unknown.
export function sendOutcome(code: string, message: string): string {
  if (code === "pilot-send-timeout") return "The message was not sent: the Pilot did not take it in time. You can send it again.";
  if (UNKNOWN_OUTCOMES.includes(code)) {
    return "Whether the message reached the Pilot is unknown: read the conversation (forge pilot messages) before sending it again.";
  }
  return `${code.replaceAll("-", "_")}: ${printableText(message)}`;
}

export async function cmdPilot(ctx: Context, args: string[], opts: PilotOptions): Promise<number> {
  const id = args.length ? ticketArg(args) : undefined;
  const brief = id === undefined && opts.brief !== undefined ? briefArg(opts.brief) : undefined;
  const expiresAt = await hostPilotDeadline(ctx);
  if (expiresAt !== undefined && hostUptimeMs() >= expiresAt) throw new ForgeError("The Pilot startup deadline expired. Try again in a moment.");
  const project = loadConfig(configPath()).project;
  if (project === null) throw new ForgeError(`no project in ${configPath()}: declare it from your machine with forge project.`);
  // openPilot (cli/lib/rpc/pilot.ts) ; ses avertissements sur stderr, ses refus comme
  // aujourd'hui : une issue inconnue sort en 2, le reste est une ForgeError.
  let r;
  try {
    r = await openPilot(ctx, project, { id, brief, fresh: opts.fresh, bypassPermissions: opts.bypassPermissions }, expiresAt,
      (w) => ctx.err(`WARNING: ${w.message}`));
  } catch (error) {
    if (!(error instanceof RpcError)) throw error;
    if (error.code === "pilot-open-unconfirmed" || error.code === "pilot-start-unconfirmed") {
      ctx.err(error.message);
      return 2;
    }
    throw new ForgeError(error.message);
  }
  if (r.running) {
    ctx.err("The Pilot's session is running: name a ticket (forge pilot <ticket>), or start a new session with --fresh.");
    return PILOT_RUNNING;
  }
  const session = r.session;
  if (session === "started" && opts.bypassPermissions) {
    ctx.err("WARNING: the Pilot runs without permission checks (bypassPermissions) until its next restart; forge pilot --fresh puts it back in auto mode.");
  }
  if (id) ctx.out(`The Pilot is on ${id}: talk to it in its terminal (its Herdr App machine).`);
  else ctx.out(session === "started"
    ? "Started the Pilot's session: talk to it in its terminal (its Herdr App machine). To open a ticket with it: forge pilot <ticket>."
    : "The Pilot was told: talk to it in its terminal (its Herdr App machine).");
  return 0;
}
