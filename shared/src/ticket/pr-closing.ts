// Les pull requests sans objet que le poste ferme (T-221) : celle d'une sous-tâche annulée, et toutes celles d'un ticket
// annulé. L'hôte ne ferme rien : il dit au poste lesquelles, par un calcul de la lecture (rien n'est écrit en annulant, ce
// qui couvre aussi la fermeture « sans objet » du replacement, sans geste de l'humain), et le contrôle note les fermetures
// que le poste rend dans un commentaire de l'orchestrateur dont la première ligne est
// `[forge pr] closed: <sous-tâche> <adresse> <raison>`, comme les fusions (merged.ts). Le connecteur ne change pas.
import { isSubtaskId, type Comment, type Subtask } from "./model.ts";
import { noObjectsOf } from "./review.ts";
import { mergedOf } from "./merged.ts";

export const CLOSE_REASONS = ["subtask-cancelled", "ticket-cancelled"] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];
// Ce que le poste a trouvé : fermée par lui, déjà fermée sur GitHub, ou fusionnée (jamais fermée, notée pour ne plus être demandée).
export const CLOSE_STATES = ["closed", "already-closed", "merged"] as const;
export type CloseState = (typeof CLOSE_STATES)[number];

export type PrToClose = {
  subtask: string;
  url: string;
  branch: string;
  reason: CloseReason;
  // La sous-tâche vivante du ticket qui porte son contenu, quand l'orchestrateur le sait (sa fermeture « sans objet » : tous
  // ses commits sont dans la branche du dessous) ; jamais un texte, seulement un identifiant de forme `T-n.m`.
  carriedBy?: string;
};

export const CLOSED_LINE = /^\[forge pr\] closed: ([A-Za-z0-9.-]{1,40}) (https:\/\/[^\s]{1,500}) (subtask-cancelled|ticket-cancelled)$/;
const STATE_LINE = /^state (closed|already-closed|merged)$/;

const keyOf = (subtask: string, url: string): string => `${subtask} ${url}`;

// Les pull requests notées fermées (ou rendues déjà fermées ou fusionnées par le poste) : `<sous-tâche> <adresse>`, avec leur état.
export function closedOf(comments: Comment[]): Map<string, CloseState> {
  const out = new Map<string, CloseState>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = CLOSED_LINE.exec(lines[0] ?? "");
    if (!m) continue;
    const st = STATE_LINE.exec(lines[1] ?? "");
    out.set(keyOf(m[1]!, m[2]!), (st?.[1] ?? "closed") as CloseState);
  }
  return out;
}

export const isClosedNoted = (closed: Map<string, CloseState>, subtask: string, url: string): boolean => closed.has(keyOf(subtask, url));

export const closedText = (subtask: string, url: string, reason: CloseReason, state: CloseState): string =>
  `[forge pr] closed: ${subtask} ${url} ${reason}\nstate ${state}\n`;

// La raison que forge écrit quand le replacement trouve tous les commits d'une sous-tâche dans sa base (stacks.ts) : la seule
// phrase que `carriedByOf` lit, et la seule que ce fichier fait écrire.
export const inBaseReason = (branch: string, base: string): string =>
  `Every commit of ${branch} is already in ${base}: nothing is left to change or to ship, closed by forge without a mission.`;
const IN_BASE = /^Every commit of agent\/\S+ is already in (?:team\/|origin\/)?agent\/(\S+): nothing is left to change or to ship, closed by forge without a mission\.$/;

function carriedByOf(subtask: string, live: Subtask[], comments: Comment[]): string | undefined {
  // Écrite par l'orchestrateur seul : la raison d'un agent (un `no-object` d'exécuteur) ne dit jamais qui porte un contenu.
  const own = comments.filter((c) => c.author === "orchestrator");
  const reason = noObjectsOf(own).find((n) => n.subtask === subtask)?.reason;
  const id = reason === undefined ? undefined : IN_BASE.exec(reason)?.[1];
  return id !== undefined && isSubtaskId(id) && id !== subtask && live.some((x) => x.id === id && x.kind === "implementation") ? id : undefined;
}

// Les pull requests à fermer d'un ticket. Une sous-tâche d'implémentation qui porte `pr` et que forge a créée (sa branche est
// `agent/<son identifiant>`) : annulée, ou d'un ticket annulé ; jamais une fusionnée, jamais une dont la fermeture est notée,
// jamais celle dont une sous-tâche vivante du ticket a la même branche ou la même adresse. D'un ticket terminé : seulement
// les sous-tâches annulées (les autres sont fusionnées).
export function prsToClose(status: string, subtasks: Subtask[], comments: Comment[]): PrToClose[] {
  const cancelledTicket = status === "cancelled";
  const merged = mergedOf(comments);
  const closed = closedOf(comments);
  // `live` : ni annulée, ni correctif d'une annulée (model.ts) ; ici une sous-tâche annulée n'est jamais vivante, un correctif
  // dont celle qu'il corrige est annulée non plus.
  const gone = new Set(subtasks.filter((s) => s.status === "cancelled").map((s) => s.id));
  const alive = subtasks.filter((s) => s.status !== "cancelled" && !(s.kind === "fix" && s.fixes !== null && gone.has(s.fixes)));
  const out: PrToClose[] = [];
  for (const s of subtasks) {
    if (s.kind !== "implementation" || s.pr === null) continue;
    if (!cancelledTicket && s.status !== "cancelled") continue;
    if (merged.has(s.id) || isClosedNoted(closed, s.id, s.pr)) continue;
    const branch = s.branch ?? `agent/${s.id}`;
    if (branch !== `agent/${s.id}`) continue;
    // Dans un ticket annulé aucune sous-tâche n'est gardée : la garde ne vaut que pour un ticket qui vit.
    if (!cancelledTicket && alive.some((x) => x.id !== s.id && (x.branch === branch || x.pr === s.pr))) continue;
    const carriedBy = cancelledTicket ? undefined : carriedByOf(s.id, alive, comments);
    out.push({ subtask: s.id, url: s.pr, branch, reason: cancelledTicket ? "ticket-cancelled" : "subtask-cancelled", ...(carriedBy === undefined ? {} : { carriedBy }) });
  }
  return out;
}
