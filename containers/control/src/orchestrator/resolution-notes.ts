// Les notes de règlement d'une sous-tâche de résolution (T-154), sans dépendance : replacement-qa.ts les lit sans tirer le tour.

// La note de l'orchestrateur sur la sous-tâche de résolution, une fois réglée : sa première ligne fait foi, la deuxième dit les commits par-dessus.
export const settledText = (resolution: string, replaced: string, onTop: number): string =>
  `[forge resolution] ${resolution} settled: the replacement of ${replaced} is recorded\nOn top: ${onTop}\n`;
const SETTLED = /^\[forge resolution\] (\S+) settled: /;
// Les sous-tâches de résolution réglées depuis l'index `after` des commentaires, avec leurs commits par-dessus.
export function settledSince(comments: { author: string; kind: string; text: string }[], after: number): Map<string, number> {
  const out = new Map<string, number>();
  comments.forEach((c, i) => {
    if (i <= after || c.author !== "orchestrator" || c.kind !== "note") return;
    const m = SETTLED.exec(c.text.split("\n", 1)[0] ?? "");
    const n = /^On top: (\d+)$/m.exec(c.text)?.[1];
    if (m !== null && n !== undefined) out.set(m[1]!, Number(n));
  });
  return out;
}

