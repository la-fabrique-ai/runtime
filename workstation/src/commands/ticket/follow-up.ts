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

const USAGE = "forge ticket <id> follow-up accept|refuse [--proposal <id>] [--json] [--host <name>]";

// `proposal` : l'identifiant de la proposition que l'humain a lue (`forge ticket <id>` le donne). Sans terminal
// (script, --json), c'est lui qui lie le geste à ce qui a été lu.
export type FollowUpOptions = { host?: string; json?: boolean; proposal?: string };

export async function cmdTicketFollowUp(ctx: Context, id: string | undefined, what: string | undefined, opts: FollowUpOptions = {}): Promise<number> {
  if (id === undefined || !isTicketId(id) || (what !== "accept" && what !== "refuse")) throw new ForgeError(USAGE);
  const host = await selectHost(ctx, opts.host);
  const read = await request(ctx, host, "ticket.read", { id }, {});
  const f = read?.followUp ?? null;
  if (f === null) throw new ForgeError(`${id} has no follow-up proposal`);
  if (f.state !== "pending") throw new ForgeError(`${id}: the proposal is already ${f.state === "accepted" ? `accepted (${f.ticket ?? "?"})` : f.state === "withdrawn" ? "withdrawn by the QA (nothing was created)" : "refused"}`);
  // Ce que l'humain a lu : l'identifiant donné doit être celui de la proposition d'aujourd'hui, sinon une QA l'a
  // remplacée depuis (`stale`) et rien n'est décidé.
  if (opts.proposal !== undefined && opts.proposal !== f.comment) {
    throw new ForgeError(`stale: the proposal of ${id} is no longer ${printableText(opts.proposal)} (a QA replaced it); read it again with forge ticket ${id}. Nothing was decided.`);
  }
  // Accepter crée un ticket et refuser est définitif : les deux se lient à ce que l'humain a lu. Sans identifiant,
  // il lit la proposition ici et dit oui ; un non, ou aucun terminal, ne fait rien.
  if (opts.proposal === undefined) {
    const verb = what === "accept" ? "accepting" : "refusing";
    const done = what === "accept" ? "created" : "refused";
    if (opts.json) throw new ForgeError(`${verb} without a terminal needs the proposal you read: forge ticket ${id} follow-up ${what} --proposal ${printableText(f.comment)} (forge ticket ${id} shows it). Nothing was ${done}.`);
    for (const l of followUpLines(f, false)) ctx.out(printableText(l));
    const question = what === "accept"
      ? `Accept this proposal${f.addTo === null ? " and create the ticket" : ` and add the points to ${printableText(f.addTo)}${f.addToTitle == null ? "" : ` "${printableText(f.addToTitle)}"`}`}?`
      : "Refuse this proposal? The refusal is final: nothing is created, the points stay in the review report.";
    const yes = await ctx.prompt.confirm(question);
    if (yes === null) throw new ForgeError(`no terminal to ask: pass the proposal you read, forge ticket ${id} follow-up ${what} --proposal ${printableText(f.comment)}. Nothing was ${done}.`);
    if (yes !== true) {
      ctx.out(what === "accept" ? "Nothing created." : "Nothing refused.");
      return 1;
    }
  }
  if (what === "accept") {
    return sendRequest(ctx, host, "ticket.follow-up-accept", { id, proposal: f.comment }, { json: opts.json },
      (r) => `${id}: ${r.already === true ? "already accepted" : "accepted"}: ${f.addTo === null ? "ticket" : "points added to"} ${String(r.created)}.`);
  }
  return sendRequest(ctx, host, "ticket.follow-up-refuse", { id, proposal: f.comment }, { json: opts.json },
    () => `${id}: refused: nothing was created; the points stay in the review report.`);
}
