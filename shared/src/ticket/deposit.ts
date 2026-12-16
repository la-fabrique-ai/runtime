// La revue de l'humain, gardée dans le ticket dès que le Pilote la dépose (T-26) :
// un commentaire de l'orchestrateur dont la première ligne est
// `[forge deposit] received` et dont le reste est la liste des correctifs en JSON ;
// une fois les correctifs créés, un second commentaire `[forge deposit] created
// <id du dépôt>: <sous-tâches>`. Un dépôt sans commentaire `created` est en
// attente. Le connecteur ne change pas : ce sont des commentaires.
import type { Comment } from "./model.ts";

export const REVIEW_AUTHOR = "orchestrator";
export type DepositedFix = { fixes: string | null; title: string; text: string };
export type Review = { id: string; fixes: DepositedFix[]; created: string[] | null };

const RECEIVED = "[forge deposit] received";
const CREATED = /^\[forge deposit\] created ([0-9]+): ((?:[A-Za-z0-9.-]{1,40})(?: [A-Za-z0-9.-]{1,40})*)$/;

export const receivedText = (fixes: DepositedFix[]): string => `${RECEIVED}\n${JSON.stringify(fixes)}\n`;
export const createdText = (review: string, ids: string[]): string => `[forge deposit] created ${review}: ${ids.join(" ")}\n`;

const isFix = (x: unknown): x is DepositedFix => {
  if (typeof x !== "object" || x === null) return false;
  const f = x as Record<string, unknown>;
  return (f.fixes === null || typeof f.fixes === "string") && typeof f.title === "string" && typeof f.text === "string";
};

// Les revues d'un ticket, de la plus ancienne à la plus récente. Un commentaire
// illisible est ignoré : il ne retient jamais le ticket.
export function reviewsOf(comments: Comment[]): Review[] {
  const out: Review[] = [];
  for (const c of comments) {
    if (c.author !== REVIEW_AUTHOR || c.kind !== "note") continue;
    const [first, rest] = [c.text.split("\n", 1)[0] ?? "", c.text.slice((c.text.indexOf("\n") + 1) || c.text.length)];
    if (first === RECEIVED) {
      try {
        const list: unknown = JSON.parse(rest);
        if (Array.isArray(list) && list.length > 0 && list.every(isFix)) out.push({ id: c.id, fixes: list, created: null });
      } catch {}
      continue;
    }
    const m = CREATED.exec(first);
    const r = m && out.find((x) => x.id === m[1]);
    if (m && r) r.created = m[2]!.split(" ");
  }
  return out;
}

// Les revues déposées dont les correctifs ne sont pas encore créés.
export const pendingReviews = (comments: Comment[]): Review[] => reviewsOf(comments).filter((r) => r.created === null);

// Ce que les lectures disent : le nombre de correctifs qui attendent.
export const pendingFixCount = (comments: Comment[]): number => pendingReviews(comments).reduce((n, r) => n + r.fixes.length, 0);
