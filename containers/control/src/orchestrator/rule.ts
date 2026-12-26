// La règle de l'orchestrateur : quelle sous-tâche lancer, sur quelle base.
// Fonctions pures, sans entrée-sortie.
import { urgency, type EffectivePriority } from "../../../../shared/src/ticket/effective-priority.ts";
import type { Passed } from "../../../../shared/src/ticket/pass.ts";
import { live, stackOf, type Request, type Subtask, type Ticket } from "../../../../shared/src/ticket/model.ts";
import { isResolution } from "../../../../shared/src/ticket/resolution.ts";
import { isBriefChange } from "./brief-change.ts";
import type { StackBranch } from "../../../../shared/src/container-api/missions.ts";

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

// Un ticket fini : toutes ses sous-tâches vivantes sont `done`, et au moins une.
export function finished(subtasks: Subtask[]): boolean {
  const l = live(subtasks);
  return l.length > 0 && l.every((s) => s.status === "done");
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

// Les demandes qui retiennent encore le ticket : les questions d'un développeur sur une sous-tâche
// annulée (ou sur un correctif d'elle) ne sont plus à répondre, la sous-tâche n'existe plus (T-48.12).
// Une demande de l'orchestrateur (brief changé, attente d'un ticket annulé : elle porte un contexte,
// ou c'est un brief changé) n'est pas la question de la sous-tâche : elle reste ouverte quel que soit
// le sort de la sous-tâche qui la porte (T-48.17).
export function askedByLive(subtasks: Subtask[], requests: Request[]): Request[] {
  const ids = new Set(live(subtasks).map((s) => s.id));
  return requests.filter((r) => r.subtask === null || ids.has(r.subtask) || !subtasks.some((s) => s.id === r.subtask)
    || r.context !== null || isBriefChange(r));
}

// La sous-tâche active : le plus petit rang parmi les vivantes qui ne sont pas `done`.
export function activeSubtask(subtasks: Subtask[]): Subtask | null {
  let best: Subtask | null = null;
  for (const s of live(subtasks)) {
    if (s.status === "done") continue;
    // T-154 : la sous-tâche de résolution n'est jamais donnée à un développeur (l'orchestrateur la range en la créant) : une
    // qu'un arrêt a laissée `ready` attend que son évènement soit rejoué, sans passer devant le travail des autres.
    // Une résolution renvoyée à un agent par un replacement (raison `rebase`, posée par `sendBack`) est réglée, en haut de la pile :
    // elle se replace comme toute sous-tâche, sinon le ticket ne finit jamais.
    if (isResolution(s) && s.reason !== "rebase") continue;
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
// `from` (T-23) : la branche du ticket attendu d'où le ticket part (`startsFrom`) ; la première
// sous-tâche de la pile s'y pose au lieu de la base du dépôt.
export function missionBase(
  ticket: Ticket, subtasks: Subtask[], s: Subtask, merged: Set<string> = new Set(), from: string | null = null,
): string {
  if (s.kind === "fix") return missionBase(ticket, subtasks, fixedBy(subtasks, s, merged), merged, from);
  const below = stackOf(subtasks, s.repository, merged).filter((x) => x.position < s.position).at(-1);
  // Une sous-tâche se pose sur celle d'en dessous une fois finie : un rang qui
  // passe avant la position la poserait sur un travail pas fini, que l'hôte
  // refuserait sans dire pourquoi (#190, point 13).
  if (below !== undefined && below.status !== "done") {
    throw new RuleError(`${s.id} comes before ${below.id} by its rank, but sits above it in the stack, and ${below.id} is not done: fix their ranks or positions`);
  }
  if (below !== undefined) return `agent/${below.id}`;
  if (from !== null) return from;
  const repo = ticket.repositories.find((r) => r.name === s.repository);
  if (!repo) throw new RuleError(`repository ${s.repository} is not declared on the ticket`);
  if (repo.base.startsWith("stack:")) throw new RuleError(`base ${repo.base} of ${s.repository} is a stack, not supported yet`);
  return `origin/${repo.base}`;
}

// Un candidat par ticket dont la sous-tâche active est `ready` et non tenue ;
// l'ordre d'entrée (priorité) est conservé, une erreur de règle devient un problème.
// Un ticket de `waiting` (une question attend l'humain) n'en donne aucun.
export function candidates(
  tickets: { ticket: Ticket; subtasks: Subtask[]; merged?: Set<string>; from?: string | null }[],
  held: Set<string>,
  waiting: Set<string> = new Set(),
): { candidates: Candidate[]; problems: string[] } {
  const out: Candidate[] = [];
  const problems: string[] = [];
  for (const { ticket, subtasks, merged = new Set<string>(), from = null } of tickets) {
    if (waiting.has(ticket.id)) continue;
    if (subtasks.length > 0 && live(subtasks).length === 0) {
      problems.push(`${ticket.id}: every sub-task is cancelled: cancel the ticket or add sub-tasks`);
      continue;
    }
    const subtask = activeSubtask(subtasks);
    if (!subtask || subtask.status !== "ready" || held.has(subtask.id)) continue;
    try {
      out.push({
        ticket, subtask, base: missionBase(ticket, subtasks, subtask, merged, from),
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
  tickets: { ticket: Ticket; subtasks: Subtask[]; merged?: Set<string>; from?: string | null }[],
): { candidates: QaCandidate[]; problems: string[] } {
  const out: QaCandidate[] = [];
  const problems: string[] = [];
  for (const { ticket, subtasks, merged = new Set<string>(), from = null } of tickets) {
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
        const base = missionBase(ticket, subtasks, s, merged, from);
        return {
          repository: s.repository, branch: `agent/${s.id}`, base,
          // Le haut de la pile : pour l'origine, et pour la première branche d'un ticket qui part d'un autre.
          top: base.startsWith("origin/") || (from !== null && base === from) ? `agent/${top.id}` : null,
          // La première branche d'un ticket qui part d'un autre : replacée seulement sur une base réécrite ou un conflit.
          ...(from !== null && base === from && { fromTicket: true }),
        };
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
  tickets: { ticket: Ticket; subtasks: Subtask[]; merged?: Set<string>; from?: string | null }[],
): { candidates: QaCandidate[]; problems: string[] } {
  return qaCandidates(tickets);
}

// Le rang d'un travail dans la file (T-134.1) : les replacements confiés à un agent d'abord (tout y est
// validé, l'opération est courte), puis les QA (le ticket est fini, il ne doit pas dériver), les tickets
// déjà commencés (un correctif, une reprise après une réponse, la sous-tâche suivante), les développements
// neufs, et en dernier la consolidation du carnet (aucun travail ne la distribue encore : rang écrit, vide).
// Les examens d'un ticket relu (`exams.ts`) sont au rang des QA : le ticket est fini, ils ne le laissent pas dériver.
export const RANK = { rebase: 1, qa: 2, begun: 3, fresh: 4, notebook: 5 } as const;
export type Rank = (typeof RANK)[keyof typeof RANK];

// Ce que l'ordre lit d'un tour : la priorité effective de chaque ticket (shared/src/ticket/effective-priority.ts,
// celle qu'un ticket attendu tient de ceux qui l'attendent ; sans elle, la priorité propre) et le nombre de
// sous-tâches qu'il lui reste à finir.
// `passed` (T-134) : les tickets que « faire passer maintenant » met devant tous les rangs (`shared/src/ticket/pass.ts`).
export type QueueContext = { effective?: Map<string, EffectivePriority>; remaining?: Map<string, number>; passed?: Map<string, Passed> };

// Entre deux tickets qui passent : la marque la plus ancienne d'abord ; à marque égale, le ticket attendu avant celui qui
// l'attend (celui qui ne porte pas lui-même la marque), puis le plus ancien. Zéro quand aucun des deux ne passe.
function passOrder(a: Ticket, b: Ticket, passed: Map<string, Passed> | undefined): number {
  const pa = passed?.get(a.id);
  const pb = passed?.get(b.id);
  if (pa === undefined || pb === undefined) return pa === undefined ? (pb === undefined ? 0 : 1) : -1;
  return Date.parse(pa.at) - Date.parse(pb.at) || Number(pa.marked) - Number(pb.marked);
}

// Le numéro d'un ticket (`T-134` : 134 ; une sous-tâche `T-134.2` : 134) : le plus petit est le plus ancien.
export function ticketNumber(id: string): number {
  const m = /(\d+)(?:\.\d+)*$/.exec(id);
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
}

// Les tickets qui passent maintenant, dans l'ordre où la file les sert : la marque la plus ancienne d'abord, le ticket
// attendu avant celui qui le marque, puis le plus ancien.
export function passedOrder(passed: Map<string, Passed>): string[] {
  return [...passed.entries()]
    .sort(([ia, a], [ib, b]) => Date.parse(a.at) - Date.parse(b.at) || Number(a.marked) - Number(b.marked) || ticketNumber(ia) - ticketNumber(ib))
    .map(([id]) => id);
}

// L'ordre de distribution, un seul pour toutes les listes : le rang ; dans un rang, la priorité effective
// (1 à 4, puis 0 : aucune) ; pour les tickets commencés, le moins de sous-tâches restantes ; puis le ticket le
// plus ancien (le numéro). Un ticket qui passe maintenant (T-134) précède tous les rangs, le premier marqué d'abord.
// Le tri est stable ; l'ordre d'entrée tranche ce qui reste égal (même ticket).
// Le critère « renvoyé de la revue » de l'ancien `byPriority` n'y est plus : un correctif est un ticket commencé (rang 3).
export function queueOrder<T extends { ticket: Ticket }>(items: T[], rankOf: (item: T) => Rank, ctx: QueueContext = {}): T[] {
  const prio = (t: Ticket): number => urgency(ctx.effective?.get(t.id)?.priority ?? t.priority);
  const left = (t: Ticket): number => ctx.remaining?.get(t.id) ?? 0;
  return [...items].sort((a, b) => {
    const ra = rankOf(a);
    return passOrder(a.ticket, b.ticket, ctx.passed) || ra - rankOf(b) || prio(a.ticket) - prio(b.ticket)
      || (ra === RANK.begun ? left(a.ticket) - left(b.ticket) : 0)
      || ticketNumber(a.ticket.id) - ticketNumber(b.ticket.id);
  });
}
