// Les demandes au Pilote (T-161.2) : le passage qui nomme la tête de la file et demande à l'hôte de taper SA ligne.
// La file se calcule des tickets (`pilotQueue`), rien n'est gardé en mémoire ; le compte des lignes tapées sans dépôt et la
// renonciation sont des notes à marqueur du ticket (`pilot-asks.ts`). L'hôte seul décide « au repos ? » et tape un texte fixe,
// le ticket seul : l'orchestrateur ne lui donne qu'un identifiant. Un passage à la fois (le tour et le geste de l'humain
// appellent la même règle).
import type { Connector } from "../tickets/connector.ts";
import { ConnectorError } from "../../../../shared/src/ticket/model.ts";
import type { Comment } from "../../../../shared/src/ticket/model.ts";
import { pilotQueue, type QueueEntry, type QueueTicket } from "../../../../shared/src/ticket/pilot-queue.ts";
import { ASKS_MAX, askedNote, gaveUpNote, pilotAsks, resetNote, type GiveUp } from "../../../../shared/src/ticket/pilot-asks.ts";
import { REPORT_AUTHOR } from "../../../../shared/src/ticket/review.ts";
import { HostError, type HostApi, type PilotAsked } from "./host-client.ts";

// Une demande sans dépôt est redonnée quand la session est restée au repos 10 minutes de suite : le dépôt montre des lectures
// déléguées de deux à cinq minutes, et un repos mal lu redonnerait une ligne en plein travail d'un sous-agent.
export const REPEAT_REST_MS = 10 * 60_000;
// Une session bloquée (elle attend l'humain) ou illisible 30 minutes de suite, des tickets en file : la tête passe « à vous ».
// Plus long que le repos : un blocage est souvent une autorisation que l'humain donne en quelques minutes, un état illisible
// peut n'être qu'un `hc` lent ; assez court pour qu'une nuit bloquée ne retienne pas la file jusqu'au matin sans le dire.
export const STUCK_MS = 30 * 60_000;

// Ce qu'il faut lire de chaque ticket pour calculer la file : la même lecture que celle des rangs.
export async function queueLines(tickets: Connector): Promise<{ lines: QueueTicket[] }> {
  const all = (await tickets.listTickets({})).tickets.filter((t) => t.status !== "done" && t.status !== "cancelled");
  const lines = await Promise.all(all.map(async (t): Promise<QueueTicket | null> => {
    const prep = await tickets.getPreparation({ ticket: t.id });
    if (prep === null || (prep.phase === "launched" && (t.changing === undefined || t.changing.file === "brief"))) return null;
    const [requests, { comments }, revisions] = await Promise.all([tickets.listRequests({ ticket: t.id }), tickets.listComments({ ticket: t.id }), tickets.listRevisions({ ticket: t.id })]);
    return { id: t.id, status: t.status, priority: t.priority, parked: t.parked, changing: t.changing ?? null, prep, requests, comments, revisions };
  }));
  return { lines: lines.flatMap((l) => (l === null ? [] : [l])) };
}

export type PassResult = {
  // Le ticket que le passage a nommé (celui dont la ligne a été demandée), ou null : la file est vide.
  ticket: string | null;
  asked?: PilotAsked;
  // Les tickets passés « à vous » par ce passage (au plus un), et pourquoi.
  gaveUp?: { ticket: string; code: GiveUp };
};

const note = (tickets: Connector, ticket: string, text: string) => tickets.addComment({ ticket, author: REPORT_AUTHOR, kind: "note", subtask: null, text });

let chain: Promise<unknown> = Promise.resolve();

// Un passage à la fois dans ce processus : deux passages qui se croisent ne tapent pas deux lignes ni ne comptent deux fois.
export function pilotPass(tickets: Connector, host: HostApi): Promise<PassResult> {
  const next = chain.then(() => pass(tickets, host), () => pass(tickets, host));
  chain = next.catch(() => undefined);
  return next;
}

async function pass(tickets: Connector, host: HostApi): Promise<PassResult> {
  if (typeof host.askPilot !== "function") return { ticket: null };
  const { lines } = await queueLines(tickets);
  const queue = pilotQueue(lines);
  // Aucune demande de dépôt n'attend : l'hôte peut taper un avis de sa file des lignes (T-161.3), un seul, au repos. Un passage
  // sans avis en attente ne coûte rien à l'hôte (il ne lit pas la session).
  if (queue.length === 0) {
    // Au mieux : un hôte qui ne connaît pas l'avis, ou qui ne répond pas, n'est pas un problème de plus à dire à chaque tour.
    try {
      await host.askPilot({ ticket: null, type: false, minRestMs: 0, drain: true });
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
    }
    return { ticket: null };
  }
  const byId = new Map(lines.map((l) => [l.id, l]));
  const asksOf = (e: QueueEntry) => { const l = byId.get(e.ticket)!; return pilotAsks(l.comments, l.prep?.pilotWroteAt ?? null); };
  const counted = queue.map((e) => ({ e, count: asksOf(e).count }));
  // Un ticket jamais demandé passe avant une reprise ; puis la reprise du premier ticket dont les trois lignes ne sont pas tapées ;
  // un ticket épuisé n'est servi que seul : il ne retient pas ceux qui le suivent.
  const spentOf = (c: { count: number }) => c.count >= ASKS_MAX;
  const next = counted.find((c) => c.count === 0) ?? counted.find((c) => !spentOf(c)) ?? counted[0]!;
  // Un ticket épuisé de la file est observé d'abord (aucune ligne tapée) : il passe « à vous » après son repos ou sa session
  // absente, bloquée ou illisible, sans attendre que les autres soient servis.
  const lead = counted.find(spentOf);
  if (lead !== undefined && lead !== next) {
    const seen = await host.askPilot({ ticket: lead.e.ticket, type: false, minRestMs: 0 });
    const gave = await giveUp(tickets, host.askPilot.bind(host), queue, lead.e.ticket, true, seen);
    if (gave) return { ticket: lead.e.ticket, asked: seen, gaveUp: gave };
  }
  const spent = spentOf(next);
  const retry = next.count > 0;
  // `spent` : la ligne d'origine et ses deux reprises sont tapées ; l'hôte ne tape plus rien et dit seulement le repos.
  const asked = await host.askPilot({ ticket: next.e.ticket, type: !spent, minRestMs: retry ? REPEAT_REST_MS : 0 });
  const gave = await giveUp(tickets, host.askPilot.bind(host), queue, next.e.ticket, spent, asked);
  if (gave) return { ticket: next.e.ticket, asked, gaveUp: gave };
  // Le compte ne monte que pour une ligne réellement tapée.
  if (asked.told) await note(tickets, next.e.ticket, askedNote());
  return { ticket: next.e.ticket, asked };
}

// Les deux renonciations : la tête de la file après un délai de blocage (ou de session absente), un ticket épuisé après son repos.
async function giveUp(tickets: Connector, ask: NonNullable<HostApi["askPilot"]>, queue: QueueEntry[], ticket: string, spent: boolean, asked: PilotAsked): Promise<{ ticket: string; code: GiveUp } | null> {
  // Bloquée, illisible ou absente trop longtemps : la tête de la file passe « à vous », une seule par délai ; le suivant repart de zéro.
  if ((asked.state === "blocked" || asked.state === "unknown" || asked.state === "absent" || asked.state === "failed") && asked.stuckMs !== null && asked.stuckMs >= STUCK_MS) {
    const head = queue[0]!.ticket;
    await note(tickets, head, gaveUpNote("stuck"));
    await ask({ ticket: null, type: false, minRestMs: 0, resetStuck: true });
    return { ticket: head, code: "stuck" };
  }
  if (spent && asked.state === "rest" && asked.restMs !== null && asked.restMs >= REPEAT_REST_MS) {
    await note(tickets, ticket, gaveUpNote("silent"));
    return { ticket, code: "silent" };
  }
  return null;
}

// L'humain agit de nouveau sur un ticket, ou relance le Pilote : le compte et la renonciation repartent de zéro. Rien n'est
// écrit quand il n'y a rien à effacer.
export async function resetAsks(tickets: Connector, ticket: string, comments: Comment[], pilotWroteAt: string | null): Promise<boolean> {
  const a = pilotAsks(comments, pilotWroteAt);
  if (a.count === 0 && a.gaveUp === null) return false;
  await note(tickets, ticket, resetNote());
  return true;
}

// La relance du Pilote (`forge pilot --fresh`) : tous les tickets qui portent un compte ou une renonciation repartent de zéro.
export async function resetAllAsks(tickets: Connector): Promise<string[]> {
  const out: string[] = [];
  for (const t of (await tickets.listTickets({})).tickets) {
    if (t.status === "done" || t.status === "cancelled") continue;
    try {
      const prep = await tickets.getPreparation({ ticket: t.id });
      if (prep === null) continue;
      const { comments } = await tickets.listComments({ ticket: t.id });
      if (await resetAsks(tickets, t.id, comments, prep.pilotWroteAt)) out.push(t.id);
    } catch (e) {
      if (!(e instanceof ConnectorError)) throw e;
    }
  }
  return out;
}
