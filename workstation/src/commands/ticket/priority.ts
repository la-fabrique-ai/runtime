// `forge ticket <id> priority <0-4>`, sur la machine de l'humain : change la priorité d'un ticket
// (verbe ticket.priority, avant done). 0 : aucune ; 1 : la plus urgente, 4 : la moins. Elle compte à
// la prochaine distribution : une mission en cours n'est pas retirée. Un adaptateur qui ne sait pas
// l'écrire fait refuser le geste par l'hôte, avec un message qui dit où la changer.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { sendRequest } from "../../services/host/answered.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> priority <0-4> [--json] [--host <name>]  (0: none, 1: the most urgent, 4: the least)";

export type PriorityOptions = { host?: string; json?: boolean };

export async function cmdTicketPriority(ctx: Context, id: string | undefined, raw: string | undefined, opts: PriorityOptions = {}): Promise<number> {
  if (id === undefined || !isTicketId(id)) throw new ForgeError(USAGE);
  if (raw === undefined || !/^[0-4]$/.test(raw)) throw new ForgeError(`the priority is a number from 0 to 4\n${USAGE}`);
  const host = await selectHost(ctx, opts.host);
  return sendRequest(ctx, host, "ticket.priority", { id, priority: Number(raw) }, { json: opts.json },
    (r) => `${String(r.ticket)}: ${r.already === true ? "already at" : "priority"} ${raw}${r.already === true ? "" : "; the next hand-out counts it, a mission under way keeps its executor"}.`);
}
