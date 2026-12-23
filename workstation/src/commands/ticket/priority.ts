// `forge ticket <id> priority <word|0-4>`, sur la machine de l'humain : change la priorité d'un ticket
// (verbe ticket.priority, avant done). Un mot (urgent, high, normal, low, none) ou le nombre dessous (1 à 4, 0 : aucune). Elle compte à
// la prochaine distribution : une mission en cours n'est pas retirée. Un adaptateur qui ne sait pas
// l'écrire fait refuser le geste par l'hôte, avec un message qui dit où la changer.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { parsePriority, priorityWord } from "../../../../shared/src/ticket/priority-words.ts";
import { sendRequest } from "../../services/host/answered.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> priority <urgent|high|normal|low|none | 0-4> [--json] [--host <name>]  (1 urgent, 4 low, 0 none)";

export type PriorityOptions = { host?: string; json?: boolean };

export async function cmdTicketPriority(ctx: Context, id: string | undefined, raw: string | undefined, opts: PriorityOptions = {}): Promise<number> {
  if (id === undefined || !isTicketId(id)) throw new ForgeError(USAGE);
  const priority = raw === undefined ? null : parsePriority(raw);
  if (priority === null) throw new ForgeError(`the priority is a word (urgent, high, normal, low, none) or a number from 0 to 4\n${USAGE}`);
  const host = await selectHost(ctx, opts.host);
  return sendRequest(ctx, host, "ticket.priority", { id, priority }, { json: opts.json },
    (r) => `${String(r.ticket)}: ${r.already === true ? "already at" : "priority"} ${priorityWord(priority)}${r.already === true ? "" : "; the next hand-out counts it, a mission under way keeps its executor"}.`);
}
