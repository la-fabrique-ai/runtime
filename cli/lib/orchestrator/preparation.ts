// La préparation d'un ticket depuis un écran (#240, lot 4) : ce qui se calcule
// de l'état du ticket, sans rien écrire. Qui doit l'étape suivante (décision
// 92), la dernière version d'un fichier, et les fichiers de mission écrits des
// questions répondues et de la version approuvée.
import type { Comment, Preparation, Request, Revision, RevisionFile, SplitItem } from "../tickets/model.ts";

// Les textes de l'humain sur un écran : des commentaires d'auteur `human` (décision 86).
export const HUMAN_AUTHOR = "human";
export const HUMAN_KINDS = ["detail", "message", "change-request"] as const;
export const isHumanText = (c: Comment): boolean =>
  c.author === HUMAN_AUTHOR && (HUMAN_KINDS as readonly string[]).includes(c.kind);

// La première ligne d'une demande de changement, que forge écrit.
export const changeLine = (file: RevisionFile, revision: number): string => `[forge change] ${file} ${revision}`;

export function lastRevision(revisions: Revision[], file: RevisionFile): Revision | null {
  return revisions.filter((r) => r.file === file).reduce<Revision | null>((a, r) => (a === null || r.revision > a.revision ? r : a), null);
}

// Les questions du Pilote : les demandes sans sous-tâche (décision 95).
export const questionsOf = (requests: Request[]): Request[] => requests.filter((r) => r.subtask === null);

const after = (t: string | null, ref: string | null): boolean => t !== null && (ref === null || Date.parse(t) > Date.parse(ref));

// Au plus tôt à `ref` : une écriture de l'humain à la même milliseconde qu'un
// repère du Pilote compte, le relire et le réveiller étant sans danger.
const from = (t: string | null, ref: string | null): boolean => t !== null && (ref === null || Date.parse(t) >= Date.parse(ref));

// Ce que l'humain a écrit depuis `since` : les réponses aux questions, ses textes.
export function humanWrites(questions: Request[], comments: Comment[], since: string | null): { answers: Request[]; texts: Comment[] } {
  return {
    answers: questions.filter((q) => from(q.answeredAt, since)),
    texts: comments.filter((c) => isHumanText(c) && from(c.at, since)),
  };
}

export type PilotState = { state: "working" | "waiting"; on: "questions" | "spec" | "split" | null };

// Décision 92 : le Pilote doit l'étape suivante quand l'humain a écrit après sa
// dernière lecture, ou qu'il a lu après sa dernière écriture ; en entretien,
// aussi quand l'entretien n'est pas fini et qu'aucune de ses questions n'attend ;
// en écriture de la spec ou du découpage, toujours. Sinon, l'humain.
export function pilotState(prep: Preparation, questions: Request[], comments: Comment[]): PilotState {
  const on = prep.phase === "interview" ? "questions" : prep.phase === "spec-writing" || prep.phase === "spec-review" ? "spec" : "split";
  if (prep.phase === "launched") return { state: "waiting", on: null };
  const wrote = humanWrites(questions, comments, prep.pilotReadAt);
  const owed = wrote.answers.length > 0 || wrote.texts.length > 0 || after(prep.pilotReadAt, prep.pilotWroteAt);
  const byPhase = prep.phase === "spec-writing" || prep.phase === "splitting" ||
    (prep.phase === "interview" && prep.interviewEndedAt === null && !questions.some((q) => q.answer === null));
  return owed || byPhase ? { state: "working", on } : { state: "waiting", on: null };
}

// Le fichier de mission `answers`, écrit par `spec-request` : chaque question
// dans l'ordre où elle a été posée, avec son contexte, la proposition du Pilote
// et la réponse de l'humain.
export function answersText(questions: Request[]): string {
  const blocks = questions.map((q, i) => [
    `## Question ${i + 1}`, "", q.text, "",
    ...(q.context === null ? [] : [`Why it was asked: ${q.context}`, ""]),
    ...(q.recommended === null ? [] : [`Proposed by the Pilot: ${q.recommended}`, ""]),
    "### The human's answer", "", q.answer ?? "", "",
  ].join("\n"));
  return ["# The human's answers", "", "Asked by the Pilot while the ticket was prepared on a screen.", "", ...blocks].join("\n");
}

// Le fichier de mission `split`, écrit par l'approbation : chaque sous-tâche
// dans l'ordre de la pile, ce qu'elle couvre de la spec (décision 88), son texte.
export function splitText(items: SplitItem[]): string {
  const blocks = items.map((it, i) => [
    `## ${i + 1}. ${it.title}`, "", `Repository: ${it.repository}`, "",
    ...(it.covers.length === 0 ? [] : ["Covers:", ...it.covers.map((c) => `- ${c}`), ""]),
    it.text, "",
  ].join("\n"));
  return ["# The split", "", "Approved by the human on a screen; each item is a sub-task, in the order of the stack.", "", ...blocks].join("\n");
}
