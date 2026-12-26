// T-181.3 : les captures d'un ticket, lues de l'hôte pour une commande de la ligne de commande (`forge fetch`, `forge ship`) : la liste
// du dernier dossier de la QA (le champ facultatif `captures` de `ticket.read`), puis chaque image par `capture.read`, mise au cache
// du poste (cache.ts : un nom tiré de l'identifiant que l'hôte a donné, jamais d'un texte d'agent). Rien ici ne lève pour une capture :
// un hôte ancien, une image qui ne vient pas, une lecture refusée sont un état que la commande dit, jamais une erreur qui l'arrête.
import { join } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { CapturesCache } from "./cache.ts";
import { decodeCapture, readCapturesField, syncCaptures } from "./sync.ts";
import { request } from "../host/answered.ts";
import { laptopDataDir } from "../install/paths.ts";
import type { LaptopHost } from "../host/state.ts";

/** Le cache de ce poste pour les commandes : un dossier par hôte (deux hôtes ont chacun un T-1). Le nom de l'hôte n'y entre que nettoyé. */
export function commandCapturesCache(host: LaptopHost): CapturesCache {
  return new CapturesCache(join(laptopDataDir(), "captures", host.name.replace(/[^A-Za-z0-9._-]/g, "_")));
}

/** Une capture du dernier dossier telle que les commandes la lisent : `path` est le fichier du cache, null quand l'image n'est pas venue. */
export type TicketCapture = { id: string; caption: string; subtask: string | null; path: string | null };
export type TicketCaptures =
  | { state: "shown"; items: TicketCapture[]; missing: number }
  // Aucune image : le dossier n'en a pas (la raison est dans le dossier de la QA), ou aucun tour n'en a gardé.
  | { state: "none" }
  // Rien n'a pu être lu : l'hôte ne lit pas les captures (un hôte d'avant), ne les rend pas lisibles, ou n'a pas répondu.
  | { state: "unread"; why: "old-host" | "unreadable" | "failed"; message?: string };

export async function readTicketCaptures(ctx: Context, host: LaptopHost, ticket: string, cache: CapturesCache, opts: { budgetMs?: number } = {}): Promise<TicketCaptures> {
  let reading: unknown;
  try {
    reading = (await request(ctx, host, "ticket.read", { id: ticket }))?.captures;
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    return { state: "unread", why: "failed", message: printableText(e.message) };
  }
  const read = readCapturesField(reading);
  if (read.state === "absent") return { state: "unread", why: "old-host" };
  if (read.state === "unreadable") return { state: "unread", why: "unreadable" };
  if (read.state === "null") { cache.forget(ticket); return { state: "none" }; }
  if (read.field.items.length === 0) { cache.keep(ticket, new Set()); return { state: "none" }; }
  const synced = await syncCaptures({
    cache, ticket, field: read.field, ...(opts.budgetMs === undefined ? {} : { budgetMs: opts.budgetMs }),
    fetchImage: async (capture) => {
      const got = await request(ctx, host, "capture.read", { id: ticket, capture });
      const image = got === null ? null : decodeCapture(got, capture);
      if (image === null) throw new Error("the host's answer is not the image that was asked for");
      return image;
    },
  });
  return { state: "shown", missing: synced.missing, items: synced.items.map((i) => ({ id: i.id, caption: i.caption, subtask: i.subtask, path: i.path })) };
}
