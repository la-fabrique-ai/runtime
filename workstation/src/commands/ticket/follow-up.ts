// `forge ticket <id> follow-up accept|refuse`, sur la machine de l'humain (T-52) : la QA propose un ticket
// de suite pour les points mineurs qu'elle ne retient pas ; rien n'est créé sans ce geste. `accept` crée le
// ticket (qui part du ticket d'origine) ou ajoute les points au ticket pas commencé que la proposition
// nomme ; `refuse` ne crée rien, et les points restent lisibles dans le rapport. La proposition ne se modifie
// pas ici ni dans la console (qui, comme la CLI, l'accepte ou la refuse seulement) : `forge call
// ticket.follow-up-accept --params-file` porte les champs que l'humain change avant d'accepter.
// Le commentaire vu est envoyé avec le geste : une proposition remplacée entre-temps est refusée (`stale`).
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { followUpLines } from "../../../../shared/src/ticket/follow-up.ts";
import { request, sendRequest } from "../../services/host/answered.ts";
import { selectHost } from "../../services/host/state.ts";

const USAGE = "forge ticket <id> follow-up accept|refuse [--json] [--host <name>]";

export type FollowUpOptions = { host?: string; json?: boolean };

export async function cmdTicketFollowUp(ctx: Context, id: string | undefined, what: string | undefined, opts: FollowUpOptions = {}): Promise<number> {
  if (id === undefined || !isTicketId(id) || (what !== "accept" && what !== "refuse")) throw new ForgeError(USAGE);
  const host = await selectHost(ctx, opts.host);
  const read = await request(ctx, host, "ticket.read", { id }, {});
  const f = read?.followUp ?? null;
  if (f === null) throw new ForgeError(`${id} has no follow-up proposal`);
  if (f.state !== "pending") throw new ForgeError(`${id}: the proposal is already ${f.state === "accepted" ? `accepted (${f.ticket ?? "?"})` : "refused"}`);
  if (what === "accept") {
    // Ce que l'humain accepte, avant le geste : titre, base, priorité et points (chaque texte sur une ligne).
    if (!opts.json) for (const l of followUpLines(f, false)) ctx.out(printableText(l));
    return sendRequest(ctx, host, "ticket.follow-up-accept", { id, proposal: f.comment }, { json: opts.json },
      (r) => `${id}: ${r.already === true ? "already accepted" : "accepted"}: ${f.addTo === null ? "ticket" : "points added to"} ${String(r.created)}.`);
  }
  return sendRequest(ctx, host, "ticket.follow-up-refuse", { id, proposal: f.comment }, { json: opts.json },
    () => `${id}: refused: nothing was created; the points stay in the review report.`);
}
