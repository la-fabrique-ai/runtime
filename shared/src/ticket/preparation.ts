// La préparation d'un ticket depuis un écran (#240, lot 4) : ce qui se calcule
// de l'état du ticket, sans rien écrire. Qui doit l'étape suivante (décision
// 92), la dernière version d'un fichier, et les fichiers de mission écrits des
// questions répondues et de la version approuvée.
import { reviewDepositedRevisions } from "./review-deposits.ts";
import type { ChangeStamp, Comment, Preparation, Request, Revision, RevisionFile, SplitItem } from "./model.ts";
import { approvalOf, AUTO_APPROVAL_NOTICE } from "./approval.ts";
import { pilotAsks } from "./pilot-asks.ts";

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

// `state` : « working » n'est rendu que par qui sait qu'une ligne a été donnée au Pilote et que sa session travaille
// (la règle de frappe, T-161.2) ; ce calcul-ci ne le sait pas et n'en rend jamais. `queued` et `rank` (T-161.1,
// facultatifs : un poste d'avant les ignore et lit « waiting ») disent qu'un dépôt du Pilote est attendu : le ticket est en file,
// `rank` est sa place (1 : la tête), posée par qui a lu tous les tickets (`pilotQueue`).
export type PilotState = { state: "working" | "waiting"; on: "questions" | "spec" | "split" | null; since: string; queued?: true; rank?: number };

// La plus tardive de plusieurs dates (null ignorées) ; null s'il n'y en a aucune.
const latest = (...ts: (string | null)[]): string | null =>
  ts.reduce<string | null>((a, t) => (t === null ? a : a === null || Date.parse(t) > Date.parse(a) ? t : a), null);
const earliest = (...ts: (string | null)[]): string | null =>
  ts.reduce<string | null>((a, t) => (t === null ? a : a === null || Date.parse(t) < Date.parse(a) ? t : a), null);

// La dernière écriture de l'humain sur la préparation : une réponse, un de ses textes.
const humanLast = (questions: Request[], comments: Comment[]): string | null =>
  latest(...questions.map((q) => q.answeredAt), ...comments.filter(isHumanText).map((c) => c.at));

// Ce que le Pilote doit à un ticket : un dépôt (des questions, la spec, le découpage, une version après un changement demandé),
// et depuis quand, ou null quand rien ne l'attend de lui. Un dépôt (`pilotWroteAt`) est ce qui acquitte ; une lecture (`pilotReadAt`)
// n'acquitte rien : un Pilote qui lit puis s'arrête sans verbe laisse le ticket dû, et c'est la file qui le dit (rang, reprises),
// jamais un « travaille » sans limite. Dû : l'humain a écrit depuis la plus ancienne de la dernière lecture et du dernier dépôt (ce que
// le Pilote n'a pas déposé, ou n'a pas vu : la même borne que `inbox`), ou la phase demande le Pilote (la spec, le découpage,
// l'entretien sans question ouverte), ou un changement est ouvert sur la spec ou le plan et qu'aucune version n'a été déposée depuis.
// `since` : la plus ancienne de ces dettes encore ouvertes ; elle ne vient que des tickets, jamais de ce que dit le Pilote.
export function pilotOwes(
  prep: Preparation, questions: Request[], comments: Comment[], extra: { changing?: ChangeStamp | null; revisions?: Revision[] } = {},
): { on: "questions" | "spec" | "split"; since: string } | null {
  // Le Pilote n'a pas répondu (ou sa session est restée bloquée) : le ticket est « à vous », il n'attend plus la file,
  // jusqu'à ce que l'humain agisse de nouveau, qu'il relance le Pilote ou qu'un dépôt arrive (T-161.2).
  if (pilotAsks(comments, prep.pilotWroteAt).gaveUp !== null) return null;
  const changing = extra.changing ?? null;
  const open = changing !== null && changing.file !== "brief" && prep.phase === "launched" &&
    !(extra.revisions ?? []).some((r) => Date.parse(r.at) >= Date.parse(changing.at));
  if (prep.phase === "launched") {
    return open ? { on: changing.file === "split" ? "split" : "spec", since: changing.at } : null;
  }
  // T-165 : l'entretien clos et tout répondu, c'est la spec que le Pilote doit (aucun geste de l'humain ne la demande plus) ;
  // avant la clôture il peut encore poser d'autres questions.
  const interviewEnded = prep.phase === "interview" && prep.interviewEndedAt !== null && !questions.some((q) => q.answer === null);
  const on = interviewEnded ? "spec" : prep.phase === "interview" ? "questions" : prep.phase === "spec-writing" || prep.phase === "spec-review" ? "spec" : "split";
  const bound = prep.pilotReadAt === null || prep.pilotWroteAt === null ? null : earliest(prep.pilotReadAt, prep.pilotWroteAt);
  const wrote = humanWrites(questions, comments, bound);
  const unserved = earliest(...wrote.answers.map((q) => q.answeredAt), ...wrote.texts.map((c) => c.at));
  const byPhase = prep.phase === "spec-writing" || prep.phase === "splitting" ||
    (prep.phase === "interview" && !questions.some((q) => q.answer === null));
  if (unserved === null && !byPhase) return null;
  // La phase dit « depuis l'étape qui l'a fait ainsi » : jamais avant l'entrée dans la phase, ni avant le dernier dépôt ou la dernière écriture de l'humain.
  const since = earliest(unserved, byPhase ? latest(prep.at, prep.pilotWroteAt, humanLast(questions, comments)) : null)!;
  return { on, since };
}

// L'état rendu du Pilote pour un ticket (décision 92, puis T-161.1) : « waiting » partout ; un dépôt dû se dit par `queued`
// (le ticket attend le Pilote, son tour), `on` dit lequel.
export function pilotState(
  prep: Preparation, questions: Request[], comments: Comment[], extra: { changing?: ChangeStamp | null; revisions?: Revision[] } = {},
): PilotState {
  const owes = pilotOwes(prep, questions, comments, extra);
  if (owes !== null) return { state: "waiting", on: owes.on, since: owes.since, queued: true };
  if (prep.phase === "launched") return { state: "waiting", on: null, since: prep.at };
  return { state: "waiting", on: null, since: latest(prep.at, prep.pilotWroteAt)! };
}

// Le fichier de mission `answers`, écrit par le canal au dépôt de la spec (T-165 ; avant, par `spec-request`) : chaque question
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
// une question sans réponse ; l'approbation de la version en revue. null : rien de la préparation.
// `launch` : la spec et le plan en cours sont approuvés, la préparation attend le geste qui lance (T-133).
// `spec-request` n'est plus produit (T-165) ; il reste dans le type pour qu'un poste ancien lise un ticket d'avant le déploiement.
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
    // T-165 : plus d'attente `spec-request` : tout répondu, c'est le Pilote qui travaille, l'humain n'a rien à faire.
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

// Le rang dans la file posé sur l'état d'un ticket qui attend le Pilote. Un ticket que la file n'a pas (fini, annulé, en pause,
// ou un rang que le lecteur ne sait pas) n'est pas « en file » : il ne garde ni `queued` ni `on`.
export const pilotWithRank = (state: PilotState, rank: number | null): PilotState =>
  state.queued !== true ? state : rank !== null ? { ...state, rank } : { state: "waiting", on: null, since: state.since };

// La préparation d'un ticket telle qu'une lecture la rend (docs/reading.md) :
// les questions du Pilote (décision 95), chaque version de chaque fichier, le
// texte et les sous-tâches de la dernière, et qui doit l'étape suivante.
export function preparationReading(prep: Preparation, questions: Request[], revisions: Revision[], comments: Comment[], extra: { changing?: ChangeStamp | null; rank?: number | null } = {}) {
  const versions = (file: RevisionFile) => {
    const inReview = reviewDepositedRevisions(file, comments);
    return revisions.filter((r) => r.file === file).sort((a, b) => a.revision - b.revision)
    .map((r) => ({
      revision: r.revision, writtenAt: r.at, note: r.note, approvedAt: r.approvedAt, approvedBy: r.approvedBy,
      // T-162 : le Pilote a déposé cette version pendant la relecture (note de forge) ; absent sinon, et d'un hôte plus ancien.
      ...(inReview.has(r.revision) ? { depositedInReview: true as const } : {}),
      // Comment elle a été approuvée (T-133) : par un geste (qui, quand) ou par une option (le nom réservé, qui l'avait cochée).
      approval: approvalOf(r), ...(approvalOf(r)?.kind === "automatic" ? { notice: AUTO_APPROVAL_NOTICE } : {}),
    }));
  };
  return {
    phase: prep.phase, since: prep.at, openedBy: prep.openedBy, interviewEnded: prep.interviewEndedAt !== null,
    pilot: pilotWithRank(pilotState(prep, questions, comments, { changing: extra.changing, revisions }), extra.rank ?? null),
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
