// `forge ticket <id> replace`, sur la machine de l'humain (T-56) : un ticket relu que forge a laissé où il était
// (la branche par défaut a avancé sans toucher ses fichiers, ou un examen a dit « rien à faire ») repasse sur le
// chemin d'avant : la pile est replacée sur sa base, puis la QA repart. Le verbe `ticket.replace` est réservé à
// l'humain ; le canal le refuse hors revue.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { said, sendRequest } from "../../services/host/answered.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> replace [--json] [--host <name>]";

export type ReplaceOptions = { host?: string; json?: boolean };

export async function cmdTicketReplace(ctx: Context, id: string | undefined, opts: ReplaceOptions = {}): Promise<number> {
  if (id === undefined || !isTicketId(id)) throw new ForgeError(USAGE);
  const host = await selectHost(ctx, opts.host);
  // Le geste relance la QA et la relecture : il demande, et un non (ou aucun terminal) ne fait rien. `--json` est
  // l'appel d'un programme : il n'a pas de terminal à qui demander, il envoie.
  if (!opts.json) {
    const yes = await ctx.prompt.confirm(`Replace the stack of ${id} on its base and run its QA and review again? Its QA and review start over.`);
    if (yes !== true) {
      ctx.out("Nothing replaced.");
      return 1;
    }
  }
  return sendRequest(ctx, host, "ticket.replace", { id }, { json: opts.json }, (r) => said("ticket.replace", r));
}
