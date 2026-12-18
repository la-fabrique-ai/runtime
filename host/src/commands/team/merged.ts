// forge team merged <ticket> (hôte) : toutes les PR du ticket sont fusionnées, au canal réservé.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { humanClient, humanGesture, requireTicketId } from "../../workstation-api/control.ts";

export async function mergedCommand(ctx: Context, a: string | undefined): Promise<number> {
  return humanGesture(ctx, a, async (id) => ({ op: "merged", id }));
}

// forge team merge-ticket <ticket> [confirm] (hôte, T-72) : « ce ticket est fusionné », dans tout état où du code
// vit. Le canal réservé vérifie dans le dépôt de l'hôte que chaque branche est dans le socle, jamais sur la parole
// du poste. Sans `confirm`, une lecture : sa réponse (une ligne JSON) dit ce que le geste défait. Avec, il le fait.
// Un refus nomme la branche qui n'est pas dans le socle ; le message sort sur stderr, le code est celui du canal.
const MERGE_TICKET_MS = 100_000;

export async function mergeTicketCommand(ctx: Context, a: string | undefined, word: string | undefined): Promise<number> {
  const id = requireTicketId(a);
  if (word !== undefined && word !== "confirm") throw new ForgeError(`forge team merge-ticket takes a ticket and, to do it, confirm: forge team merge-ticket ${id} confirm`);
  const r = await humanClient(ctx, { op: "merge-ticket", id, ...(word === "confirm" ? { confirm: true } : {}) }, MERGE_TICKET_MS);
  if (r.code === 0) ctx.out(r.reply);
  return r.code;
}
