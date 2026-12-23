// `forge ticket <id> option <approve-spec|approve-plan|launch> <on|off>`, sur la machine de l'humain (T-133) : cocher ou
// décocher d'avance ce que l'humain laisse passer sans lui. Une option d'approbation vaut pour la version qui arrive,
// puis se décoche ; celle du lancement lance dès que la spec et le plan en cours sont approuvés. Le verbe
// `ticket.option` est réservé à l'humain : le Pilote et un exécuteur n'en ont aucun.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isTicketId, OPTION_NAMES, type OptionName } from "../../../../shared/src/ticket/model.ts";
import { said, sendRequest } from "../../services/host/answered.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = `forge ticket <id> option <${OPTION_NAMES.join("|")}> <on|off> [--json] [--host <name>]`;

export type OptionOptions = { host?: string; json?: boolean };

export async function cmdTicketOption(ctx: Context, id: string | undefined, name: string | undefined, state: string | undefined, opts: OptionOptions = {}): Promise<number> {
  if (id === undefined || !isTicketId(id) || name === undefined || !(OPTION_NAMES as readonly string[]).includes(name) || (state !== "on" && state !== "off")) {
    throw new ForgeError(USAGE);
  }
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "ticket.options", "the options of a ticket");
  const on = state === "on";
  return sendRequest(ctx, host, "ticket.option", { id, option: name as OptionName, on }, { json: opts.json },
    (r) => said("ticket.option", { ...r, option: name }));
}
