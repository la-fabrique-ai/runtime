// La préparation d'un ticket depuis un écran (#240, lot 4) : ce qui se calcule
// de l'état du ticket, sans rien écrire. Qui doit l'étape suivante (décision
// 92), la dernière version d'un fichier, et les fichiers de mission écrits des
// questions répondues et de la version approuvée.
import type { Comment, Preparation, Request, Revision, RevisionFile, SplitItem } from "./model.ts";
import { approvalOf, AUTO_APPROVAL_NOTICE } from "./approval.ts";

// Les textes de l'humain sur un écran : des commentaires d'auteur `human` (décision 86).
export const HUMAN_AUTHOR = "human";
export const HUMAN_KINDS = ["detail", "message", "change-request"] as const;
export const isHumanText = (c: Comment): boolean =>
  c.author === HUMAN_AUTHOR && (HUMAN_KINDS as readonly string[]).includes(c.kind);

// Deux traces que l'orchestrateur écrit lui-même, en notes sous son nom (jamais celui du Pilote, dont la note est « pilot ») :
// `ask` en laisse une dès qu'il publie une question (une question ne s'efface pas de l'histoire du ticket, même retirée de la
// liste) ; `propose-spec` en laisse une quand il reçoit une spec sans demande (T-152). Le Pilote n'a aucun verbe qui les
// écrive sous ce nom, ni qui les retire.
export const FORGE_NOTE_AUTHOR = "orchestrator";
export const QUESTION_ASKED_MARK = "[forge asked]";
export const SPEC_WITHOUT_QUESTION_MARK = "[forge spec-without-question]";
export const SPEC_WITHOUT_QUESTION_NOTICE = "spec written without any question and without the human asking for it";
export const hasForgeNote = (comments: Comment[], mark: string): boolean =>
  comments.some((c) => c.author === FORGE_NOTE_AUTHOR && c.kind === "note" && c.subtask == null && c.text.split("\n", 1)[0] === mark);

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

export type PilotState = { state: "working" | "waiting"; on: "questions" | "spec" | "split" | null; since: string };

// La plus tardive de plusieurs dates (null ignorées) ; null s'il n'y en a aucune.
const latest = (...ts: (string | null)[]): string | null =>
  ts.reduce<string | null>((a, t) => (t === null ? a : a === null || Date.parse(t) > Date.parse(a) ? t : a), null);

// La dernière écriture de l'humain sur la préparation : une réponse, un de ses textes.
const humanLast = (questions: Request[], comments: Comment[]): string | null =>
  latest(...questions.map((q) => q.answeredAt), ...comments.filter(isHumanText).map((c) => c.at));

// Décision 92 : le Pilote doit l'étape suivante quand l'humain a écrit après sa
// dernière lecture, ou qu'il a lu après sa dernière écriture ; en entretien,
// aussi quand l'entretien n'est pas fini et qu'aucune de ses questions n'attend ;
// en écriture de la spec ou du découpage, toujours. Sinon, l'humain.
export function pilotState(prep: Preparation, questions: Request[], comments: Comment[]): PilotState {
  const on = prep.phase === "interview" ? "questions" : prep.phase === "spec-writing" || prep.phase === "spec-review" ? "spec" : "split";
  if (prep.phase === "launched") return { state: "waiting", on: null, since: prep.at };
  const wrote = humanWrites(questions, comments, prep.pilotReadAt);
  const owed = wrote.answers.length > 0 || wrote.texts.length > 0 || after(prep.pilotReadAt, prep.pilotWroteAt);
  const byPhase = prep.phase === "spec-writing" || prep.phase === "splitting" ||
    (prep.phase === "interview" && prep.interviewEndedAt === null && !questions.some((q) => q.answer === null));
  // `since` : l'étape qui l'a fait ainsi, jamais avant l'entrée dans la phase.
  return owed || byPhase
    ? { state: "working", on, since: latest(prep.at, humanLast(questions, comments))! }
    : { state: "waiting", on: null, since: latest(prep.at, prep.pilotWroteAt)! };
}

// Le fichier de mission `answers`, écrit par `spec-request` : chaque question
// dans l'ordre où elle a été posée, avec son contexte, la proposition du Pilote
// et la réponse de l'humain.
export function answersText(questions: Request[]): string {
  const blocks = questions.map((q, i) => [
    `## Question ${i + 1}`, "", q.text, "",
    ...(q.type == null ? [] : [`Type: ${q.type}`, ""]),
    ...(q.context === null ? [] : [`Why it was asked: ${q.context}`, ""]),
    ...(q.recommended === null ? [] : [`Proposed by the Pilot: ${q.recommended}`, ""]),
    "### The human's answer", "", q.answer ?? "", "",
  ].join("\n"));
  return ["# The human's answers", "", "Asked by the Pilot while the ticket was prepared on a screen.", "", ...blocks].join("\n");
}

// Le fichier de mission `split`, écrit par l'approbation : chaque sous-tâche
// dans l'ordre de la pile, ce qu'elle couvre de la spec (décision 88), son texte.
export function splitText(all: SplitItem[]): string {
  // Une sous-tâche retirée par une version du plan (T-146) ne fait plus partie de ce que les missions lisent.
  const items = all.filter((it) => it.fate !== "remove");
  const blocks = items.map((it, i) => [
    `## ${i + 1}. ${it.title}`, "", `Repository: ${it.repository}`, "",
    ...(it.covers.length === 0 ? [] : ["Covers:", ...it.covers.map((c) => `- ${c}`), ""]),
    it.text, "",
  ].join("\n"));
  return ["# The split", "", "Approved by the human on a screen; each item is a sub-task, in the order of the stack.", "", ...blocks].join("\n");
}

// Ce qu'un ticket préparé attend de l'humain (lot 4, §7), et depuis quand :
// une question sans réponse ; la demande de la spec, l'entretien fini et tout
// répondu ; l'approbation de la version en revue. null : rien de la préparation.
// `launch` : la spec et le plan en cours sont approuvés, la préparation attend le geste qui lance (T-133).
export type PreparationAwaits = "question" | "spec-request" | "spec-approval" | "split-approval" | "launch";

// « Prêt » : le plan est en relecture, et la spec comme le plan en cours (leur dernière version) sont approuvés. La phase
// ne dit pas plus : `launched` vient du geste qui lance, jamais d'une approbation. Une demande de changement ramène la
// phase en arrière : le ticket n'est plus prêt, même si la dernière version gardait son approbation.
export function isReady(prep: Preparation | null, revisions: Revision[]): boolean {
  return prep !== null && prep.phase === "split-review" &&
    lastRevision(revisions, "spec")?.approvedAt != null && lastRevision(revisions, "split")?.approvedAt != null;
}
export function preparationAwaits(prep: Preparation, questions: Request[], revisions: Revision[]): { awaits: PreparationAwaits; since: string | null } | null {
  if (prep.phase === "interview") {
    const open = questions.filter((q) => q.answer === null);
    if (open.length > 0) return { awaits: "question", since: open.map((q) => q.at).reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a)) };
    if (prep.interviewEndedAt !== null) return { awaits: "spec-request", since: latest(prep.interviewEndedAt, ...questions.map((q) => q.answeredAt)) };
    return null;
  }
  if (prep.phase === "spec-review") return { awaits: "spec-approval", since: lastRevision(revisions, "spec")?.at ?? null };
  if (prep.phase === "split-review") {
    const split = lastRevision(revisions, "split");
    if (isReady(prep, revisions)) return { awaits: "launch", since: split?.approvedAt ?? null };
    return { awaits: "split-approval", since: split?.at ?? null };
  }
  return null;
}

// La préparation d'un ticket telle qu'une lecture la rend (docs/reading.md) :
// les questions du Pilote (décision 95), chaque version de chaque fichier, le
// texte et les sous-tâches de la dernière, et qui doit l'étape suivante.
export function preparationReading(prep: Preparation, questions: Request[], revisions: Revision[], comments: Comment[]) {
  const versions = (file: RevisionFile) => revisions.filter((r) => r.file === file).sort((a, b) => a.revision - b.revision)
    .map((r) => ({
      revision: r.revision, writtenAt: r.at, note: r.note, approvedAt: r.approvedAt, approvedBy: r.approvedBy,
      // Comment elle a été approuvée (T-133) : par un geste (qui, quand) ou par une option (le nom réservé, qui l'avait cochée).
      approval: approvalOf(r), ...(approvalOf(r)?.kind === "automatic" ? { notice: AUTO_APPROVAL_NOTICE } : {}),
    }));
  return {
    phase: prep.phase, since: prep.at, openedBy: prep.openedBy, interviewEnded: prep.interviewEndedAt !== null,
    pilot: pilotState(prep, questions, comments),
    questions: questions.map((q) => ({
      id: q.id, text: q.text, context: q.context, type: q.type ?? null, recommended: q.recommended, answer: q.answer, revision: q.revision,
      at: q.at, answeredAt: q.answeredAt, answeredBy: q.answeredBy,
    })),
    spec: {
      revisions: versions("spec"), text: lastRevision(revisions, "spec")?.text ?? null,
      // T-152 : la spec est venue sans question et sans demande de l'humain ; forge l'a noté, le Pilote ne le dit pas.
      ...(hasForgeNote(comments, SPEC_WITHOUT_QUESTION_MARK) ? { withoutQuestion: true as const, notice: SPEC_WITHOUT_QUESTION_NOTICE } : {}),
    },
    split: { revisions: versions("split"), items: lastRevision(revisions, "split")?.items ?? null },
  };
}
