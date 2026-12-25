// T-162 : le Pilote dépose une nouvelle version pendant la relecture, avec une borne. Ce qui se calcule des faits du ticket, sans rien écrire.
import { AUTO_APPROVER } from "./approval.ts";
import type { Comment, Request, Revision, RevisionFile } from "./model.ts";
import { FORGE_NOTE_AUTHOR, isHumanText } from "./preparation.ts";

// Au plus ce nombre de versions d'un fichier déposées en relecture entre deux traces de l'humain (la spec et le découpage ont chacun leur compte).
export const REVIEW_DEPOSITS_MAX = 3;

// La note de forge que `propose-spec` et `propose-split` écrivent à chaque dépôt en relecture : son auteur est celui de l'orchestrateur,
// que le Pilote n'a aucun verbe pour écrire (son `comment` écrit sous « pilot »).
export const REVIEW_DEPOSIT_MARK = "[forge review-deposit]";
export const reviewDepositLine = (file: RevisionFile, revision: number): string => `${REVIEW_DEPOSIT_MARK} ${file} ${revision}`;

const ms = (t: string): number => Date.parse(t);

// La dernière trace que seul le canal de l'humain écrit : un de ses textes (commentaire, précision, demande de changement), la réponse
// à une question, une approbation donnée par un geste (jamais celle de l'option automatique, ni rien que le Pilote écrive).
export function lastHumanTrace(questions: Request[], revisions: Revision[], comments: Comment[]): string | null {
  const times = [
    ...comments.filter(isHumanText).map((c) => c.at),
    ...questions.flatMap((q) => (q.answeredAt === null ? [] : [q.answeredAt])),
    ...revisions.flatMap((r) => (r.approvedAt === null || r.approvedBy === AUTO_APPROVER ? [] : [r.approvedAt])),
  ];
  return times.reduce<string | null>((a, t) => (a === null || ms(t) > ms(a) ? t : a), null);
}

// Les dépôts en relecture d'un fichier depuis la dernière trace de l'humain.
export function reviewDepositsSince(file: RevisionFile, questions: Request[], revisions: Revision[], comments: Comment[]): number {
  const since = lastHumanTrace(questions, revisions, comments);
  const head = `${REVIEW_DEPOSIT_MARK} ${file} `;
  return comments.filter((c) =>
    c.author === FORGE_NOTE_AUTHOR && c.kind === "note" && c.subtask == null && c.text.split("\n", 1)[0]!.startsWith(head) && (since === null || ms(c.at) > ms(since)),
  ).length;
}
