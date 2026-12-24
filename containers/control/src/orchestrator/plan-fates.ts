// Le sort des sous-tâches dans une version du plan d'un ticket parti (T-146). Le Pilote propose, avec la nouvelle version, ce
// que devient chaque sous-tâche ; seule l'approbation de l'humain, sur cette version, l'applique (`channel.ts`, `approve`).
// Ce fichier ne lit ni n'écrit rien : il dit si la liste est recevable et ce qu'elle ferait.
//
// La forme : chaque item du plan est une sous-tâche. Un item qui porte `subtask` et `fate` parle d'une sous-tâche du ticket
// (`keep` : gardée ; `redo` : refaite avec le texte de l'item ; `remove` : retirée) ; un item sans les deux est neuf.
// Les sous-tâches du ticket viennent d'abord, dans l'ordre de leur pile ; les neuves se posent par-dessus, dans l'ordre de la liste.
import type { SplitItem, Subtask } from "../../../../shared/src/ticket/model.ts";

export class FatesError extends Error {}

export type FatePlan = {
  // Les sous-tâches vivantes (sans leurs correctifs) et le sort que la version leur donne.
  kept: Subtask[];
  redone: { subtask: Subtask; item: SplitItem }[];
  removed: Subtask[];
  // Les sous-tâches neuves, dans l'ordre de la liste.
  added: SplitItem[];
};

// Les sous-tâches d'implémentation encore vivantes : celles dont la version doit dire le sort.
export const livingImplementation = (subtasks: Subtask[]): Subtask[] =>
  subtasks.filter((s) => s.kind === "implementation" && s.status !== "cancelled").sort((a, b) => a.rank - b.rank);

// Vérifie la liste contre les sous-tâches du ticket (`merged` : celles dont la pull request est notée fusionnée, qui ne se refont
// ni ne se retirent). Lève `FatesError` avec la raison, avant tout changement.
export function fatesOf(items: SplitItem[], subtasks: Subtask[], merged: Set<string>): FatePlan {
  const living = livingImplementation(subtasks);
  const seen = new Set<string>();
  const plan: FatePlan = { kept: [], redone: [], removed: [], added: [] };
  let lastRank = 0;
  let firstNew: number | null = null;
  items.forEach((it, i) => {
    const at = `sub-task ${i + 1}`;
    if (it.subtask === undefined) {
      firstNew ??= i + 1;
      plan.added.push(it);
      return;
    }
    if (firstNew !== null) throw new FatesError(`${at} (${it.subtask}) comes after a new sub-task: the new ones go on top of the stack, after every sub-task of the ticket`);
    const s = living.find((x) => x.id === it.subtask);
    if (s === undefined) throw new FatesError(`${at} names ${it.subtask}, which is not a live sub-task of the ticket (cancelled ones are not named)`);
    if (seen.has(s.id)) throw new FatesError(`${s.id} is named twice`);
    seen.add(s.id);
    if (s.repository !== it.repository) throw new FatesError(`${at}: ${s.id} is in ${s.repository}, not in ${it.repository}`);
    if (s.rank < lastRank) throw new FatesError(`${at}: ${s.id} is out of the order of the stack (the order of the sub-tasks does not change)`);
    lastRank = s.rank;
    if (it.fate !== "keep" && merged.has(s.id)) throw new FatesError(`${s.id} is merged: it is kept, never redone or removed`);
    if (it.fate === "keep") plan.kept.push(s);
    else if (it.fate === "redo") plan.redone.push({ subtask: s, item: it });
    else plan.removed.push(s);
  });
  const missing = living.filter((s) => !seen.has(s.id));
  if (missing.length > 0) {
    throw new FatesError(`the version does not say the fate of ${missing.map((s) => s.id).join(", ")}: every live sub-task is kept, redone or removed (keep, redo, remove)`);
  }
  if (plan.kept.length + plan.redone.length + plan.added.length === 0) {
    throw new FatesError("the version would remove every sub-task: cancel the ticket instead");
  }
  return plan;
}

// Les sous-tâches vivantes posées sur `s` dans son dépôt, que la version ne retire pas : ce qu'une sous-tâche jetée entraînerait.
export const stackedOn = (s: Subtask, subtasks: Subtask[], removed: Subtask[]): Subtask[] =>
  livingImplementation(subtasks).filter((x) => x.repository === s.repository && x.position > s.position && !removed.some((r) => r.id === x.id));

// Ce que l'approbation change de la pile : refaite, retirée, ou ajoutée repasse le ticket par une QA entière.
export const changesStack = (p: FatePlan): boolean => p.redone.length > 0 || p.removed.length > 0 || p.added.length > 0;

// Le même sort, relu sans rien vérifier, pour un geste rejoué : la version est approuvée (elle l'a été après sa vérification), et
// des sous-tâches qu'une première passe a déjà annulées y sont nommées.
export function replayPlan(items: SplitItem[], subtasks: Subtask[]): FatePlan {
  const plan: FatePlan = { kept: [], redone: [], removed: [], added: [] };
  for (const it of items) {
    const s = it.subtask === undefined ? undefined : subtasks.find((x) => x.id === it.subtask);
    if (s === undefined) plan.added.push(it);
    else if (it.fate === "keep") plan.kept.push(s);
    else if (it.fate === "redo") plan.redone.push({ subtask: s, item: it });
    else plan.removed.push(s);
  }
  return plan;
}
