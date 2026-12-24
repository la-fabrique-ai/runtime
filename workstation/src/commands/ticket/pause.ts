// `forge ticket <id> pause` et `forge ticket <id> resume`, sur la machine de l'humain (T-145) : « ce ticket, pas maintenant ». La
// pause pose sur le ticket une marque (ton nom, l'heure) ; plus rien ne lui est distribué et ses missions en cours sont arrêtées
// sans rien perdre (60 secondes pour commiter) ; `resume` la lève. Lancer le ticket, ou le faire passer maintenant, la lève aussi.
// Ce n'est pas la pause d'un exécuteur (`forge team pause`). Un hôte sans la capacité `ticket.pause` répond par une phrase.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { hostHasVerb, readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { request } from "../../services/host/answered.ts";
import { remoteExec } from "../../services/host/remote.ts";
import { selectHost } from "../../services/host/state.ts";

export async function cmdTicketPause(ctx: Context, id: string | undefined, pause: boolean, opts: { host?: string } = {}): Promise<number> {
  const word = pause ? "pause" : "resume";
  if (id === undefined || !isTicketId(id)) throw new ForgeError(`forge ticket <id> ${word} [--host <name>]`);
  const host = await selectHost(ctx, opts.host);
  const hello = await readCapabilities(ctx, host);
  requireCapability(hello, "ticket.pause", "the pause of a ticket");
  // L'hôte qui annonce les verbes (T-151) : le protocole, comme les autres gestes ; sinon la commande de l'hôte, comme avant.
  const protocolVerb = pause ? "ticket.pause" : "ticket.resume";
  if (hostHasVerb(hello, protocolVerb)) {
    const data = await request(ctx, host, protocolVerb, { id });
    for (const w of (data as { warnings?: { message: string }[] } | null)?.warnings ?? []) ctx.err(`warning: ${printable(w.message)}`);
    say(ctx, id, pause, data as { already?: unknown; stopped?: unknown });
    return 0;
  }
  const verb = pause ? "pause-ticket" : "resume-ticket";
  const r = await remoteExec(ctx, host, ["forge-host", "team", verb, id]);
  if (r.code !== 0) throw new ForgeError(printable(r.stderr.trim()) || `forge-host team ${verb} ${id} failed: exit code ${r.code}`);
  let said: { already?: unknown; stopped?: unknown };
  try {
    said = JSON.parse(r.stdout.trim()) as typeof said;
  } catch {
    throw new ForgeError("the host answered something that is not a reading of the pause of a ticket");
  }
  say(ctx, id, pause, said);
  return 0;
}

function say(ctx: Context, id: string, pause: boolean, said: { already?: unknown; stopped?: unknown }): void {
  const stopped = Array.isArray(said.stopped) ? said.stopped.length : 0;
  if (said.already === true && stopped === 0) ctx.out(`${id} is already ${pause ? "paused" : "not paused"}.`);
  else if (pause) ctx.out(`${id} is paused${stopped > 0 ? `: ${stopped} mission${stopped === 1 ? " is" : "s are"} being stopped (60 seconds to commit, nothing is lost)` : ""}.`);
  else ctx.out(`${id} is resumed: it goes back to its rank.`);
}
