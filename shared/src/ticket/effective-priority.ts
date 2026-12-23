// La priorité effective d'un ticket (T-79) : pour la distribution, un ticket non terminé prend la
// priorité la plus urgente parmi la sienne et celles des tickets qui l'attendent, directement ou par
// une chaîne d'attentes, tant qu'ils l'attendent. La priorité 0 (aucune) ne compte que si rien
// d'autre ne compte. Rien n'est écrit : le calcul se refait à chaque tour, sur ce que les lectures
// portent déjà (`priority`, `dependsOn`, `status`).

import { priorityWord } from "./priority-words.ts";

export type PriorityInput = { id: string; status: string; priority: number; dependsOn?: string[] };

// `priority` : la priorité effective ; `for` : le ticket qui la donne, null quand c'est la propre
// priorité du ticket (égalité comprise : la sienne l'emporte).
export type EffectivePriority = { priority: number; for: string | null };

export type EffectivePriorities = {
  byId: Map<string, EffectivePriority>;
  // Les tickets pris dans une boucle d'attentes (refusée à la création, mais la base peut en tenir
  // une) : le calcul ne tourne pas sans fin (tickets vus marqués) ; ses membres se donnent leur
  // priorité entre eux, et l'orchestrateur le dit comme un problème.
  loops: string[][];
};

// 1 à 4, puis 0 : plus la clé est petite, plus c'est urgent.
export const urgency = (priority: number): number => (priority === 0 ? 5 : priority);

const over = (status: string): boolean => status === "done" || status === "cancelled";

export function effectivePriorities(tickets: PriorityInput[]): EffectivePriorities {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  // Qui attend qui : seuls comptent un ticket qui attend (non terminé) et un ticket attendu non `done`
  // (un ticket attendu annulé ne part jamais ; il ne reçoit rien non plus).
  const live = (t: PriorityInput | undefined): t is PriorityInput => t !== undefined && !over(t.status);
  const waiters = new Map<string, string[]>();
  for (const t of tickets) {
    if (!live(t)) continue;
    for (const on of t.dependsOn ?? []) {
      if (!live(byId.get(on))) continue;
      waiters.set(on, [...(waiters.get(on) ?? []), t.id]);
    }
  }

  const out = new Map<string, EffectivePriority>();
  for (const t of tickets) {
    if (!live(t)) continue;
    let best: EffectivePriority = { priority: t.priority, for: null };
    // Les tickets qui l'attendent, de proche en proche ; les tickets déjà vus ne sont pas revisités.
    const seen = new Set<string>([t.id]);
    const stack = [...(waiters.get(t.id) ?? [])];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const w = byId.get(id)!;
      if (urgency(w.priority) < urgency(best.priority)) best = { priority: w.priority, for: id };
      else if (urgency(w.priority) === urgency(best.priority) && best.for !== null && id < best.for) best = { priority: w.priority, for: id };
      stack.push(...(waiters.get(id) ?? []));
    }
    out.set(t.id, best);
  }

  // Les boucles : une recherche en profondeur le long de ce que chaque ticket attend, avec marques.
  const loops: string[][] = [];
  const state = new Map<string, 1 | 2>(); // 1 : sur le chemin, 2 : fini
  const path: string[] = [];
  const visit = (id: string): void => {
    state.set(id, 1);
    path.push(id);
    for (const on of byId.get(id)?.dependsOn ?? []) {
      if (!live(byId.get(on))) continue;
      const s = state.get(on);
      if (s === 1) loops.push(path.slice(path.indexOf(on)));
      else if (s === undefined) visit(on);
    }
    path.pop();
    state.set(id, 2);
  };
  for (const t of tickets) if (live(t) && !state.has(t.id)) visit(t.id);
  return { byId: out, loops };
}

// L'affichage (T-79.3) : la priorité effective de chaque ticket d'une lecture du poste (`status`), calculée
// par le même calcul que la distribution, sur ce que la lecture porte déjà (`priority`, `dependsOn`), sans
// champ de protocole. Une lecture filtrée (ou un ticket seul) ne montre pas ceux qui l'attendent : la priorité
// propre est alors ce qui s'affiche, jamais une priorité fausse. Rend seulement les tickets où elle diffère.
export function shownEffective(
  lines: { id: string; status: string; priority: number; dependsOn?: { id: string }[] }[],
): Map<string, EffectivePriority> {
  const { byId } = effectivePriorities(lines.map((t) => ({ id: t.id, status: t.status, priority: t.priority, dependsOn: (t.dependsOn ?? []).map((x) => x.id) })));
  const own = new Map(lines.map((t) => [t.id, t.priority]));
  return new Map([...byId].filter(([id, e]) => e.for !== null && e.priority !== own.get(id)));
}

// « urgent for T-70 » (le mot de la priorité, T-134) : ce qui s'ajoute à la priorité propre quand la priorité effective diffère ; `word` : « for » ou « pour ».
export const effectiveNote = (e: EffectivePriority, word = "for"): string => `${priorityWord(e.priority)} ${word} ${e.for}`;

// L'ordre de passage de la distribution, pour l'affichage : la priorité effective, puis le numéro (l'ordre du connecteur).
export function handOutOrder<T extends { id: string; priority: number }>(lines: T[], effective: Map<string, EffectivePriority>): T[] {
  const number = (t: { id: string }) => Number(t.id.replace(/\D+/g, "").replace(/^$/, "0"));
  const key = (t: T) => urgency(effective.get(t.id)?.priority ?? t.priority);
  return [...lines].sort((a, b) => key(a) - key(b) || number(a) - number(b));
}
