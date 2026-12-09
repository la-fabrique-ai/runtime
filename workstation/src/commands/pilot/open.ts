// The human opens a ticket or starts a first meeting (a chat message is pilot/send.ts).
// Only opening a ticket forwards the SSH agent to refresh the origin mirrors.
import { pickTicketOr2 } from "../../ui/pick-ticket.ts";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { remoteAttach, remoteAttachForwarding } from "../../services/host/remote.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { PILOT_RUNNING } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { remotePilotEnv } from "../../services/host/pilot-deadline.ts";
import { isBriefName } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";

const USAGE = "usage: forge pilot [<ticket>] [--fresh [--bypass-permissions]] [--host <name>]";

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
  return [...env, "forge-host", "pilot", ...args, ...(env.length ? ["--bounded-pilot"] : [])];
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

