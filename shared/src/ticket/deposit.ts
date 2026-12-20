// La revue de l'humain, gardée dans le ticket dès que le Pilote la dépose (T-26) :
// un commentaire de l'orchestrateur dont la première ligne est
// `[forge fixes] received` et dont le reste est la liste des correctifs en JSON ;
// une fois les correctifs créés, un second commentaire `[forge fixes] created
// <id du dépôt>: <sous-tâches>`. Un dépôt sans commentaire `created` est en
// attente. Le connecteur ne change pas : ce sont des commentaires.
import type { Comment } from "./model.ts";

export const REVIEW_AUTHOR = "orchestrator";
export type DepositedFix = { fixes: string | null; title: string; text: string };
// `refused` : la raison du refus d'une revue relue hors bornes (une note `[forge fixes] refused`) ;
// une revue refusée n'est plus en attente et ne crée rien, mais elle reste visible de l'humain
// (T-45) jusqu'à ce qu'une revue plus récente soit déposée ou qu'elle soit écartée (`discarded`,
// une note `[forge fixes] discarded`).
export type Review = { id: string; fixes: DepositedFix[]; created: string[] | null; refused?: string | null; discarded?: boolean; discardedReason?: string | null };

const RECEIVED = "[forge fixes] received";
const REFUSED = /^\[forge fixes\] refused ([^\s:]{1,64}): (.{1,500})$/;
// La raison du Pilote suit (T-63) ; une note d'avant, sans raison, se lit toujours.
const DISCARDED = /^\[forge fixes\] discarded ([^\s:]{1,64})(?:: (.{1,500}))?$/;
const CREATED = /^\[forge fixes\] created ([^\s:]{1,64}): ((?:[A-Za-z0-9.-]{1,40})(?: [A-Za-z0-9.-]{1,40})*)$/;

// Les bornes d'une revue, une seule fois pour le canal (qui les applique au dépôt) et pour
// `applyReview` (qui les réapplique à la revue relue dans la base). REVIEW_COMMENT_MAX : la
// taille du commentaire qui porte la revue, en octets ; au-delà, le dépôt est refusé (un
// gestionnaire de tickets borne souvent un commentaire ; docs/connector.md le dit).
export const REVIEW_COMMENT_MAX = 262_144;
export const FIXES_MAX = 20;
export const FIX_TITLE_MAX = 200;
export const FIX_TEXT_MAX = 65_536;
const LINE_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const bytes = (t: string): number => Buffer.byteLength(t, "utf8");

// Ce qui, dans une revue, dépasse les bornes du dépôt (longueur de la liste, titre d'une ligne,
// taille du texte, taille du commentaire), ou null : une revue relue de la base n'est créée
// qu'après ce contrôle, jamais sur sa seule forme.
export function reviewBoundsError(fixes: DepositedFix[]): string | null {
  if (fixes.length < 1 || fixes.length > FIXES_MAX) return `the list has ${fixes.length} fixes, at most ${FIXES_MAX}`;
  for (const [i, f] of fixes.entries()) {
    if (f.title.trim() === "" || LINE_CONTROL.test(f.title) || bytes(f.title) > FIX_TITLE_MAX) return `the title of fix ${i + 1} is not one line of 1 to ${FIX_TITLE_MAX} bytes`;
    if (f.text.trim() === "" || bytes(f.text) > FIX_TEXT_MAX) return `the text of fix ${i + 1} is empty or longer than ${FIX_TEXT_MAX} bytes`;
  }
  if (bytes(receivedText(fixes)) > REVIEW_COMMENT_MAX) return `the review is longer than ${REVIEW_COMMENT_MAX} bytes`;
  return null;
}

export const refusedText = (review: string, reason: string): string => `[forge fixes] refused ${review}: ${reason.replace(/\s+/g, " ").slice(0, 500)}\n`;

// Écarter une revue refusée dit pourquoi (T-63) : l'humain la lit dans le ticket et dans le compte rendu.
export const discardedText = (review: string, reason?: string): string =>
  reason === undefined ? `[forge fixes] discarded ${review}\n` : `[forge fixes] discarded ${review}: ${reason.replace(/\s+/g, " ").trim().slice(0, 500)}\n`;

export const receivedText = (fixes: DepositedFix[]): string => `${RECEIVED}\n${JSON.stringify(fixes)}\n`;
export const createdText = (review: string, ids: string[]): string => `[forge fixes] created ${review}: ${ids.join(" ")}\n`;

const isFix = (x: unknown): x is DepositedFix => {
  if (typeof x !== "object" || x === null) return false;
  const f = x as Record<string, unknown>;
  return (f.fixes === null || typeof f.fixes === "string") && typeof f.title === "string" && typeof f.text === "string";
};

// Chaque sous-tâche créée pour une revue est liée à elle par un commentaire
// `[forge fixes] item <id de la revue> <n>: <sous-tâche>` (n : rang de l'élément,
// depuis 1), écrit tout de suite après sa création : une reprise après un arrêt
// la retrouve, quel que soit l'état de la sous-tâche (finie comprise).
export const itemText = (review: string, n: number, subtask: string): string => `[forge fixes] item ${review} ${n}: ${subtask}\n`;
const ITEM = /^\[forge fixes\] item ([^\s:]{1,64}) (\d{1,3}): ([A-Za-z0-9.-]{1,40})$/;

// Les sous-tâches déjà créées pour une revue : rang de l'élément -> sous-tâche.
export function itemsOf(comments: Comment[], review: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const c of comments) {
    if (c.author !== REVIEW_AUTHOR || c.kind !== "note") continue;
    const m = ITEM.exec(c.text.split("\n", 1)[0] ?? "");
    if (m && m[1] === review) out.set(Number(m[2]), m[3]!);
  }
  return out;
}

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
        if (Array.isArray(list) && list.length > 0 && list.every(isFix)) out.push({ id: c.id, fixes: list, created: null, refused: null });
      } catch {}
      continue;
    }
    const m = CREATED.exec(first);
    const r = m && out.find((x) => x.id === m[1]);
    if (m && r) r.created = m[2]!.split(" ");
    const x = REFUSED.exec(first);
    const q = x && out.find((y) => y.id === x[1]);
    if (x && q) q.refused = x[2]!;
    const dm = DISCARDED.exec(first);
    const dr = dm && out.find((y) => y.id === dm[1]);
    if (dm && dr) { dr.discarded = true; dr.discardedReason = dm[2] ?? null; }
  }
  return out;
}

// Les revues déposées dont les correctifs ne sont pas encore créés.
export const pendingReviews = (comments: Comment[]): Review[] => reviewsOf(comments).filter((r) => r.created === null && !r.refused);

// Les revues refusées que l'humain n'a ni redéposées ni écartées (T-45) : une revue refusée reste
// visible, avec sa raison, tant qu'aucune revue plus récente n'est déposée (redéposée : la dernière revue du ticket seule peut rester refusée)
// et qu'elle n'est pas écartée. Elle ne crée rien et ne retient pas le ticket.
export function refusedReviews(comments: Comment[]): Review[] {
  const all = reviewsOf(comments);
  return all.filter((r, i) => r.created === null && !!r.refused && !r.discarded && i === all.length - 1);
}

// Les revues refusées puis écartées par le Pilote, jamais créées (T-63) : ce que l'humain ne voit plus
// dans ses lectures et doit donc lire dans le compte rendu, avec ce qui a été retiré et pourquoi.
export const discardedReviews = (comments: Comment[]): Review[] => reviewsOf(comments).filter((r) => r.created === null && !!r.refused && r.discarded === true);

export function discardedLine(r: Review): string {
  const titles = r.fixes.map((f) => `"${f.title}"`).join(", ");
  return `Review ${r.id} was refused by forge (${r.refused}) and the Pilot discarded it (${r.discardedReason ?? "no reason given"}): ` +
    `nothing was created from its ${r.fixes.length} fix${r.fixes.length === 1 ? "" : "es"} (${titles}); deposit them again if you still want them.`;
}

// Ce que attend une revue déposée (T-26) : la fin d'un replacement (une sous-tâche
// `rebase` pas finie), la fin du développement en cours, le délai de la QA, la
// réponse de l'humain à une demande ouverte, ou le prochain tour de l'orchestrateur
// (le ticket est en revue : il les crée). Sur un ticket annulé ou terminé, elle
// n'attend plus rien : elle est close (jamais créée, jamais affichée comme déposée).
export type FixesWait = "replacement" | "development" | "qa" | "answer" | "creation" | "closed";

export function fixesWait(status: string, o: { rebasing: boolean; waiting: number }): FixesWait {
  if (status === "cancelled" || status === "done") return "closed";
  if (status === "human-review" || status === "pr-review") return "creation";
  if (o.waiting > 0) return "answer";
  if (status === "qa") return "qa";
  return o.rebasing ? "replacement" : "development";
}

// Ce que les lectures disent : le nombre de correctifs qui attendent (0 sur un ticket clos).
export const pendingFixCount = (comments: Comment[], wait: FixesWait = "development"): number =>
  wait === "closed" ? 0 : pendingReviews(comments).reduce((n, r) => n + r.fixes.length, 0);
