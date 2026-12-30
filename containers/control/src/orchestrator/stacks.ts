import type {
  Connector,
} from "../tickets/connector.ts";
import {
  BASE_NOT_MERGED,
  HostError,
  HostLost,
} from "./host-client.ts";
import type {
  HostApi,
} from "./host-client.ts";
import {
  type AlignOutcome,
  type ReplaceOutcome,
  type StackBranch,
} from "../../../../shared/src/container-api/missions.ts";
import {
  mergedOf,
  hasLeftover,
  leftoverOf,
  mergedText,
  provenOf,
} from "../../../../shared/src/ticket/merged.ts";
import {
  alignSettledText,
  pendingAlignments,
  signedTipOf,
} from "../../../../shared/src/ticket/aligned.ts";
import {
  allMerged,
  branchInBase,
  releaseQa,
  retireMerged,
} from "./merge-learned.ts";
import {
  live,
} from "../../../../shared/src/ticket/model.ts";
import type {
  QaCandidate,
} from "./rule.ts";
import {
  beforeLine,
} from "./replacement-qa.ts";
import {
  VERDICT_AUTHOR,
  VERDICT_LINE,
} from "../../../../shared/src/ticket/verdicts.ts";
import {
  closeWithoutObject,
} from "./returns.ts";
import { inBaseReason } from "../../../../shared/src/ticket/pr-closing.ts";
import {
  rereadAgentText,
  rereadDue,
} from "./reread.ts";
import {
  codeOf,
  local,
  message,
  say,
  type TickReport,
} from "./tick.ts";

// Replace une pile périmée, de la branche `stale` vers le haut (T-42) : chaque
// branche se rejoue sur sa base par le programme de l'hôte, sans mission ni
// exécuteur, jusqu'à la première qui a besoin d'un agent (un conflit, un commit
// devenu vide, une branche inhabituelle) : seule celle-là est renvoyée, et celles
// au-dessus attendent qu'il ait fini (le ticket repasse `qa`, la cascade reprend).
// Aucun test ne tourne ici : la QA les lance une fois, sur le sommet de la pile.
// Une branche qu'un exécuteur tient n'est jamais replacée sous lui.
// `all` : toute la pile est posée ; `agent` : une branche est renvoyée à un agent ;
// `held`/`failed` : rien de plus ce tour-ci (un exécuteur la tient ; l'hôte n'a pas répondu).
type Replaced = "all" | "agent" | "held" | "failed" | "closed";

export async function replaceFrom(
  tickets: Connector, host: HostApi, q: QaCandidate, stale: number, report: TickReport, held: Set<string>, settled: Set<string>,
): Promise<Replaced> {
  for (let i = stale; i < q.stack.length; i++) {
    const b = q.stack[i]!;
    if (held.has(q.subtasks[i]!.id)) return "held";
    let out: ReplaceOutcome;
    try {
      out = await host.replace(b);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      say(report, "host-error", `${q.ticket.id}: replace ${b.branch}: ${e.message}`);
      // Une réponse perdue : l'hôte a pu replacer ; le tour suivant relit la pile.
      // La pile relue sera à jour, sans rien qui dise qu'un replacement a eu lieu :
      // la marque ci-dessous (écrite dans le ticket, qui survit à un arrêt du
      // contrôle) fait écrire la note à la reprise (`settleLostReplays`).
      // Toute réponse perdue (délai, connexion fermée, réponse illisible), pas seulement le délai : l'hôte a
      // pu replacer dans les deux cas. Un refus de l'hôte est une réponse : l'hôte n'a rien fait.
      if (e instanceof HostLost) {
        settled.delete(q.ticket.id);
        await markLostReplay(tickets, q, i, report, b);
        return "failed";
      }
      // La branche du dessous n'est pas encore prouvée fusionnée (T-126) : aucun agent n'y peut rien (il n'aurait
      // rien à rejouer, et ne pourrait pas rendre sa mission). Le tour suivant redemande à l'hôte.
      if (e.code === BASE_NOT_MERGED) return "failed";
      await sendBack(tickets, q, i, report, `[forge rebase] ${b.branch} goes to an agent: the program could not replace it on ${b.base}: ${e.message.split("\n", 1)[0]}`);
      return "agent";
    }
    if (out.kind === "no-object") {
      // Tous ses commits sont déjà dans sa base : close sans objet, sans mission. La pile change :
      // le tour suivant la relit, et replace ce qui est au-dessus.
      const s = q.subtasks[i]!;
      // Une sous-tâche déjà livrée (elle a une PR) dont tous les commits sont dans sa base est
      // fusionnée, pas sans objet (T-72) : le dépôt de l'hôte le dit (le rejeu vide couvre la fusion
      // simple, le sommet dans le socle et l'écrasement), et `forge sync` ne lit pas tous les états
      // ni ne passe toujours avant ce tour. La fermer sans objet la ferait annuler ; l'attendre
      // laisserait un ticket `qa` ou `dev` coincé. L'orchestrateur la note fusionnée lui-même.
      // Seulement sur `origin/<base du ticket>` : sur une base `agent/<dessous>`, un rejeu vide dit que la
      // branche du dessous porte ses commits, pas qu'ils sont fusionnés ; cette sous-tâche reste sans objet.
      if (s.pr !== null && b.base.startsWith("origin/")) return await noteMergedByHost(tickets, host, q, i, report);
      try {
        await closeWithoutObject(tickets, host, report, q.ticket.id, s, inBaseReason(b.branch, b.base), "orchestrator", null);
      } catch (e) {
        if (!local(e)) throw e;
        say(report, codeOf(e), `${q.ticket.id}: ${s.id} without object: ${message(e)}`);
        return "failed";
      }
      return "closed";
    }
    if (out.kind === "needs-agent") {
      // La pile d'avant, lue par l'hôte avant que l'agent n'y touche : la QA qui suit la compare à celle d'après (T-118).
      const before = out.oldBase !== undefined && out.oldTip !== undefined ? `\n${beforeLine({ oldBase: out.oldBase, oldTip: out.oldTip })}` : "";
      await sendBack(tickets, q, i, report, `[forge rebase] ${b.branch} goes to an agent: ${out.detail} (${out.reason}), on ${b.base}, then QA again.${before}`);
      return "agent";
    }
    if (out.kind === "current") {
      // Posée sur sa base alors que sa fiche disait le contraire (un replacement
      // interrompu entre la réf et la fiche, que l'hôte vient de finir) : rien à
      // rejouer, et le ticket le dit.
      await noteOnce(tickets, q, i, report,
        `[forge replay] ${b.branch} already stands on ${b.base} (${out.onto.slice(0, 12)}): nothing to replay, its record is updated, then QA again.`);
    }
    if (out.kind === "replaced") {
      await noteOnce(tickets, q, i, report,
        `[forge replay] ${b.branch} replayed by the program on ${b.base} (${out.commits} commit${out.commits === 1 ? "" : "s"}, ${out.oldTip.slice(0, 12)} to ${out.tip.slice(0, 12)}), without an agent, then QA again.` +
        (out.oldBase === undefined ? "" : `\n${beforeLine({ oldBase: out.oldBase, oldTip: out.oldTip })}`));
      report.replaced.push(b.branch);
    }
  }
  return "all";
}

// La fusion que le dépôt de l'hôte a prouvée (T-72) : la note `[forge pr] merged:` que `pr-states` écrit,
// la sous-tâche `done`, son passage clos et son exécuteur libéré ; le ticket `done` sans QA quand toutes
// ses sous-tâches le sont. Rien d'une parole d'agent ni du poste : le rejeu est celui du programme de l'hôte.
// Le reste de la pile n'est pas touché ici : le tour suivant la relit sur sa nouvelle base (`closed`).
export async function noteMergedByHost(tickets: Connector, host: HostApi, q: QaCandidate, i: number, report: TickReport): Promise<Replaced> {
  const s = q.subtasks[i]!;
  try {
    const comments = (await tickets.listComments({ ticket: q.ticket.id })).comments;
    // La note vaut preuve (`host`) : l'hôte vient de prouver cette branche. Une note déjà écrite sur la seule parole du poste est
    // doublée d'une note après l'épreuve.
    const known = mergedOf(comments);
    const proven = provenOf(comments);
    if (!proven.has(s.id)) {
      await tickets.addComment({ ticket: q.ticket.id, author: "orchestrator", kind: "note", subtask: s.id, text: mergedText([s.id], new Map(), "host") });
      known.add(s.id);
      proven.add(s.id);
    }
    const all = await tickets.listSubtasks({ ticket: q.ticket.id });
    await retireMerged(tickets, host, q.ticket.id, all, [s.id]);
    // Le ticket ne finit que si chaque branche est prouvée : celles que seule la parole du poste a notées sont reprouvées ici ; une
    // qui ne l'est pas attend le tour de `closeMergedTickets`, le ticket reste tel quel.
    if (allMerged(all, known)) {
      for (const x of all.filter((y) => y.kind === "implementation" && y.status !== "cancelled" && !proven.has(y.id))) {
        if (!(await branchInBase(host, q.ticket, x, comments)).merged) break;
        await tickets.addComment({ ticket: q.ticket.id, author: "orchestrator", kind: "note", subtask: x.id, text: mergedText([x.id], new Map(), "host") });
        proven.add(x.id);
      }
    }
    // Du travail non livré (T-239) n'est jamais fermé en silence : le ticket reste tel quel.
    if (allMerged(all, proven) && !hasLeftover(all, comments)) {
      await tickets.setTicketStatus({ id: q.ticket.id, status: "done" });
      q.ticket.status = "done";
    }
  } catch (e) {
    if (!local(e) && !(e instanceof HostError)) throw e;
    say(report, e instanceof HostError ? "host-error" : codeOf(e), `${q.ticket.id}: ${s.id} merged: ${message(e)}`);
    return "failed";
  }
  return "closed";
}

const lostReplayNote = (b: StackBranch) =>
  `[forge replay] ${b.branch}: the host did not answer the replacement on ${b.base} in time; the next turn finds out whether it was done.`;

const firstLines = (comments: { author: string; subtask?: string | null; text: string }[], subtask: string) =>
  comments.filter((c) => c.author === "orchestrator" && c.subtask === subtask).map((c) => c.text.split("\n", 1)[0]!);

// La dernière marque de la branche est ouverte quand aucune note de résultat ne la suit.
// Une marque d'une tentative passée, réglée, n'ouvre rien : la tentative suivante écrit la sienne.
function lostReplayOpen(mine: string[], b: StackBranch): boolean {
  const mark = mine.lastIndexOf(lostReplayNote(b));
  if (mark < 0) return false;
  return !mine.slice(mark + 1).some((l) =>
    l.startsWith(`[forge replay] ${b.branch} replayed by the program on ${b.base} `) || l.startsWith(`[forge replay] ${b.branch} already stands on ${b.base} `));
}

// Écrit la marque d'une réponse perdue, une fois par tentative : pas de nouvelle marque tant que
// la dernière est ouverte, mais une marque déjà réglée (même branche, même base) ne compte plus.
async function markLostReplay(tickets: Connector, q: QaCandidate, i: number, report: TickReport, b: StackBranch): Promise<void> {
  try {
    const { comments } = await tickets.listComments({ ticket: q.ticket.id });
    if (lostReplayOpen(firstLines(comments, q.subtasks[i]!.id), b)) return;
    await tickets.addComment({ ticket: q.ticket.id, author: "orchestrator", kind: "note", subtask: q.subtasks[i]!.id, text: `${lostReplayNote(b)}\n` });
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: note on ${q.subtasks[i]!.id}: ${message(e)}`);
  }
}

// La reprise d'un replacement dont la réponse s'est perdue (délai, arrêt du
// contrôle après l'écriture de l'hôte) : pour chaque branche qui porte la marque
// de `replaceFrom` sans note de résultat écrite après elle, l'hôte est redemandé.
// Il répond `current` (posée, fiche à jour) ou refait le rejeu : `replaceFrom`
// écrit alors la note qui manquait. Rien ne change quand tout est noté.
// Renvoie ce que `replaceFrom` a rendu pour la première branche qui n'est pas posée (`all` quand rien
// n'était ouvert ou que tout est réglé) ; `failed` quand les commentaires n'ont pas pu être lus.
// Le ticket n'entre dans `settled` que sur `all` : une lecture en échec ou une reprise ouverte se refait.
export async function settleLostReplays(
  tickets: Connector, host: HostApi, q: QaCandidate, report: TickReport, held: Set<string>, settled: Set<string>,
): Promise<Replaced> {
  let comments;
  try {
    ({ comments } = await tickets.listComments({ ticket: q.ticket.id }));
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: notes: ${message(e)}`);
    return "failed";
  }
  for (let i = 0; i < q.stack.length; i++) {
    const b = q.stack[i]!;
    if (!lostReplayOpen(firstLines(comments, q.subtasks[i]!.id), b)) continue;
    // Une branche qu'un exécuteur tient n'est pas replacée sous lui : la marque reste ouverte, on revient.
    if (held.has(q.subtasks[i]!.id)) return "held";
    // `replaceFrom` s'arrête à une branche qui va à un agent ou dont la réponse se perd encore.
    const r = await replaceFrom(tickets, host, { ...q, stack: q.stack.slice(0, i + 1) }, i, report, held, settled);
    if (r !== "all") return r;
  }
  settled.add(q.ticket.id);
  return "all";
}

// Un commentaire de l'orchestrateur sur la sous-tâche `i` de la pile, écrit une
// fois (sa première ligne fait foi). Un commentaire qui n'a pas pu s'écrire est un problème.
async function noteOnce(tickets: Connector, q: QaCandidate, i: number, report: TickReport, note: string): Promise<boolean> {
  try {
    const { comments } = await tickets.listComments({ ticket: q.ticket.id });
    // Sa première ligne fait foi, de la note comme de ceux déjà écrits (une note à plusieurs lignes,
    // comme le détail d'un git, ne se comparait jamais telle quelle) ; la sous-tâche en est aussi.
    const first = note.split("\n", 1)[0];
    // T-118 : une note d'avant le dernier verdict ne tient pas lieu de celle d'un replacement d'après (la QA de replacement lit la pile d'avant
    // dans la note de chaque branche replacée depuis son verdict) : seules celles d'après le verdict comptent.
    const verdict = comments.findLastIndex((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(c.text.split("\n", 1)[0] ?? ""));
    if (comments.some((c, k) => k > verdict && c.author === "orchestrator" && c.subtask === q.subtasks[i]!.id && c.text.split("\n", 1)[0] === first)) return true;
    await tickets.addComment({ ticket: q.ticket.id, author: "orchestrator", kind: "note", subtask: q.subtasks[i]!.id, text: `${note}\n` });
    return true;
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: note on ${q.subtasks[i]!.id}: ${message(e)}`);
    return false;
  }
}

// Renvoie une branche d'un ticket au rebase par un agent : la sous-tâche
// `stale` `ready` avec la raison `rebase`, puis le ticket en `dev`. La
// sous-tâche d'abord : un crash avant le ticket le laisse avec une sous-tâche pas
// finie, que la photographie remet en `dev`. `note` : le commentaire de
// l'orchestrateur (ce qui est vrai : pourquoi un agent), écrit une fois.
export async function sendBack(tickets: Connector, q: QaCandidate, stale: number, report: TickReport, note: string): Promise<void> {
  const s = q.subtasks[stale]!;
  try {
    if (!(await noteOnce(tickets, q, stale, report, note))) return;
    await tickets.setSubtaskStatus({ id: s.id, status: "ready", reason: "rebase" });
    s.status = "ready";
    s.reason = "rebase";
    await tickets.setTicketStatus({ id: q.ticket.id, status: "dev" });
    q.ticket.status = "dev";
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: ${s.id} to rebase: ${message(e)}`);
  }
}

// La correspondance (commit de l'équipe, commit signé) que `forge ship` a donnée avec `shipped` et que le ticket
// garde : présentée à l'hôte, qui la vérifie entière et aligne les branches de l'équipe d'un dépôt, tout ou rien.
// Une liste dont le commit signé n'est pas encore dans le miroir d'origine attend le prochain tour (un seul mot
// dans le ticket) ; une liste que l'hôte refuse est réglée avec sa raison : la livraison suivante en donne une autre.
// Une branche qu'un exécuteur tient attend de même. Un hôte sans la capacité répond par une erreur : rien n'a bougé.
export async function alignShipped(tickets: Connector, host: HostApi, report: TickReport): Promise<void> {
  let listed;
  try {
    listed = await tickets.listTickets({ status: ["human-review", "pr-review"] });
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `alignments: ${message(e)}`);
    return;
  }
  for (const ticket of listed.tickets) {
    // Rien ne réécrit les branches d'un ticket en pause (T-145) : l'alignement attend la reprise.
    if (ticket.parked !== undefined || ticket.changing !== undefined) continue;
    let comments;
    try {
      comments = (await tickets.listComments({ ticket: ticket.id })).comments;
    } catch (e) {
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: ${message(e)}`);
      continue;
    }
    for (const [repository, lists] of pendingAlignments(comments)) {
      let out: AlignOutcome;
      try {
        out = await host.align(repository, lists.map(({ branch, pairs }) => ({ branch, pairs })));
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
        say(report, "host-error", `${ticket.id}: align ${repository}: ${e.message}`);
        continue;
      }
      const waiting = out.kind === "refused" && (out.reason === "not-in-mirror" || out.reason === "held");
      try {
        if (waiting) {
          const line = `[forge align] waiting: ${repository} ${out.kind === "refused" ? out.detail.replace(/\s+/g, " ").slice(0, 300) : ""}`;
          if (comments.at(-1)?.text.split("\n", 1)[0] !== line) {
            await tickets.addComment({ ticket: ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: `${line}\n` });
          }
          continue;
        }
        for (const l of lists) {
          const why = out.kind === "refused" ? `${out.reason}: ${out.detail}` : undefined;
          await tickets.addComment({
            ticket: ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null,
            text: alignSettledText(out.kind === "refused" ? "refused" : "done", repository, l.branch, signedTipOf(l), why),
          });
        }
      } catch (e) {
        if (!local(e)) throw e;
        say(report, codeOf(e), `${ticket.id}: align note: ${message(e)}`);
      }
    }
  }
}

// Un ticket dont toutes les sous-tâches d'implémentation vivantes sont prouvées fusionnées se ferme, où qu'il en soit
// (T-126) : `dev` (une question ouverte sur du code déjà fusionné), `qa`, `human-review` ou `pr-review`. La preuve est
// celle de l'hôte (`branchInBase`), jamais la parole du poste ni d'un agent ; une seule branche non prouvée, ou une
// erreur de l'hôte, et rien n'est écrit. Les sous-tâches livrées seules (elles ont une pull request) sont lues, et
// chaque ticket au plus une fois par `CLOSE_CHECK_MS` : la preuve coûte un appel de l'hôte par branche.
export const CLOSE_CHECK_MS = 5 * 60_000;
export async function closeMergedTickets(
  tickets: Connector, host: HostApi, report: TickReport, checked: Map<string, number>, t: number,
): Promise<void> {
  let listed;
  try {
    listed = await tickets.listTickets({ status: ["dev", "qa", "human-review", "pr-review"] });
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `merged tickets: ${message(e)}`);
    return;
  }
  for (const ticket of listed.tickets) {
    const last = checked.get(ticket.id);
    if (last !== undefined && t - last < CLOSE_CHECK_MS) continue;
    checked.set(ticket.id, t);
    try {
      const subtasks = await tickets.listSubtasks({ ticket: ticket.id });
      const impl = live(subtasks).filter((s) => s.kind === "implementation");
      if (impl.length === 0 || impl.some((s) => s.pr === null)) continue;
      const comments = (await tickets.listComments({ ticket: ticket.id })).comments;
      const proven = provenOf(comments);
      // Du travail non livré (T-239) : la sous-tâche est fusionnée, le ticket n'est pas fermé en silence ; le problème le dit à chaque passage.
      const left = leftoverOf(comments);
      const lacking = impl.filter((s) => (left.get(s.id)?.count ?? 0) > 0);
      if (lacking.length > 0) {
        say(report, "other", `${ticket.id}: ${lacking.map((s) => `${s.id} has ${left.get(s.id)!.count} commit(s) of the team not in its merged pull request (${left.get(s.id)!.ids.join(" ")})`).join("; ")}: the ticket is not closed`);
        continue;
      }
      const fresh: string[] = [];
      let proved = true;
      for (const s of impl) {
        // Une note écrite après l'épreuve (ou sur la parole de l'humain) vaut preuve ; une note de la seule parole du poste
        // (`pr-states` en `pr-review`, ou d'avant la marque) ne dispense pas de la preuve. « Pas prouvé » comme « non » : rien n'est
        // écrit, le ticket reste tel quel et le passage suivant réessaie.
        if (proven.has(s.id)) continue;
        if (!(await branchInBase(host, ticket, s, comments)).merged) { proved = false; break; }
        fresh.push(s.id);
      }
      if (!proved) continue;
      if (fresh.length > 0) {
        await tickets.addComment({ ticket: ticket.id, author: "orchestrator", kind: "note", subtask: fresh.length === 1 ? fresh[0]! : null, text: mergedText(fresh, new Map(), "host") });
      }
      await retireMerged(tickets, host, ticket.id, subtasks, impl.map((s) => s.id));
      if (ticket.status === "qa") await releaseQa(host, ticket.id);
      await tickets.setTicketStatus({ id: ticket.id, status: "done" });
      ticket.status = "done";
    } catch (e) {
      if (!local(e) && !(e instanceof HostError)) throw e;
      // Un ticket illisible est déjà signalé par la lecture du tour : une base qui ne répond pas ici n'est pas redite.
      if (e instanceof HostError) say(report, "host-error", `${ticket.id}: merged: ${message(e)}`);
    }
  }
}

// T-154 : la pile d'un ticket relu dont la base a touché des fichiers de ses commits est replacée (par le programme), puis
// la sous-tâche du HAUT va à un agent, qui la relit : la même mission que pour un conflit de lignes. Ce qui est dû se lit dans
// les notes (la note de retour en QA, sans note d'agent après elle) : un tour arrêté entre le replacement et l'envoi le reprend.
// Rend vrai quand la sous-tâche vient d'être envoyée (le ticket repasse `dev`, la QA ne part pas ce tour-ci).
export async function sendReread(tickets: Connector, q: QaCandidate, report: TickReport): Promise<boolean> {
  try {
    const due = rereadDue((await tickets.listComments({ ticket: q.ticket.id })).comments, q.stack[q.stack.length - 1]!.branch);
    if (due === null) return false;
    const i = q.stack.length - 1;
    await sendBack(tickets, q, i, report, rereadAgentText(q.stack[i]!.branch, due));
    return q.subtasks[i]!.status === "ready";
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `${q.ticket.id}: reread: ${message(e)}`);
    return false;
  }
}
