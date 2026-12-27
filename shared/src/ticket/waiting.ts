// Ce que le ticket attend de l'humain, et depuis quand (#240) : la règle de
// docs/reading.md (« What "waits for the human" means »), lue par la liste du
// canal et par le ticket entier de l'hôte.
import { isIsoDate, type Comment, type Preparation, type Request, type Revision } from "./model.ts";
import { preparationAwaits, questionsOf, type PreparationAwaits } from "./preparation.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "./verdicts.ts";

// Une demande d'un développeur (ou l'arrêt d'un brief changé) : sur une
// sous-tâche. Une question du Pilote n'en a pas (lot 4) : elle ne retient
// aucune sous-tâche et n'entre pas dans `requests` d'une lecture (décision 95).
// Une demande `[forge checks]` encore ouverte (#380, retirée par T-115) ne retient plus rien : le seul
// reste du mécanisme est ce repérage, par le contexte que seul l'orchestrateur écrivait. Un ticket
// qu'elle retenait passe en revue au tick suivant (tick.ts), sans réponse de l'humain.
export const isLegacyChecksRequest = (r: Pick<Request, "context" | "subtask">): boolean => r.subtask !== null && r.context === "required checks";
export const fromDeveloper = (r: Request): boolean => r.subtask !== null && !isLegacyChecksRequest(r);

// Celui que forge met en `answeredBy` quand il répond lui-même à une demande (une sous-tâche rendue sans
// objet, une attente annulée) : ce n'est pas une décision de l'humain, et le canal refuse ce nom à l'humain.
export const FORGE_ANSWERER = "orchestrator";
export const answeredByForge = (r: Request): boolean => r.answeredBy === FORGE_ANSWERER;

export type Awaits = "answer" | "review" | "merge" | PreparationAwaits | null;

// Retenu après deux QA, une revue ; une demande sans réponse ; la revue ; la
// fusion de ses PR.
export function awaitsOf(status: string, waiting: number, held: boolean): Awaits {
  if (held) return "review";
  if (waiting > 0) return "answer";
  if (status === "human-review") return "review";
  if (status === "pr-review") return "merge";
  return null;
}

// La note que l'orchestrateur écrit quand un ticket livré passe `pr-review`
// (lot 3, PR B) : le moment de la livraison, que rien d'autre ne garde.
const SHIP_LINE = /^\[forge ship\] /;
export const shipText = (prs: number): string => `[forge ship] ${prs} pull request${prs === 1 ? "" : "s"}\n`;

const byOrchestrator = (c: { author: string; kind: string; text: string }, line: RegExp): boolean =>
  c.author === VERDICT_AUTHOR && c.kind === "note" && line.test(c.text.split("\n", 1)[0] ?? "");

// Une note de livraison (`forge ship`) est dans le ticket.
export const shippedOnce = (comments: readonly { author: string; kind: string; text: string }[]): boolean => comments.some((c) => byOrchestrator(c, SHIP_LINE));

// La dernière étape de forge qui change le statut d'un ticket : un verdict de
// QA ou une livraison. Une étape plus ancienne n'est pas celle qui l'a mis où
// il est (un statut changé à la main depuis).
export function lastStep(comments: Comment[]): { kind: "verdict" | "ship"; fixes: boolean; at: string } | null {
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i]!;
    if (byOrchestrator(c, VERDICT_LINE)) return { kind: "verdict", fixes: /: fixes$/.test(c.text.split("\n", 1)[0]!), at: c.at };
    if (byOrchestrator(c, SHIP_LINE)) return { kind: "ship", fixes: false, at: c.at };
  }
  return null;
}

const date = (v: string | null | undefined): string | null => (isIsoDate(v) ? v : null);

// Depuis quand il attend : la plus ancienne demande ouverte, le verdict qui l'a
// envoyé en human-review, ou la livraison. Écrit par forge, jamais par un
// développeur ; null quand rien ne le dit (un ticket d'avant ce lot, un statut
// changé à la main) ou que la date n'en est pas une.
export function waitingSince(awaits: Awaits, open: Request[], comments: Comment[]): string | null {
  if (awaits === "answer") {
    const times = open.map((r) => r.at);
    if (times.length === 0 || !times.every((t) => isIsoDate(t))) return null;
    return times.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
  }
  const step = lastStep(comments);
  if (awaits === "review") return step?.kind === "verdict" && !step.fixes ? date(step.at) : null;
  if (awaits === "merge") return step?.kind === "ship" ? date(step.at) : null;
  return null;
}

// Ce qu'attend un ticket et depuis quand, préparation comprise (lot 4, §7) :
// retenu d'abord, puis ce qu'attend sa préparation, avant la réponse à un
// développeur. `requests` : toutes les demandes du ticket (questions du Pilote comprises).
export function awaitsAndSince(
  status: string, held: boolean, prep: Preparation | null, requests: Request[], revisions: Revision[], comments: Comment[],
): { awaits: Awaits; waitingSince: string | null } {
  const open = requests.filter((r) => r.answer === null && fromDeveloper(r));
  const p = held || prep === null ? null : preparationAwaits(prep, questionsOf(requests), revisions);
  if (p !== null) return { awaits: p.awaits, waitingSince: p.since !== null && isIsoDate(p.since) ? p.since : null };
  const awaits = awaitsOf(status, open.length, held);
  return { awaits, waitingSince: waitingSince(awaits, open, comments) };
}
