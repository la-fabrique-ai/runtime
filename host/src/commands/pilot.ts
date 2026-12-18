// The host's forge pilot: opens a ticket with the Pilot, or starts its session on none. The
// workstation's forge pilot runs it over SSH (commands/pilot.ts); each checks its own argv.
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { loadConfig } from "../services/config/config.ts";
import { isBriefName } from "../../../shared/src/workstation-api/briefs-archive.ts";
import { configPath } from "../services/config/paths.ts";
import { hostPilotDeadline, hostUptimeMs } from "../services/sessions/pilot-deadline.ts";
import { PILOT_RUNNING, PILOT_WORKING } from "../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import { openPilot } from "../workstation-api/pilot.ts";
import { isTicketId } from "../../../shared/src/ticket/model.ts";

const USAGE = "usage: forge pilot [<ticket>] [--fresh [--yes] [--bypass-permissions]] [--host <name>]";

export type PilotOptions = { host?: string; fresh?: boolean; yes?: boolean; bypassPermissions?: boolean; brief?: string };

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

export async function cmdPilot(ctx: Context, args: string[], opts: PilotOptions): Promise<number> {
  const id = args.length ? ticketArg(args) : undefined;
  const brief = id === undefined && opts.brief !== undefined ? briefArg(opts.brief) : undefined;
  const expiresAt = await hostPilotDeadline(ctx);
  if (expiresAt !== undefined && hostUptimeMs() >= expiresAt) throw new ForgeError("The Pilot startup deadline expired. Try again in a moment.");
  const project = loadConfig(configPath()).project;
  if (project === null) throw new ForgeError(`no project in ${configPath()}: declare it from your machine with forge project.`);
  // openPilot (host/src/workstation-api/pilot.ts) ; ses avertissements sur stderr, ses refus comme
  // aujourd'hui : une issue inconnue sort en 2, le reste est une ForgeError.
  let r;
  try {
    r = await openPilot(ctx, project, { id, brief, fresh: opts.fresh, cut: opts.yes, bypassPermissions: opts.bypassPermissions }, expiresAt,
      (w) => ctx.err(`WARNING: ${w.message}`));
  } catch (error) {
    if (!(error instanceof RpcError)) throw error;
    if (error.code === "pilot-open-unconfirmed" || error.code === "pilot-start-unconfirmed") {
      ctx.err(error.message);
      return 2;
    }
    throw new ForgeError(error.message);
  }
  if (r.running && r.working) {
    // Rien n'est coupé : la commande dit ce qu'un « clear » coupe, la station demande, `--yes` répond oui.
    ctx.out(`The Pilot is working. A new session would cut its conversation in progress, even a half-done exchange or preparation (what it knows of a ticket is in the ticket; a message waiting for it is kept for the new session). Nothing was done: run it again with --yes to cut.`);
    return PILOT_WORKING;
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
