// T-190, la sortie : un ticket que l'ancienne règle avait mis en replacement « sans conflit de texte » (T-154 : une base qui avait touché des
// fichiers de sa pile ; T-71 : un hôte resté sans réponse plus de 20 minutes) retrouve, à son premier tour après la mise à jour, l'état
// d'avant. La règle d'aujourd'hui : sans conflit de texte, la forge ne touche à rien.
//
// Ce qui est lu : les notes du ticket (la note « goes back to QA » que ces deux cas écrivaient, jamais celle du geste de l'humain) et
// l'état de la pile par l'hôte (lecture seule : aucune branche n'a de conflit de texte avec sa base). Ce qui sort : une sous-tâche prête
// pour un rebase (retirée), une mission de rebase tenue (libérée), un ticket en `qa` sans QA partie. Ce qui ne sort pas, un travail fini
// qui va à son terme : une résolution déjà réglée, une QA déjà partie ; ni un replacement que l'humain a demandé, ni un conflit de texte.
//
// La libération d'une mission tenue est celle de `releaseRechecks` : `release` sans `publish` efface la clé de mission et arrête la
// session, il ne copie rien dans le miroir de l'équipe (la branche livrée n'est pas réécrite une fois de plus) ; le clone de l'exécuteur
// n'est pas touché, un commit qui n'y est pas publié y reste jusqu'à la mission suivante.
import type { Connector } from "../tickets/connector.ts";
import { HostError } from "./host-client.ts";
import type { HostApi } from "./host-client.ts";
import type { ExecutorStatus } from "../../../../shared/src/container-api/missions.ts";
import { mergedOf } from "../../../../shared/src/ticket/merged.ts";
import { live } from "../../../../shared/src/ticket/model.ts";
import type { Comment, Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { reviewStatusOf } from "../../../../shared/src/ticket/delivered.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "../../../../shared/src/ticket/verdicts.ts";
import { gestureAsked, isNoConflictBack, rereadOf } from "./reread.ts";
import { settledSince } from "./resolution-notes.ts";
import { stacksToWatch } from "./rule.ts";
import { stackedOn } from "./waits.ts";
import { codeOf, local, message, releaseRun, say, staleIndex, type TickReport, waitedPassedQa } from "./tick.ts";

const exitLine = (ticket: string): string => `[forge replay] ${ticket} leaves the replacement: `;

// Le texte de la note : pourquoi, et ce qui n'a pas été défait.
export const exitText = (ticket: string, status: string): string =>
  `${exitLine(ticket)}no branch of its stack conflicts in text with its base, and the human did not ask for it: nothing is replaced, no QA runs again. ` +
  `The ticket goes back to ${status}.\n`;

const first = (c: Comment): string => c.text.split("\n", 1)[0] ?? "";

// Les tickets en `dev` ou `qa` à sortir, un par un (rend ceux qui sortent) ; une erreur de l'hôte ou du ticket ne retient pas les autres.
export async function leaveNoConflictReplacements(
  tickets: Connector, host: HostApi, executors: ExecutorStatus[], report: TickReport, held: Set<string>,
): Promise<string[]> {
  const left: string[] = [];
  let listed;
  try {
    listed = await tickets.listTickets({ status: ["dev", "qa"] });
  } catch (e) {
    if (!local(e)) throw e;
    say(report, codeOf(e), `replacements to leave: ${message(e)}`);
    return left;
  }
  for (const ticket of listed.tickets) {
    if (ticket.parked !== undefined || ticket.changing !== undefined) continue;
    try {
      if (await leave(tickets, host, executors, report, held, ticket)) left.push(ticket.id);
    } catch (e) {
      if (e instanceof HostError) { say(report, "host-error", `${ticket.id}: leave the replacement: ${e.message}`); continue; }
      if (!local(e)) throw e;
      say(report, codeOf(e), `${ticket.id}: leave the replacement: ${message(e)}`);
    }
  }
  return left;
}

// Vrai quand le ticket vient de sortir.
async function leave(
  tickets: Connector, host: HostApi, executors: ExecutorStatus[], report: TickReport, held: Set<string>, ticket: Ticket,
): Promise<boolean> {
  const { comments } = await tickets.listComments({ ticket: ticket.id });
  const verdict = comments.findLastIndex((c) => c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(first(c)));
  const back = comments.findLastIndex((c, i) => i > verdict && isNoConflictBack(c));
  // Rien de l'ancienne règle depuis le dernier verdict ; ou le geste de l'humain : son ordre, jamais défait.
  if (back < 0 || gestureAsked(comments)) return false;
  const subtasks = await tickets.listSubtasks({ ticket: ticket.id });
  // Une résolution déjà réglée est du travail fini : elle va à son terme (la QA, puis la revue).
  if (settledSince(comments, back).size > 0) return false;
  // Une QA déjà partie aussi.
  if (executors.some((e) => e.mission?.kind === "qa" && e.mission.ticket === ticket.id)) return false;
  // Une sortie commencée (la note est écrite) et arrêtée plus loin : le tour reprend ce qui manque, sans refaire les contrôles.
  const going = comments.some((c, i) => i > back && c.author === VERDICT_AUTHOR && c.kind === "note" && first(c).startsWith(exitLine(ticket.id)));
  // Les sous-tâches que cette règle avait envoyées à un agent (leur note porte la ligne `Reread:`) ; un conflit de lignes n'en est pas.
  const rebasing = live(subtasks).filter((s) => s.reason === "rebase" && (s.status === "ready" || s.status === "in-dev"));
  // Une sortie commencée ne touche jamais un rebase de conflit de lignes venu après elle.
  const out = going ? rebasing.filter((s) => rereadOf(comments, s.id) !== null) : rebasing;
  if (!going) {
    if (out.some((s) => rereadOf(comments, s.id) === null)) return false;
    // Pas d'autre travail en cours (un correctif, une sous-tâche pas finie) : le ticket est en `dev` pour une autre raison.
    if (live(subtasks).some((s) => !out.includes(s) && s.status !== "done")) return false;
    if (ticket.status === "dev" && out.length === 0) return false;
  }
  // Un exécuteur en pause garde sa mission : l'humain la reprend ou la libère.
  const holders = out.flatMap((s) => executors.filter((e) => e.mission?.subtask === s.id));
  if (holders.some((e) => e.session === "paused")) return false;
  const merged = mergedOf(comments);
  if (!going) {
    // L'hôte, en lecture seule : aucune branche de la pile n'a de conflit de texte avec sa base. Sinon le replacement reste en cours.
    const finished = subtasks.map((s) => (out.includes(s) ? { ...s, status: "done" as const, reason: null } : s));
    const q = stacksToWatch([{ ticket, subtasks: finished, merged, from: await stackedOn(tickets, ticket, true) }]).candidates[0];
    if (q === undefined) return false;
    const states = await host.stack(q.stack);
    if (staleIndex(states, q.stack[0]?.fromTicket === true && !(await waitedPassedQa(tickets, ticket))) >= 0) return false;
  }
  const status = reviewStatusOf(subtasks.map((s): Subtask => (out.includes(s) ? { ...s, status: "done", reason: null } : s)), comments, merged);
  // La note d'abord : elle marque la sortie, qu'un tour arrêté plus loin reprend. Les sous-tâches ensuite, le statut du ticket en dernier.
  if (!going) await tickets.addComment({ ticket: ticket.id, author: VERDICT_AUTHOR, kind: "note", subtask: null, text: exitText(ticket.id, status) });
  for (const s of out) {
    for (const ex of executors.filter((e) => e.mission?.subtask === s.id)) {
      await releaseRun(tickets, host, report, ex.name, ticket.id);
      ex.mission = null;
    }
    held.delete(s.id);
    await tickets.setSubtaskStatus({ id: s.id, status: "done" });
    s.status = "done";
    s.reason = null;
  }
  await tickets.setTicketStatus({ id: ticket.id, status });
  ticket.status = status;
  say(report, "notice", `${ticket.id}: no branch of its stack conflicts in text: it leaves the replacement and goes back to ${status}`);
  return true;
}
