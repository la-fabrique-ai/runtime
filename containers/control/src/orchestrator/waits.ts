// Le lancement qui attend (T-12) : un ticket préparé (`dev`, ses sous-tâches créées) qui
// attend d'autres tickets ne reçoit aucun exécuteur tant qu'une attente n'est pas satisfaite.
// Satisfaite : le ticket attendu est `done` (ses pull requests fusionnées), rien d'autre.
// Le tour de l'orchestrateur s'en sert avant de chercher les candidats.
import type { Ticket } from "../../../../shared/src/ticket/model.ts";
import type { HostApi } from "./host-client.ts";

export type Waits =
  | { kind: "free" } // rien à attendre, ou tout est `done`
  | { kind: "waiting"; on: string[] } // des tickets attendus ne sont pas encore `done`
  | { kind: "cancelled"; on: string[] }; // un ticket attendu est annulé : arrêté, l'humain tranche

// Un ticket attendu qui n'existe plus n'est jamais `done` : l'attente reste non satisfaite.
export function waitsOf(ticket: Ticket, byId: Map<string, Ticket>): Waits {
  const on = ticket.dependsOn ?? [];
  const cancelled = on.filter((id) => byId.get(id)?.status === "cancelled");
  if (cancelled.length > 0) return { kind: "cancelled", on: cancelled };
  const open = on.filter((id) => byId.get(id)?.status !== "done");
  return open.length > 0 ? { kind: "waiting", on: open } : { kind: "free" };
}

// Le miroir de chaque dépôt du ticket doit avoir été rafraîchi (fetch réussi) après
// l'instant où l'orchestrateur a vu la dernière attente satisfaite : c'est ce qui
// garantit que `origin/<base>` contient les pull requests fusionnées. Un hôte qui ne dit
// pas l'instant de son dernier fetch ne le prouve pas : le ticket ne part pas.
// Rend la raison de l'attente, ou null quand le miroir est à jour.
export async function mirrorStale(ticket: Ticket, host: HostApi, since: number): Promise<string | null> {
  for (const r of ticket.repositories) {
    const b = await host.base(r.name, r.base);
    if (!b.present) return `${r.name}: ${r.base} is not in the origin mirror`;
    // Un dépôt poussé par la machine de l'humain : la date du dernier envoi reçu tient lieu de fetch
    // (un envoi n'écrit pas FETCH_HEAD). Avant le premier envoi, il n'y a rien à attendre de l'hôte.
    if (b.pushedAt !== undefined) {
      if (b.pushedAt === null || b.pushedAt < since) {
        return `${r.name}: your machine has not pushed its mirror since the tickets it waits for were merged: run forge sync from your machine`;
      }
      continue;
    }
    if (b.fetchedAt === undefined) return `${r.name}: the host does not say when its mirror was fetched: update forge on the host`;
    if (b.fetchedAt === null || b.fetchedAt < since) {
      return `${r.name}: its mirror was not fetched since the tickets it waits for were merged: run forge sync (or wait for the host to refresh it)`;
    }
  }
  return null;
}
