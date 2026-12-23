// Les tickets qu'un ticket attend (T-12) : ce qui se refuse à l'écriture, pour
// tout gestionnaire de tickets (la base Markdown comme un adaptateur : le canal
// le vérifie avant d'écrire, la base le vérifie aussi).
import { ConnectorError } from "./model.ts";
import type { Ticket } from "./model.ts";

// `next` : la liste voulue pour `id`. Sont refusés un ticket inconnu, lui-même,
// une boucle (directe ou par plusieurs tickets) et un ticket annulé, ce dernier
// seulement quand l'attente est nouvelle : en retirer une autre reste possible.
export function checkDependsOn(id: string, next: string[], tickets: Ticket[]): void {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const had = byId.get(id)?.dependsOn ?? [];
  for (const on of next) {
    if (on === id) throw new ConnectorError(`${id} cannot wait for itself`);
    const t = byId.get(on);
    if (t === undefined) throw new ConnectorError(`ticket not found: ${on}`);
    if (t.status === "cancelled" && !had.includes(on)) throw new ConnectorError(`${on} is cancelled: a ticket cannot wait for a cancelled ticket`);
  }
  // Une boucle : depuis chaque ticket attendu, en suivant ce que les tickets
  // attendent (la liste voulue pour `id`), on retrouve `id`.
  const edges = (t: string): string[] => (t === id ? next : (byId.get(t)?.dependsOn ?? []));
  for (const on of next) {
    const seen = new Set<string>();
    const stack = [on];
    while (stack.length > 0) {
      const t = stack.pop()!;
      if (seen.has(t)) continue;
      seen.add(t);
      for (const n of edges(t)) {
        if (n === id) throw new ConnectorError(`${id} cannot wait for ${on}: ${on} already waits for ${id}, directly or through other tickets`);
        stack.push(n);
      }
    }
  }
}

// Ce qu'un ticket attend, tel que les lectures le disent (`forge tickets`, `forge ticket`, l'état de
// l'hôte, la console) : chaque ticket attendu, son état, et s'il est satisfait (`done`, rien d'autre).
// Un ticket attendu qui n'existe plus n'est jamais satisfait (état `unknown`).
// `parked` (T-145) : le ticket attendu est en pause ; présent seulement quand il l'est, il dit pourquoi l'attente dure.
export type WaitLine = { id: string; status: string; satisfied: boolean; parked?: true };

export function waitLines(ticket: Ticket, byId: Map<string, Ticket>): WaitLine[] {
  return (ticket.dependsOn ?? []).map((id) => {
    const status = byId.get(id)?.status ?? "unknown";
    const parked = status !== "done" && byId.get(id)?.parked !== undefined;
    return { id, status, satisfied: status === "done", ...(parked ? { parked: true as const } : {}) };
  });
}

// Un ticket prêt mais retenu : préparé (`dev`), rien de confié ni de fini, et une attente pas
// satisfaite. Il n'a pas d'exécuteur et n'en attend pas : l'orchestrateur le lance à la dernière
// attente satisfaite. Se distingue d'un ticket `dev` qui attend un exécuteur.
export function isRetained(ticket: Ticket, waits: WaitLine[], begun: boolean): boolean {
  return ticket.status === "dev" && !begun && waits.some((w) => !w.satisfied);
}
