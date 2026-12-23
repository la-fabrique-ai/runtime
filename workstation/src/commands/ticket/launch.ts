// `forge ticket <id> launch`, sur la machine de l'humain (T-133) : le troisième geste de la préparation. La spec et le
// plan sont approuvés (le ticket est « prêt ») ; lancer crée les sous-tâches et fait partir le développement. Le verbe
// `ticket.launch` est réservé à l'humain ; le canal le refuse tant que la spec et le plan en cours ne sont pas approuvés.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { said, sendRequest } from "../../services/host/answered.ts";
import { requireCapability, readCapabilities } from "../../services/host/capability.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> launch [--json] [--host <name>]";

export type LaunchOptions = { host?: string; json?: boolean };

export async function cmdTicketLaunch(ctx: Context, id: string | undefined, opts: LaunchOptions = {}): Promise<number> {
  if (id === undefined || !isTicketId(id)) throw new ForgeError(USAGE);
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "ticket.launch", "the gesture \"launch the ticket\"");
  // Lancer ne se défait pas : il demande, et un non (ou aucun terminal) ne fait rien. `--json` est l'appel d'un
  // programme : il n'a pas de terminal à qui demander, il envoie.
  if (!opts.json) {
    const yes = await ctx.prompt.confirm(`Launch ${id}? Its sub-tasks are created and the development starts; this cannot be undone.`);
    if (yes !== true) {
      ctx.out("Nothing launched.");
      return 1;
    }
  }
  return sendRequest(ctx, host, "ticket.launch", { id }, { json: opts.json }, (r) => said("ticket.launch", r));
}
