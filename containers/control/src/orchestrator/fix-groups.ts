// Le regroupement des défauts d'une QA refusée (T-149) : un correctif par sous-tâche résolue, un seul pour
// les défauts sans sous-tâche. Le texte d'un défaut est un texte d'agent : copié tel quel, mis en retrait
// sous son numéro, jamais interprété. addFix et allDefects ne changent pas : ce module ne fait que
// grouper la liste d'allDefects et écrire le texte de chaque correctif, le même octet pour octet à chaque
// calcul (la reprise après un arrêt compare les textes).
import type { Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import type { QaDefect } from "../../../../shared/src/container-api/missions.ts";
import { fixTitle, resolveFixed } from "./fixes.ts";
import { quotedInstruction } from "../../../../shared/src/ticket/relaunch.ts";

// La première ligne d'un texte groupé ; la mission d'un développeur la reconnaît pour demander le compte rendu par numéro.
export const DEFECT_LIST_MARK = "Defects to fix";

// La borne d'un correctif, en octets de texte : bien en dessous des 65 536 de la mission, qui garde la place du
// ticket, des fichiers et des réponses. Au-delà, la liste se coupe en plusieurs correctifs de la même cible, chaque
// défaut entier dans un seul (un défaut seul fait 8 192 octets au plus).
export const FIX_TEXT_MAX = 32_768;

export type FixGroup = { target: Subtask | null; texts: string[] };

const bare = (t: string): string => t.replace(/\n+$/, "");

// Un défaut distinct : son texte (sauts de ligne finaux ôtés) et ses raisons, dans l'ordre où elles sont apparues.
type Entry = { text: string; reasons: string[] };

// Les défauts, groupés par la sous-tâche que addFix résout (un défaut sur un correctif suit l'implémentation qu'il
// corrige ; annulée ou inconnue : avec les transverses). Groupes dans l'ordre de première apparition ; défauts dans
// l'ordre d'entrée ; un texte identique à un autre du groupe n'est listé qu'une fois, ses raisons gardées ensemble.
export function groupDefects(subtasks: Subtask[], defects: QaDefect[]): { target: Subtask | null; entries: Entry[] }[] {
  const groups = new Map<string | null, { target: Subtask | null; entries: Entry[] }>();
  for (const d of defects) {
    const target = resolveFixed(subtasks, d.subtask);
    const key = target?.id ?? null;
    let g = groups.get(key);
    if (g === undefined) groups.set(key, g = { target, entries: [] });
    const text = bare(d.text);
    let e = g.entries.find((x) => x.text === text);
    if (e === undefined) g.entries.push(e = { text, reasons: [] });
    if (d.reason !== undefined && !e.reasons.includes(d.reason)) e.reasons.push(d.reason);
  }
  return [...groups.values()];
}

// Un défaut : son numéro (et ses raisons, s'il en a), puis son texte en retrait.
const renderEntry = (n: number, e: Entry): string =>
  `${n}.${e.reasons.length === 0 ? "" : ` [${e.reasons.join(", ")}]`}\n  ${e.text.replace(/\n/g, "\n  ")}\n`;

// Les correctifs à créer : un par groupe, ou plusieurs quand la liste dépasse la borne. Chacun : cible (null :
// au sommet de la pile), titre écrit par forge, texte. Les numéros se suivent d'un correctif à l'autre.
// `instruction` (T-155) : la consigne de l'humain qui relance un ticket, citée à la fin de chaque correctif comme sa parole.
export function fixesOf(ticket: Ticket, subtasks: Subtask[], defects: QaDefect[], instruction?: string): { fixes: string | null; title: string; text: string }[] {
  const out: { fixes: string | null; title: string; text: string }[] = [];
  for (const g of groupDefects(subtasks, defects)) {
    const parts: { from: number; entries: Entry[] }[] = [];
    let size = 0;
    g.entries.forEach((e, i) => {
      const n = Buffer.byteLength(renderEntry(i + 1, e));
      const last = parts.at(-1);
      if (last !== undefined && size + n <= FIX_TEXT_MAX) { last.entries.push(e); size += n; } else { parts.push({ from: i, entries: [e] }); size = n; }
    });
    parts.forEach((p, k) => {
      const many = p.entries.length > 1 ? `${p.entries.length} defects` : null;
      const part = parts.length > 1 ? `part ${k + 1} of ${parts.length}` : null;
      const tag = [many, part].filter((x) => x !== null).join(", ");
      const head = `${DEFECT_LIST_MARK}${part === null ? "" : ` (${part}; the other parts are other fixes of the same target)`}:`;
      out.push({
        fixes: g.target?.id ?? null,
        title: `${fixTitle(ticket, g.target)}${tag === "" ? "" : ` (${tag})`}`,
        text: `${head}\n\n${p.entries.map((e, i) => renderEntry(p.from + i + 1, e)).join("\n")}${instruction === undefined ? "" : `\n${quotedInstruction(instruction)}`}`,
      });
    });
  }
  return out;
}
