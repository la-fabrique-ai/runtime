// « Faire passer maintenant » (T-134) : ce que le geste ferait d'un ticket marqué qui a de quoi occuper un exécuteur.
// Fonction pure : le canal lit les exécuteurs et les tickets, ce fichier décide.
//  - un exécuteur libre : le ticket le prend, rien n'est interrompu ;
//  - sinon la mission la moins bien placée dans la file (la dernière de `queueOrder`) parmi les tickets qui ne sont pas
//    protégés (marqués, ou attendus par un ticket marqué) : l'opération d'arrêt de T-132 l'interrompt (raison `priority`) ;
//  - si tous les exécuteurs portent des tickets protégés, ou qu'aucun n'est joignable : rien n'est interrompu, le ticket attend.
// Une QA et un replacement ont les premiers rangs : ils sont les derniers à être interrompus (l'ordre inverse de la file).
import type { ExecutorStatus, HeldMission } from "../../../../shared/src/container-api/missions.ts";
import type { Ticket } from "../../../../shared/src/ticket/model.ts";
import { queueOrder, RANK, type QueueContext, type Rank } from "./rule.ts";

export type PassEffect = "nothing" | "running" | "free-executor" | "interrupts" | "waits";
export type Interrupted = { executor: string; ticket: string; subtask: string | null; mission: Exclude<HeldMission["kind"], "consolidate"> };
export type PassPlan = { effect: PassEffect; interrupts: Interrupted | null };

// Ce que le ticket a à distribuer : `qa` ou `dev` (une sous-tâche prête), `running` (une mission le tient déjà), null (rien :
// la marque ne lance pas un ticket non lancé, ne répond à rien et ne lève aucune attente).
export type PassWork = "qa" | "dev" | "running" | null;

// Un exécuteur qui peut recevoir une mission, ou dont la mission peut être arrêtée : ni arrêté (`unknown`), ni en pause.
const reachable = (e: ExecutorStatus): boolean => e.session !== "unknown" && e.session !== "paused";

export function planPass(
  work: PassWork, executors: ExecutorStatus[], protectedTickets: ReadonlySet<string>,
  rankOf: (e: ExecutorStatus) => Rank, ticketOf: (id: string) => Ticket, ctx: QueueContext = {},
): PassPlan {
  if (work === null) return { effect: "nothing", interrupts: null };
  if (work === "running") return { effect: "running", interrupts: null };
  if (executors.some((e) => e.mission === null && reachable(e))) return { effect: "free-executor", interrupts: null };
  const held = executors.flatMap((e) => (e.mission !== null && e.mission.kind !== "consolidate" && reachable(e) && !protectedTickets.has(e.mission.ticket) ? [{ e, ticket: ticketOf(e.mission.ticket) }] : []));
  if (held.length === 0) return { effect: "waits", interrupts: null };
  // La moins bien placée : la dernière de la file ; à égalité de tout, le ticket le plus récent (le numéro le plus grand).
  const worst = queueOrder(held, ({ e }) => rankOf(e), ctx).at(-1)!;
  const m = worst.e.mission as Exclude<HeldMission, { kind: "consolidate" }>;
  return { effect: "interrupts", interrupts: { executor: worst.e.name, ticket: m.ticket, subtask: m.kind === "qa" || m.kind === "recheck" ? null : m.subtask, mission: m.kind as Interrupted["mission"] } };
}

// Le rang d'une mission tenue : un replacement confié à un agent, une QA ou un examen, un développement d'un ticket commencé
// (ou un correctif), un développement neuf.
export function missionRank(m: HeldMission, begun: boolean): Rank {
  if (m.kind === "rebase") return RANK.rebase;
  if (m.kind === "qa" || m.kind === "recheck") return RANK.qa;
  return begun ? RANK.begun : RANK.fresh;
}
