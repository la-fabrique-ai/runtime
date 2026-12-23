// « Faire passer maintenant » (T-134) : quels tickets passent devant tous les rangs de la file. Un ticket marqué (`pass`)
// non terminé y passe ; la marque vaut jusqu'à la fin du ticket (terminé ou annulé) ou jusqu'à un geste qui la retire.
// Les tickets qu'un ticket marqué attend, directement ou de proche en proche, passent devant lui pour l'ordre (il ne
// peut pas commencer sans eux) : ils n'ont pas la marque, et aucun geste n'interrompt une mission pour eux.
// Rien n'est écrit : le calcul se refait à chaque tour, sur ce que les lectures portent (`pass`, `dependsOn`, `status`).

export type PassInput = { id: string; status: string; dependsOn?: string[]; pass?: { at: string } };

// `at` : l'instant de la marque qui le fait passer (la plus ancienne, pour un ticket attendu par plusieurs marqués) ;
// `marked` : le ticket porte lui-même la marque (faux : il passe parce qu'un ticket marqué l'attend).
export type Passed = { at: string; marked: boolean };

const over = (status: string): boolean => status === "done" || status === "cancelled";

export function passedTickets(tickets: PassInput[]): Map<string, Passed> {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const out = new Map<string, Passed>();
  for (const t of tickets) if (t.pass !== undefined && !over(t.status)) out.set(t.id, { at: t.pass.at, marked: true });
  for (const t of [...tickets]) {
    const mark = out.get(t.id);
    if (mark === undefined || !mark.marked) continue;
    // Ce que ce ticket marqué attend, de proche en proche (un ticket vu n'est pas revisité : une boucle ne tourne pas sans fin).
    const seen = new Set<string>([t.id]);
    const stack = [...(t.dependsOn ?? [])];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const w = byId.get(id);
      if (w === undefined || over(w.status)) continue;
      const had = out.get(id);
      if (had === undefined) out.set(id, { at: mark.at, marked: false });
      else if (!had.marked && mark.at < had.at) out.set(id, { at: mark.at, marked: false });
      stack.push(...(w.dependsOn ?? []));
    }
  }
  return out;
}
