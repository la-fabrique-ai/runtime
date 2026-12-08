// La règle de l'orchestrateur : quelle sous-tâche lancer, sur quelle base.
// Fonctions pures, sans entrée-sortie.
import type { Subtask, Ticket } from "../tickets/model.ts";
import type { StackBranch } from "./missions.ts";

export class RuleError extends Error {}

// `branch` : la branche de la mission (celle de la sous-tâche corrigée pour un
// correctif) ; `rebase` quand la sous-tâche est `ready` avec la raison `rebase`.
export type Candidate = { ticket: Ticket; subtask: Subtask; base: string; kind: "dev" | "rebase"; branch: string };

// Une QA à faire : `top` est la sous-tâche du haut de la pile, `base` sa base,
// `stack` les branches de la pile de bas en haut, `subtasks` ses sous-tâches
// dans le même ordre.
// `subtasks` : la pile, par position ; `fixes` : les correctifs du ticket, par
// ordre de création (ce qu'ils demandent n'est jamais un défaut).
export type QaCandidate = {
  ticket: Ticket; top: Subtask; base: string; stack: StackBranch[]; subtasks: Subtask[]; fixes: Subtask[];
};

// Les sous-tâches vivantes : celles qui ne sont pas annulées. Une sous-tâche
// annulée sort de tout : sa pile, la sous-tâche active, la QA (décision 46).
export function live(subtasks: Subtask[]): Subtask[] {
  return subtasks.filter((s) => s.status !== "cancelled");
}

// Un ticket fini : toutes ses sous-tâches vivantes sont `done`, et au moins une.
export function finished(subtasks: Subtask[]): boolean {
  const l = live(subtasks);
  return l.length > 0 && l.every((s) => s.status === "done");
}

// La pile d'un dépôt : ses sous-tâches d'implémentation vivantes, par
// position. Un correctif partage la position de celle qu'il corrige : il n'y est pas.
// `merged` : les sous-tâches dont la PR est fusionnée, qui en sortent (décision 50).
export function stackOf(subtasks: Subtask[], repository: string, merged: Set<string> = new Set()): Subtask[] {
  return live(subtasks)
    .filter((s) => s.kind === "implementation" && s.repository === repository && !merged.has(s.id))
    .sort((a, b) => a.position - b.position);
}

// La sous-tâche d'implémentation qu'un correctif corrige, ou une RuleError.
function fixedBy(subtasks: Subtask[], fix: Subtask, merged: Set<string> = new Set()): Subtask {
  const fixed = subtasks.find((x) => x.id === fix.fixes && x.kind === "implementation");
  if (!fixed) throw new RuleError(`${fix.id} fixes ${fix.fixes ?? "nothing"}, which is not an implementation sub-task of the ticket`);
  if (fixed.status === "cancelled") throw new RuleError(`${fix.id} fixes ${fixed.id}, which is cancelled`);
  if (merged.has(fixed.id)) throw new RuleError(`${fix.id} fixes ${fixed.id}, whose pull request is merged: it needs a sub-task of its own`);
  return fixed;
}

// La branche d'une sous-tâche : celle de la sous-tâche corrigée pour un correctif.
export function branchOf(subtasks: Subtask[], s: Subtask, merged: Set<string> = new Set()): string {
  return s.kind === "fix" ? `agent/${fixedBy(subtasks, s, merged).id}` : `agent/${s.id}`;
}

// La sous-tâche active : le plus petit rang parmi les vivantes qui ne sont pas `done`.
export function activeSubtask(subtasks: Subtask[]): Subtask | null {
  let best: Subtask | null = null;
  for (const s of live(subtasks)) {
    if (s.status === "done") continue;
    if (best === null || s.rank < best.rank) best = s;
  }
  return best;
}

// La base de la branche d'une mission : la branche de la sous-tâche vivante la
// plus proche en dessous dans sa pile, ou celle du ticket quand il n'y en a
// aucune ; pour un correctif, la base de la sous-tâche qu'il corrige. Les
// positions gardent leurs trous : rien n'est renuméroté.
// Une sous-tâche fusionnée sort de la pile : la première qui ne l'est pas a la
// base du dépôt.
export function missionBase(ticket: Ticket, subtasks: Subtask[], s: Subtask, merged: Set<string> = new Set()): string {
  if (s.kind === "fix") return missionBase(ticket, subtasks, fixedBy(subtasks, s, merged), merged);
  const below = stackOf(subtasks, s.repository, merged).filter((x) => x.position < s.position).at(-1);
  // Une sous-tâche se pose sur celle d'en dessous une fois finie : un rang qui
  // passe avant la position la poserait sur un travail pas fini, que l'hôte
  // refuserait sans dire pourquoi (#190, point 13).
  if (below !== undefined && below.status !== "done") {
    throw new RuleError(`${s.id} comes before ${below.id} by its rank, but sits above it in the stack, and ${below.id} is not done: fix their ranks or positions`);
  }
  if (below !== undefined) return `agent/${below.id}`;
  const repo = ticket.repositories.find((r) => r.name === s.repository);
  if (!repo) throw new RuleError(`repository ${s.repository} is not declared on the ticket`);
  if (repo.base.startsWith("stack:")) throw new RuleError(`base ${repo.base} of ${s.repository} is a stack, not supported yet`);
  return `origin/${repo.base}`;
}

// Un candidat par ticket dont la sous-tâche active est `ready` et non tenue ;
// l'ordre d'entrée (priorité) est conservé, une erreur de règle devient un problème.
// Un ticket de `waiting` (une question attend l'humain) n'en donne aucun.
export function candidates(
  tickets: { ticket: Ticket; subtasks: Subtask[]; merged?: Set<string> }[],
  held: Set<string>,
  waiting: Set<string> = new Set(),
): { candidates: Candidate[]; problems: string[] } {
  const out: Candidate[] = [];
  const problems: string[] = [];
  for (const { ticket, subtasks, merged = new Set<string>() } of tickets) {
    if (waiting.has(ticket.id)) continue;
    if (subtasks.length > 0 && live(subtasks).length === 0) {
      problems.push(`${ticket.id}: every sub-task is cancelled: cancel the ticket or add sub-tasks`);
      continue;
    }
    const subtask = activeSubtask(subtasks);
    if (!subtask || subtask.status !== "ready" || held.has(subtask.id)) continue;
    try {
      out.push({
        ticket, subtask, base: missionBase(ticket, subtasks, subtask, merged),
        kind: subtask.reason === "rebase" ? "rebase" : "dev", branch: branchOf(subtasks, subtask, merged),
      });
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      problems.push(`${ticket.id}: ${e.message}`);
    }
  }
  return { candidates: out, problems };
}

// Une QA par ticket dont toutes les sous-tâches sont `done` et qui a au moins
// une sous-tâche d'implémentation ; l'ordre d'entrée (priorité) est conservé.
// Un ticket de plusieurs dépôts n'en a pas encore (partie 4).
export function qaCandidates(
  tickets: { ticket: Ticket; subtasks: Subtask[]; merged?: Set<string> }[],
): { candidates: QaCandidate[]; problems: string[] } {
  const out: QaCandidate[] = [];
  const problems: string[] = [];
  for (const { ticket, subtasks, merged = new Set<string>() } of tickets) {
    if (!finished(subtasks)) continue;
    if (ticket.repositories.length > 1) {
      problems.push(`${ticket.id}: several repositories: QA comes with part 4`);
      continue;
    }
    const repository = ticket.repositories[0]?.name;
    const stack = repository === undefined ? [] : stackOf(subtasks, repository, merged);
    if (stack.length === 0) continue;
    try {
      const top = stack[stack.length - 1]!;
      // Une branche posée sur l'origine se fusionne à l'essai par le haut de sa pile (décision 48).
      const branches = stack.map((s) => {
        const base = missionBase(ticket, subtasks, s, merged);
        return { repository: s.repository, branch: `agent/${s.id}`, base, top: base.startsWith("origin/") ? `agent/${top.id}` : null };
      });
      const fixes = live(subtasks).filter((s) => s.kind === "fix" && s.repository === repository).sort((a, b) => a.rank - b.rank);
      out.push({ ticket, top, base: branches[branches.length - 1]!.base, stack: branches, subtasks: stack, fixes });
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      problems.push(`${ticket.id}: ${e.message}`);
    }
  }
  return { candidates: out, problems };
}

// Les tickets à surveiller après leur QA (`human-review`, `pr-review`) : leurs
// piles, comme pour une QA, pour que l'hôte dise si l'une entre en conflit avec
// sa base (décision 48).
export function stacksToWatch(
  tickets: { ticket: Ticket; subtasks: Subtask[]; merged?: Set<string> }[],
): { candidates: QaCandidate[]; problems: string[] } {
  return qaCandidates(tickets);
}
