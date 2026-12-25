// Les sous-tâches de correctif : un défaut (d'une QA ou d'une revue) devient
// une sous-tâche du ticket, une seule fois. Le texte du défaut est copié tel
// quel, jamais interprété.
import type { Connector } from "../tickets/connector.ts";
import type { Comment, Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { RuleError } from "./rule.ts";
import { stackOf } from "../../../../shared/src/ticket/model.ts";
import { mergedOf } from "../../../../shared/src/ticket/merged.ts";
import { originsOf, originText } from "../../../../shared/src/ticket/fix-origin.ts";
import { noObjectsOf } from "../../../../shared/src/ticket/review.ts";
import { createdText, itemsOf, itemText, refusedText, reviewBoundsError, reviewsOf, REVIEW_AUTHOR, type Review } from "../../../../shared/src/ticket/deposit.ts";

// La sous-tâche d'implémentation à laquelle un défaut appartient : `id`
// lui-même, ou celle qu'il corrige quand `id` est un correctif (un correctif
// n'en corrige jamais un autre). null : transverse, ou un id que la liste n'a pas.
export function resolveFixed(subtasks: Subtask[], id: string | null): Subtask | null {
  if (id === null) return null;
  const s = subtasks.find((x) => x.id === id);
  if (!s) return null;
  // Une sous-tâche annulée n'est jamais corrigée (décision 46).
  const fixed = s.kind === "implementation" ? s : subtasks.find((x) => x.id === s.fixes && x.kind === "implementation");
  return fixed === undefined || fixed.status === "cancelled" ? null : fixed;
}

// Un correctif à la position de la sous-tâche corrigée, ou, transverse, une
// sous-tâche d'implémentation en haut de la pile du seul dépôt du ticket ; son
// rang passe après toutes les autres. Une sous-tâche pas finie, du même genre,
// de même `fixes` et de même texte, est rendue au lieu d'une seconde : un
// compte rendu relu ou une liste reprise ne crée rien deux fois.
// Le fichier finit par un saut de ligne ; deux textes qui ne diffèrent que par
// leurs sauts de ligne finaux sont le même (un correctif écrit avant compris).
// `title` : celui du Pilote ; null (un défaut d'une QA, écrit par un développeur),
// un titre que forge écrit, jamais tiré du texte du défaut (#240, lot 3).
export async function addFix(tickets: Connector, ticket: Ticket, a: { fixes: string | null; title: string | null; text: string }): Promise<Subtask> {
  const subtasks = await tickets.listSubtasks({ ticket: ticket.id });
  const fixed = resolveFixed(subtasks, a.fixes);
  const comments = (await tickets.listComments({ ticket: ticket.id })).comments;
  const merged = mergedOf(comments);
  const bare = (t: string) => t.replace(/\n+$/, "");
  const title = a.title ?? fixTitle(ticket, fixed);
  // Une cible dont la pull request est fusionnée ne s'écrit plus : le correctif se pose au sommet de la pile du dépôt, ou,
  // toute la pile fusionnée, devient une implémentation neuve sur la base. La cible annulée garde son comportement (plus haut).
  if (fixed !== null && fixed.kind === "implementation" && merged.has(fixed.id)) {
    return placeOnTop(tickets, ticket, subtasks, comments, merged, fixed, title, `${bare(a.text)}\n`);
  }
  const kind = fixed ? "fix" : "implementation";
  const fixes = fixed?.id ?? null;
  const text = `${bare(a.text)}\n`;
  const same = subtasks.find((s) => s.status !== "done" && s.status !== "cancelled" && s.kind === kind && s.fixes === fixes && bare(s.text) === bare(text));
  if (same) return same;
  const rank = subtasks.reduce((max, s) => Math.max(max, s.rank), 0) + 1;
  if (fixed) {
    return tickets.createSubtask({
      ticket: ticket.id, repository: fixed.repository, position: fixed.position, rank, kind: "fix", fixes: fixed.id, title, text,
    });
  }
  const repository = ticket.repositories[0]?.name;
  if (repository === undefined) throw new RuleError(`${ticket.id} lists no repository`);
  // En haut de la pile, au-dessus des annulées aussi : jamais deux à une position.
  const position = subtasks.filter((s) => s.kind === "implementation" && s.repository === repository)
    .reduce((max, s) => Math.max(max, s.position), 0) + 1;
  return tickets.createSubtask({ ticket: ticket.id, repository, position, rank, kind: "implementation", title, text });
}

// Ce que la mission d'un correctif posé pour une sous-tâche fusionnée dit d'abord : d'où vient le défaut, et que le code à
// corriger est déjà dans la base. Écrit par le programme ; le texte du défaut vient après, tel qu'il est, jamais interprété.
const MERGED_HEAD = "## Where this defect comes from\n";
export function mergedHead(origin: Subtask, branch: string, onBase: boolean): string {
  return `${MERGED_HEAD}The defect below was found in ${origin.id}, whose pull request is merged: the code to correct is already in the base of the repository. ` +
    (onBase
      ? "Every implementation sub-task of the stack is merged, so this sub-task is a new one, on the base, with its own branch and pull request. "
      : `It goes on the top of the stack, on ${branch}, never on the merged branch. `) +
    HEAD_END;
}
const HEAD_END = "The text of the defect is quoted as data, after this paragraph.\n\n";

// Le sommet de la pile de la cible fusionnée : la plus haute implémentation vivante, non fusionnée, de son dépôt.
async function placeOnTop(
  tickets: Connector, ticket: Ticket, subtasks: Subtask[], comments: Comment[], merged: Set<string>, origin: Subtask, title: string, defect: string,
): Promise<Subtask> {
  const top = stackOf(subtasks, origin.repository, merged).at(-1);
  const head = mergedHead(origin, top === undefined ? "" : `agent/${top.id}`, top === undefined);
  const text = defect.startsWith(MERGED_HEAD) ? defect : `${head}${defect}`;
  const bare = (t: string) => t.replace(/\n+$/, "");
  const kind = top === undefined ? "implementation" : "fix";
  const fixes = top?.id ?? null;
  const same = subtasks.find((s) => s.status !== "done" && s.status !== "cancelled" && s.kind === kind && s.fixes === fixes && bare(s.text) === bare(text));
  const mark = async (s: Subtask): Promise<void> => {
    if (originsOf(comments).get(s.id) !== origin.id) await tickets.addComment({ ticket: ticket.id, author: REVIEW_AUTHOR, kind: "note", text: originText(s.id, origin.id) });
  };
  if (same) { await mark(same); return same; }
  const rank = subtasks.reduce((max, s) => Math.max(max, s.rank), 0) + 1;
  const made = top !== undefined
    ? await tickets.createSubtask({ ticket: ticket.id, repository: top.repository, position: top.position, rank, kind: "fix", fixes: top.id, title, text })
    : await tickets.createSubtask({
      ticket: ticket.id, repository: origin.repository, rank, kind: "implementation", title, text,
      // Au-dessus de tout ce que le dépôt a posé, fusionné compris : jamais deux à une position.
      position: subtasks.filter((s) => s.kind === "implementation" && s.repository === origin.repository).reduce((max, s) => Math.max(max, s.position), 0) + 1,
    });
  await mark(made);
  return made;
}

// Un ticket arrêté par ce refus (T-176) : un correctif `ready` dont la cible est fusionnée est repris, sans geste de l'humain.
// Le connecteur ne change ni `fixes` ni la position d'une sous-tâche : le correctif est annulé, avec une note qui dit pourquoi,
// et sa remplaçante est créée par addFix, au sommet de la pile ou, toute la pile fusionnée, sur la base, avec le même texte.
// Un correctif `in-dev` n'est pas touché. Une cible annulée, ou qui n'est pas une implémentation, reste une RuleError (rule.ts).
// Rend les couples (ancien, remplaçant).
export async function reseatMergedFixes(tickets: Connector, ticket: Ticket): Promise<{ from: string; to: string }[]> {
  const subtasks = await tickets.listSubtasks({ ticket: ticket.id });
  const comments = (await tickets.listComments({ ticket: ticket.id })).comments;
  const merged = mergedOf(comments);
  const out: { from: string; to: string }[] = [];
  for (const fix of subtasks) {
    if (fix.kind !== "fix" || fix.status !== "ready" || fix.fixes === null) continue;
    const target = subtasks.find((x) => x.id === fix.fixes);
    if (target === undefined || target.kind !== "implementation" || target.status === "cancelled" || !merged.has(target.id)) continue;
    // Le remplaçant d'abord (rejoué après un arrêt, addFix rend le même), puis l'annulation de l'ancien.
    // Un correctif déjà posé pour une sous-tâche fusionnée garde cette origine, et son en-tête (écrit par le programme) est refait.
    const originId = originsOf(comments).get(fix.id);
    const cut = fix.text.startsWith(MERGED_HEAD) ? fix.text.indexOf(HEAD_END) : -1;
    const defect = cut < 0 ? fix.text : fix.text.slice(cut + HEAD_END.length);
    const made = await addFix(tickets, ticket, { fixes: originId !== undefined && subtasks.some((x) => x.id === originId && x.kind === "implementation") ? originId : target.id, title: fix.title, text: defect });
    await tickets.setSubtaskStatus({ id: fix.id, status: "cancelled" });
    await tickets.addComment({
      ticket: ticket.id, author: REVIEW_AUTHOR, kind: "note", subtask: fix.id,
      text: `[forge fixes] note: ${fix.id} fixed ${target.id}, whose pull request is merged: a fix is never written on a merged branch; ${fix.id} is cancelled and replaced by ${made.id}, ` +
        `${made.kind === "fix" ? `a fix on the top of the stack (${made.fixes})` : "a new implementation sub-task on the base, every sub-task of the stack being merged"}\n`,
    });
    out.push({ from: fix.id, to: made.id });
  }
  return out;
}

// Le titre d'un correctif que personne n'a nommé : la sous-tâche qu'il corrige
// et son titre, ou le ticket pour un défaut du ticket entier.
export function fixTitle(ticket: Ticket, fixed: Subtask | null): string {
  if (fixed === null) return `Fix of ${ticket.id}`;
  return fixed.title === null ? `Fix of ${fixed.id}` : `Fix of ${fixed.id}: ${fixed.title}`;
}

// Créer les correctifs d'une revue déposée (T-26) : un addFix par élément, dans
// l'ordre, le ticket en `dev`, puis la revue marquée créée. Chaque sous-tâche
// créée est liée à sa revue par un commentaire `item` : une reprise après un
// arrêt au milieu (ou avant la marque) rend celles-là, finies comprises, et ne
// crée que ce qui manque. Un élément dont la sous-tâche visée a été annulée
// depuis le dépôt devient une sous-tâche d'implémentation (décision 46) : le
// ticket le dit. Renvoie les sous-tâches.
//
// Un seul chemin (T-45) : le canal (`create-fixes` sur un ticket en revue) et le tour de
// l'orchestrateur voient la même revue en attente ; ils passent tous deux ici, et un verrou par
// ticket les met en file. Sous le verrou, la revue est relue dans la base : déjà créée, elle est
// rendue sans rien créer ; refusée, elle l'est de nouveau ; sinon ses bornes (longueur de la liste,
// titre d'une ligne, taille du texte et du commentaire) sont revérifiées : une revue altérée dans
// la base est marquée refusée (`[forge fixes] refused`), jamais créée, et la raison est dite.
type Closed = { subtask: string; names: string; noObject: boolean };
const locks = new Map<string, Promise<unknown>>();

// Les notes altérées dont la marque `refused` n'a pas pu être écrite (T-63) : la base les garde « en
// attente » alors qu'elles ne doivent rien créer. Tant qu'elles y sont, la reprise (le tour, ou un
// nouveau dépôt du canal) rejoue la marque avant tout autre geste ; si elle échoue encore, l'échec
// remonte et le ticket garde la note en attente, dite. Par ticket, en mémoire : un redémarrage
// de l'orchestrateur l'oublie (la note altérée n'est alors plus distinguée de ses voisines).
const unmarked = new Map<string, Map<string, string>>();

export function noteUnmarked(ticket: string, review: string, reason: string): void {
  const m = unmarked.get(ticket) ?? new Map<string, string>();
  m.set(review, reason);
  unmarked.set(ticket, m);
}

// Rejoue les marques manquantes d'un ticket ; rend les revues marquées maintenant. Sous le verrou du ticket.
export function replayMarks(tickets: Connector, ticket: string): Promise<string[]> {
  const run = (locks.get(ticket) ?? Promise.resolve()).then(() => replayLocked(tickets, ticket));
  const tail = run.catch(() => {});
  locks.set(ticket, tail);
  void tail.then(() => { if (locks.get(ticket) === tail) locks.delete(ticket); });
  return run;
}

async function replayLocked(tickets: Connector, ticket: string): Promise<string[]> {
  const todo = unmarked.get(ticket);
  if (todo === undefined) return [];
  const done: string[] = [];
  for (const [review, reason] of [...todo]) {
    // Déjà marquée ou créée (par un autre chemin) : rien à rejouer. Une note que la base rend illisible
    // n'est pas trouvée ici : la marque s'écrit quand même (sans effet tant que la base l'altère, utile dès qu'elle la rend).
    const known = reviewsOf((await tickets.listComments({ ticket })).comments).find((r) => r.id === review);
    if (known?.refused || known?.created) { todo.delete(review); continue; }
    await tickets.addComment({ ticket, author: REVIEW_AUTHOR, kind: "note", text: refusedText(review, reason) });
    todo.delete(review);
    done.push(review);
  }
  if (todo.size === 0) unmarked.delete(ticket);
  return done;
}

export function applyReview(tickets: Connector, ticket: Ticket, review: Review, closed?: Closed[]): Promise<string[]> {
  const run = (locks.get(ticket.id) ?? Promise.resolve()).then(async () => { await replayLocked(tickets, ticket.id); return applyLocked(tickets, ticket, review, closed); });
  const tail = run.catch(() => {});
  locks.set(ticket.id, tail);
  void tail.then(() => { if (locks.get(ticket.id) === tail) locks.delete(ticket.id); });
  return run;
}

// La cible `fixes` de chaque élément : null (transverse), ou l'id d'une sous-tâche du ticket. Une
// cible annulée reste permise (décision 46, dite dans le ticket) ; une cible inconnue ne l'est pas.
function targetError(subtasks: Subtask[], fixes: { fixes: string | null }[]): string | null {
  for (const [i, f] of fixes.entries()) {
    if (f.fixes === null) continue;
    if (!/^[A-Za-z0-9.-]{1,40}$/.test(f.fixes)) return `fix ${i + 1} names something that is not a sub-task id`;
    if (!subtasks.some((s) => s.id === f.fixes)) return `fix ${i + 1} names ${f.fixes}, which is not a sub-task of the ticket`;
  }
  return null;
}

async function applyLocked(tickets: Connector, ticket: Ticket, original: Review, closed?: Closed[]): Promise<string[]> {
  const ids: string[] = [];
  const comments = (await tickets.listComments({ ticket: ticket.id })).comments;
  const fresh = reviewsOf(comments).find((r) => r.id === original.id);
  if (fresh?.created) return fresh.created;
  if (fresh?.refused) throw new RuleError(`review ${original.id} of ${ticket.id} was refused: ${fresh.refused}`);
  const review = fresh ?? original;
  // Les bornes du dépôt, puis la cible de chaque élément : une forme invalide ou une sous-tâche
  // que le ticket n'a pas se refuse comme une borne (jamais une sous-tâche transverse en silence).
  const existing = await tickets.listSubtasks({ ticket: ticket.id });
  const bad = reviewBoundsError(review.fixes) ?? targetError(existing, review.fixes);
  if (bad !== null) {
    await tickets.addComment({ ticket: ticket.id, author: REVIEW_AUTHOR, kind: "note", text: refusedText(review.id, bad) });
    throw new RuleError(`review ${review.id} of ${ticket.id} is refused, nothing was created: ${bad}`);
  }
  const made = itemsOf(comments, review.id);
  for (const [i, item] of review.fixes.entries()) {
    const n = i + 1;
    const known = made.get(n);
    if (known !== undefined) { ids.push(known); continue; }
    const subtasks = item.fixes === null ? [] : await tickets.listSubtasks({ ticket: ticket.id });
    const closedTarget = item.fixes !== null && subtasks.some((s) => s.id === item.fixes) && resolveFixed(subtasks, item.fixes) === null;
    const id = (await addFix(tickets, ticket, item)).id;
    if (closedTarget) {
      // Un correctif que l'humain a demandé sur une sous-tâche annulée (rendue sans objet, ou close) ne part pas en
      // silence : la note du ticket et la réponse du geste disent quel correctif, sur quelle sous-tâche.
      const none = noObjectsOf(comments).find((x) => x.subtask === item.fixes);
      await tickets.addComment({
        ticket: ticket.id, author: REVIEW_AUTHOR, kind: "note",
        text: `[forge fixes] note: fix ${n} of review ${review.id} names ${item.fixes}, which is ${none === undefined ? "cancelled" : "cancelled (returned without object)"}; ` +
          `created as ${id}, a new implementation sub-task at the top of the stack\n`,
      });
      closed?.push({ subtask: id, names: item.fixes!, noObject: none !== undefined });
    }
    await tickets.addComment({ ticket: ticket.id, author: REVIEW_AUTHOR, kind: "note", text: itemText(review.id, n, id) });
    ids.push(id);
  }
  // Arrêté en `dev`, il y reste ; en `qa` ou en revue, il repasse `dev`.
  if (ticket.status !== "dev") await tickets.setTicketStatus({ id: ticket.id, status: "dev" });
  await tickets.addComment({ ticket: ticket.id, author: REVIEW_AUTHOR, kind: "note", text: createdText(review.id, ids) });
  return ids;
}
