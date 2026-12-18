// The human opens a ticket or starts a first meeting (a chat message is pilot/send.ts).
// Opening a ticket first brings the origin mirrors up to date: this machine pushes the ones it can (level 2,
// no agent), and the SSH agent is forwarded only when a repository has no other way (level 3).
import { pickTicketOr2 } from "../../ui/pick-ticket.ts";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { remoteAttach, remoteAttachForwarding } from "../../services/host/remote.ts";
import { prepareMirrors, staleMessage } from "../../services/git/mirror-levels.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { askBeforeCut } from "./cut.ts";
import { PILOT_RUNNING } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { remotePilotEnv } from "../../services/host/pilot-deadline.ts";
import { isBriefName } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";

const USAGE = "usage: forge pilot [<ticket>] [--fresh [--yes] [--bypass-permissions]] [--host <name>]";

export type PilotOptions = { host?: string; fresh?: boolean; yes?: boolean; bypassPermissions?: boolean; brief?: string };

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

// Sur la machine de dev : la même commande sur l'hôte, après avoir poussé ce que cette machine peut pousser
// (niveau 2). L'agent SSH n'est transmis que s'il reste un dépôt sans autre voie ; un dépôt en retard est un
// avertissement, jamais un refus.
// Sans ticket : la session du Pilote démarrée sur aucun, sans l'agent (aucun
// miroir n'est rafraîchi, aucune connexion vers GitHub) ; une session qui tourne
// déjà (code 3) fait proposer les tickets, comme avant.
export async function cmdPilotLaptop(ctx: Context, args: string[], opts: PilotOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  if (args.length === 0) {
    const brief = opts.brief !== undefined ? ["--brief", briefArg(opts.brief)] : [];
    const attach = async (extra: string[]) => remoteAttach(ctx, host, await pilotStartupCommand(ctx, host, [...freshArgs(opts), ...extra, ...brief]));
    const code = opts.fresh ? await askBeforeCut(ctx, opts.yes, attach) : await attach([]);
    if (code === 255) { ctx.err(`${host.name} does not answer: ssh ${host.name} failed (exit code 255)`); return 2; }
    if (code !== PILOT_RUNNING) return code;
  }
  const id = args.length === 0
    ? await pickTicketOr2(ctx, host, { statuses: ["todo", "spec", "human-review"], verb: "open with the Pilot", usage: USAGE })
    : ticketArg(args);
  if (id === null) return 2;
  // A cloud host never gets the agent, and the Pilot does not open there (out of the ticket's scope).
  if (host.kind === "cloud") throw new ForgeError(`${host.name} is a cloud host: it never gets your SSH agent, so the Pilot does not open on it.`);
  // The bounded clock probe comes first: an unreachable host exits there, before any other SSH command
  // (the mirror preparation reads the declared repositories). The deadline is sampled again after the pushes,
  // which may take a while and must not eat the budget the host sees.
  await pilotStartupCommand(ctx, host, []);
  const prepared = await prepareMirrors(ctx, host);
  for (const l of prepared.late) ctx.err(`WARNING: ${staleMessage(l)}`);
  const open = async (extra: string[]) => {
    const argv = await pilotStartupCommand(ctx, host, [id, ...freshArgs(opts), ...extra]);
    return prepared.needAgent ? remoteAttachForwarding(ctx, host, argv) : remoteAttach(ctx, host, argv);
  };
  return opts.fresh ? askBeforeCut(ctx, opts.yes, open) : open([]);
}

