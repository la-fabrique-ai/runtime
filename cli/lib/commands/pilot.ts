// forge pilot <ticket> [--fresh] : l'humain ouvre un ticket avec le Pilote
// (spec §6.8). Depuis la machine de dev, la commande passe à l'hôte avec
// l'agent SSH transmis ; sur l'hôte, elle rafraîchit les miroirs d'origine
// (décision 12), s'assure que la session du Pilote tourne, puis y tape une
// ligne qui nomme le ticket. C'est le geste de l'humain : la seule ligne, avec
// `forge notify`, que forge tape dans la session du Pilote (décision 31).
import { pickTicketOr2 } from "../laptop/pick-ticket.ts";
import { isBriefPath, isSetName } from "../briefs.ts";
import type { Context } from "../context.ts";
import { ForgeError } from "../context.ts";
import { loadConfig } from "../config.ts";
import { typeNotice } from "../hc-session.ts";
import { execAsAgentArgv } from "../incus.ts";
import { remoteAttach, remoteAttachForwarding } from "../laptop/remote.ts";
import { selectHost } from "../laptop/state.ts";
import { configPath } from "../paths.ts";
import { ensurePilot, pilotRunning } from "../pilot.ts";
import { CONTROL } from "../project.ts";
import { cloneDir } from "../project-provision.ts";
import { isTicketId } from "../tickets/model.ts";
import { refreshOriginMirror } from "./team.ts";

const USAGE = "usage: forge pilot [<ticket>] [--fresh] [--host <name>]";
// Le code d'un forge pilot sans ticket quand une session tourne déjà : la
// machine de dev propose alors les tickets.
export const PILOT_RUNNING = 3;

export type PilotOptions = { host?: string; fresh?: boolean; brief?: string };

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

// Sur la machine de dev : la même commande sur l'hôte, l'agent SSH transmis
// (les miroirs se rafraîchissent avec la clé de l'humain).
// Sans ticket : la session du Pilote démarrée sur aucun, sans l'agent (aucun
// miroir n'est rafraîchi, aucune connexion vers GitHub) ; une session qui tourne
// déjà (code 3) fait proposer les tickets, comme avant.
export async function cmdPilotLaptop(ctx: Context, args: string[], opts: PilotOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  if (args.length === 0) {
    const code = await remoteAttach(ctx, host, ["forge", "pilot", ...(opts.fresh ? ["--fresh"] : []),
      ...(opts.brief !== undefined ? ["--brief", briefArg(opts.brief)] : [])]);
    if (code === 255) { ctx.err(`${host.name} does not answer: ssh ${host.name} failed (exit code 255)`); return 2; }
    if (code !== PILOT_RUNNING) return code;
  }
  const id = args.length === 0
    ? await pickTicketOr2(ctx, host, { statuses: ["todo", "spec", "human-review"], verb: "open with the Pilot", usage: USAGE })
    : ticketArg(args);
  if (id === null) return 2;
  return remoteAttachForwarding(ctx, host, ["forge", "pilot", id, ...(opts.fresh ? ["--fresh"] : [])]);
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

// Sur l'hôte, dans cet ordre : le ticket existe (demandé au canal, en aiuser
// dans le contrôle), les miroirs, les clones du Pilote, sa session, la ligne.
export async function cmdPilot(ctx: Context, args: string[], opts: { fresh?: boolean; brief?: string }): Promise<number> {
  if (args.length === 0) return pilotOnNone(ctx, opts);
  const id = ticketArg(args);
  const p = loadConfig(configPath()).project;
  if (p === null) throw new ForgeError(`no project in ${configPath()}: declare "project" there first (see docs/project.md).`);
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
    throw new ForgeError(`${id} is prepared on a screen (phase ${typeof phase === "string" ? phase : "unknown"}): it goes on there, not in the Pilot's terminal; ` +
      "its terminal stays readable from Herdr App");
  }
  for (const repo of Object.keys(p.repositories)) await refreshOriginMirror(ctx, p, repo);
  await refreshPilotClones(ctx, Object.keys(p.repositories));
  await ensurePilot(ctx, { fresh: opts.fresh });
  await typeNotice(ctx, CONTROL, `[forge] ticket ${id}: the human opens it with you`);
  ctx.out(`The Pilot is on ${id}: talk to it in its terminal (its Herdr App machine).`);
  return 0;
}

// Sur l'hôte, sans ticket (forge init, première rencontre) : la session du
// Pilote démarrée sur aucun ticket, ses clones à jour depuis les miroirs (sans
// les rafraîchir : aucune connexion vers GitHub) ; avec --brief, une ligne qui
// nomme le brief que l'humain vient d'écrire. Une session qui tourne, sans
// --fresh ni brief, n'est pas touchée : code 3.
async function pilotOnNone(ctx: Context, opts: { fresh?: boolean; brief?: string }): Promise<number> {
  const brief = opts.brief === undefined ? undefined : briefArg(opts.brief);
  const p = loadConfig(configPath()).project;
  if (p === null) throw new ForgeError(`no project in ${configPath()}: declare it from your machine with forge project.`);
  if (!opts.fresh && brief === undefined && await pilotRunning(ctx)) {
    ctx.err("The Pilot's session is running: name a ticket (forge pilot <ticket>), or start a new session with --fresh.");
    return PILOT_RUNNING;
  }
  await refreshPilotClones(ctx, Object.keys(p.repositories));
  const started = await ensurePilot(ctx, { fresh: opts.fresh });
  if (brief !== undefined) {
    await typeNotice(ctx, CONTROL, `[forge] brief ${brief}: the human wrote what they want to build; read it and start with them`);
  }
  ctx.out(started === "started"
    ? "Started the Pilot's session: talk to it in its terminal (its Herdr App machine). To open a ticket with it: forge pilot <ticket>."
    : "The Pilot was told: talk to it in its terminal (its Herdr App machine).");
  return 0;
}
