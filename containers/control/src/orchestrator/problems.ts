// Les problèmes d'un tour de l'orchestrateur (première installation, §6.1) :
// structurés, pour que les lectures de l'humain les rattachent à leur ticket.
// `text` est la ligne d'aujourd'hui (le journal et `forge team status`
// l'impriment telle quelle) ; `ticket` et `subtask` null quand elle n'en nomme
// pas ; `retryAt` : l'instant (ISO) de la prochaine tentative d'une mission refusée.
import { isTicketId } from "../../../../shared/src/ticket/model.ts";

// Le code de chaque problème (#240, lot 3), rangé par ce que l'humain doit
// faire ; docs/reading.md les décrit. La liste est ouverte : une console lit
// un code qu'elle ne connaît pas comme `other`.
export const PROBLEM_CODES = [
  "branch-missing", // pousser la branche de base (ou un premier commit), puis forge sync
  "repository-refresh", // le miroir d'un dépôt à clé de déploiement ne se rafraîchit pas : la clé
  "executor-failing", // la préparation du clone d'un exécuteur échoue pour plusieurs missions de suite : il est mis de côté ; lire le motif, régler le clone
  "executor-down", // un exécuteur libre dont l'état est inconnu : forge team up
  "executor-aside", // un exécuteur qui perd ses missions est écarté (T-183) : refait par l'hôte, écarté pour l'humain, ou « tous perdent » (rien n'est refait) ; voir forge team status
  "session-blocked", // l'agent attend une réponse à son écran : hc read
  "session-silent", // une session muette depuis des minutes : lire son écran
  "session-stalled", // une session working depuis plus de 90 minutes sur la même sous-tâche : arrêtée puis relancée une fois (T-138), la seconde est `mission-lost-twice` ; n'est plus « à vous » à elle seule
  "session-idle", // une session working qui ne consomme rien depuis 30 minutes, avertie sans effet 15 minutes : libérée, la sous-tâche est redonnée une fois ; lire son écran
  "agent-silent", // un tour fini sans rendre la mission, relancé une fois : lire son écran, puis Retry what is stuck dans la boucle de forge
  "agent-crashing", // n'est plus écrit depuis T-138 (gardé : un poste ancien le lit) ; sa place est `mission-lost-twice`
  "mission-lost-twice", // une mission perdue deux fois (relancée seule une fois) : mise de côté, le ticket est à vous ; lire ce qui s'est passé, puis Retry what is stuck dans la boucle de forge
  "no-object-repeated", // une sous-tâche qui porte des correctifs ou une PR, rendue sans objet malgré deux renvois de l'humain : mise de côté ; l'annuler, ou Retry what is stuck
  "ticket-invalid", // le ticket enfreint une règle de la pile : le corriger avec le Pilote
  "base-error", // la base des tickets (ou son adaptateur) n'a pas pu lire ou écrire
  "studio-import", // le pont Studio signale un problème de configuration, de lecture ou de provenance
  "qa-refused", // une QA a dit ok sans les textes de PR trois fois de suite : elle ne repart plus ; Retry what is stuck dans la boucle de forge
  "mission-refused", // l'hôte a refusé une mission, retentée à retryAt : Retry what is stuck dans la boucle de forge
  "host-error", // l'API de l'hôte a échoué : forge team status
  "internal", // un bug de forge : le signaler
  "notice", // rien à faire : un évènement ignoré, un exécuteur libéré
  "other",
] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

export type Problem = { ticket: string | null; subtask: string | null; code: ProblemCode; text: string; retryAt: string | null };

export const problemText = (p: Problem): string => p.text;

// Une ligne de l'orchestrateur commence par le ticket qu'elle concerne
// (`T-3: …`) quand elle en concerne un : c'est la convention de toutes ses lignes.
export function asProblem(text: string, code: ProblemCode = "other"): Problem {
  const head = /^([^\s:]+):/.exec(text)?.[1];
  return { ticket: head !== undefined && isTicketId(head) ? head : null, subtask: null, code, text, retryAt: null };
}
