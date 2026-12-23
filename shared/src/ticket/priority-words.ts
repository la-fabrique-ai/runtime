// Les priorités ont des mots (T-134) : 1 urgent, 2 high, 3 normal, 4 low ; 0 reste « none ». Les nombres restent dessous
// (les données du ticket, le protocole `ticket.priority`) : le mot n'est qu'un nom que l'humain lit et tape. L'écran de la
// console ne peut rien importer d'ici (un seul fichier, aucune valeur hors de son dossier) : il tient ses mots en français.

const WORDS = ["none", "urgent", "high", "normal", "low"] as const;
// Les mots français de la spec, acceptés à la frappe seulement.
const FRENCH: Record<string, number> = { aucune: 0, urgente: 1, haute: 2, normale: 3, basse: 4 };

// Le mot d'un nombre de 0 à 4 ; un autre nombre (un hôte plus récent) reste un nombre.
export const priorityWord = (priority: number): string => WORDS[priority] ?? String(priority);

// Un mot (anglais ou français) ou un nombre de 0 à 4 (pas « P2 » : refusé), insensible à la casse ; null quand ce n'est ni l'un ni l'autre.
export function parsePriority(raw: string): 0 | 1 | 2 | 3 | 4 | null {
  const s = raw.trim().toLowerCase();
  if (/^[0-4]$/.test(s)) return Number(s) as 0 | 1 | 2 | 3 | 4;
  const i = (WORDS as readonly string[]).indexOf(s);
  if (i >= 0) return i as 0 | 1 | 2 | 3 | 4;
  return (FRENCH[s] ?? null) as 0 | 1 | 2 | 3 | 4 | null;
}
