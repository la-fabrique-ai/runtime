// Le lancement qui attend (T-12) : un ticket préparé (`dev`, ses sous-tâches créées) qui
// attend d'autres tickets ne reçoit aucun exécuteur tant qu'une attente n'est pas satisfaite.
// Satisfaite : le ticket attendu est `done` (ses pull requests fusionnées), rien d'autre.
// Le tour de l'orchestrateur s'en sert avant de chercher les candidats.
import { ConnectorError, stackOf, type Subtask, type Ticket } from "../../../../shared/src/ticket/model.ts";
import { commitsOf, mergedOf } from "../../../../shared/src/ticket/merged.ts";
import type { Connector } from "../tickets/connector.ts";
import type { HostApi } from "./host-client.ts";

export type Waits =
  | { kind: "free" } // rien à attendre, ou tout est `done`
  | { kind: "waiting"; on: string[] } // des tickets attendus ne sont pas encore `done`
  | { kind: "cancelled"; on: string[] }; // un ticket attendu est annulé : arrêté, l'humain tranche

// Un ticket attendu qui n'existe plus n'est jamais `done` : l'attente reste non satisfaite.
export function waitsOf(ticket: Ticket, byId: Map<string, Ticket>): Waits {
  const on = ticket.dependsOn ?? [];
  const cancelled = on.filter((id) => byId.get(id)?.status === "cancelled");
  if (cancelled.length > 0) return { kind: "cancelled", on: cancelled };
  const open = on.filter((id) => byId.get(id)?.status !== "done");
  return open.length > 0 ? { kind: "waiting", on: open } : { kind: "free" };
}

// Ce que forge sait de la fusion d'un ticket attendu (T-28), par dépôt : pour chaque sous-tâche
// d'implémentation vivante du ticket attendu dans ce dépôt, les commits de fusion que `forge sync` a
// notés (lus sur GitHub : le commit qui a atterri dans la base, quelle que soit la façon de fusionner
// (fusion, squash, rebase)). Une sous-tâche sans commit noté (ticket livré par `forge merged`, par un
// `forge sync` d'avant) rend le dépôt inconnu : la comparaison des heures y reste.
export type MergeProof = Map<string, string[][]>;

export async function mergeProofOf(tickets: Connector, ticket: Ticket): Promise<MergeProof> {
  const byRepo = new Map<string, string[][]>();
  const unknown = new Set<string>();
  for (const id of ticket.dependsOn ?? []) {
    try {
      const subtasks = await tickets.listSubtasks({ ticket: id });
      const comments = (await tickets.listComments({ ticket: id })).comments;
      const merged = mergedOf(comments);
      const commits = commitsOf(comments);
      for (const s of subtasks) {
        if (s.kind !== "implementation" || s.status === "cancelled") continue;
        const oids = commits.get(s.id);
        // Une sous-tâche pas fusionnée ne vient pas d'une attente satisfaite par `forge sync` : on ne sait pas.
        if (!merged.has(s.id) || oids === undefined) unknown.add(s.repository);
        else byRepo.set(s.repository, [...(byRepo.get(s.repository) ?? []), oids]);
      }
    } catch (e) {
      if (!(e instanceof ConnectorError)) throw e;
      for (const r of ticket.repositories) unknown.add(r.name);
    }
  }
  for (const r of unknown) byRepo.delete(r);
  // Un dépôt du ticket où aucun ticket attendu n'a de sous-tâche : rien n'y est attendu (liste vide), pas de comparaison des heures.
  for (const r of ticket.repositories) if (!unknown.has(r.name) && !byRepo.has(r.name)) byRepo.set(r.name, []);
  return byRepo;
}

// Un ticket part dès que le miroir de chaque dépôt contient ce qu'il attend (T-28). Quand forge sait
// dire ce qui a été fusionné (`proof`) et que l'hôte dit ce que son miroir contient, c'est cela qui
// décide, quelle que soit l'heure du dernier fetch. Sinon (fusion sans commit noté, hôte plus ancien),
// le miroir doit avoir été rafraîchi (fetch réussi) après l'instant où l'orchestrateur a vu la dernière
// attente satisfaite. Un hôte qui ne dit pas non plus l'instant de son dernier fetch ne le prouve pas :
// le ticket ne part pas. Rend null quand le miroir est à jour, sinon la raison de l'attente et son remède (T-28.2) :
//  - clé de déploiement : l'hôte rafraîchit seul, au plus dans `refreshWithinMs` ; `selfLifting` est ce délai tant qu'il
//    tient (la retenue n'est alors pas un problème : le ticket attend), null une fois dépassé ou sans clé ;
//  - sans clé : le geste de l'humain (`forge sync`) ; hôte plus ancien (il ne dit pas la clé) : les deux.
// `now` : l'instant du tour, pour savoir si le délai tient depuis `since`.
export const CONTAINS_MAX = 256; // la borne de `base.contains` côté hôte (host/src/container-api/missions.ts)
export type MirrorWait = { why: string; selfLifting: number | null };

export async function mirrorStale(
  ticket: Ticket, host: HostApi, since: number, proof: MergeProof = new Map(), now: number = since,
): Promise<MirrorWait | null> {
  for (const r of ticket.repositories) {
    // Un dépôt sans fusion connue (aucune sous-tâche attendue dedans, ou sans commit noté) : la comparaison des heures.
    // L'hôte refuse plus de CONTAINS_MAX commits (borne de taille) : au-delà, pas de preuve par le contenu, la
    // comparaison des heures reste (elle retient plus longtemps, jamais moins).
    const all = proof.get(r.name) === undefined ? undefined : [...new Set(proof.get(r.name)!.flat())];
    const subs = all !== undefined && all.length > CONTAINS_MAX ? undefined : proof.get(r.name);
    const b = await host.base(r.name, r.base, subs === undefined || subs.length === 0 ? undefined : all);
    if (!b.present) return { why: `${r.name}: ${r.base} is not in the origin mirror`, selfLifting: null };
    if (subs !== undefined && subs.length === 0) continue; // rien n'est attendu dans ce dépôt
    const lacking = (what: string): MirrorWait => {
      const within = b.deployKey === true && typeof b.refreshWithinMs === "number" ? b.refreshWithinMs : null;
      if (within !== null) {
        const minutes = Math.ceil(within / 60_000);
        if (now - since <= within) {
          return { why: `${r.name}: its mirror ${what}: the host refreshes it by itself (deploy key), within ${minutes} minutes at most`, selfLifting: within };
        }
        return { why: `${r.name}: its mirror ${what} and the host should have refreshed it within ${minutes} minutes: see the repository-refresh problems, or run forge team sync ${r.name} on the host`, selfLifting: null };
      }
      const gesture = b.deployKey === false ? "run forge sync" : "run forge sync (or wait for the host to refresh it)";
      return { why: `${r.name}: its mirror ${what}: ${gesture}`, selfLifting: null };
    };
    if (subs !== undefined && b.contains !== undefined) {
      const held = new Set(b.contains);
      // Tous les commits notés d'une sous-tâche : une branche à deux pull requests n'est là qu'avec les deux.
      if (subs.every((oids) => oids.every((o) => held.has(o)))) continue;
      return lacking("does not have the merged work of the tickets it waits for yet");
    }
    // Un dépôt poussé par la machine de l'humain : la date du dernier envoi reçu tient lieu de fetch
    // (un envoi n'écrit pas FETCH_HEAD). Avant le premier envoi, il n'y a rien à attendre de l'hôte.
    if (b.pushedAt !== undefined) {
      if (b.pushedAt === null || b.pushedAt < since) {
        return { why: `${r.name}: your machine has not pushed its mirror since the tickets it waits for were merged: run forge sync from your machine`, selfLifting: null };
      }
      continue;
    }
    if (b.fetchedAt === undefined) return { why: `${r.name}: the host does not say when its mirror was fetched: update forge on the host`, selfLifting: null };
    if (b.fetchedAt === null || b.fetchedAt < since) return lacking("was not fetched since the tickets it waits for were merged");
  }
  return null;
}

// Un ticket qui attend un seul ticket du même dépôt part du sommet de la pile de ce ticket (T-23),
// sans attendre sa fusion ni le miroir : la branche `agent/<dernière sous-tâche>` du ticket attendu.
// `waited` : le ticket attendu avec ses sous-tâches et leurs PR fusionnées, ou null s'il n'existe plus.
// `begun` : le ticket est déjà commencé (une sous-tâche confiée ou finie, un passage ouvert).
// Rend la branche de départ, ou null : la branche par défaut du dépôt, avec la retenue de T-12.
//  - plusieurs tickets attendus, un autre dépôt, ou aucune pile à lui (sans sous-tâche, ou toute
//    fusionnée) : null ; un ticket ne part que d'une branche, sans commit de fusion ;
//  - pas encore commencé : seulement quand la revue du ticket attendu est validée, c'est-à-dire
//    livré (`pr-review`, `done`) ; avec l'option « enchaîner » (T-134, `ticket.chain`), dès sa QA
//    passée (`human-review`, `pr-review`, `done`), jamais avant (ses branches sont encore réécrites
//    par les correctifs) ; annulé, il ne retient plus rien : l'humain tranche (voir `cancelledWait`) ;
//  - déjà commencé : il reste posé sur cette branche, quel que soit le statut du ticket attendu
//    (renvoyé par l'humain, correctifs) ; la cascade le replace au besoin, comme une sous-tâche.
// (Ce que `ticket.read` annonce est autre chose : voir `candidateBranch`, la candidate sans ces limites.)
export const PASSED_QA: readonly string[] = ["human-review", "pr-review", "done"];
// « La revue est validée » (T-134) : la revue de l'humain est faite quand le ticket est livré. Le mode contributeur
// n'est pas un drapeau du ticket mais un réglage par dépôt, et aucune ligne du ticket ne dit « pull request ouverte
// avant la revue » : `pr-review` (livré par `forge ship`) est le plus proche, et `human-review` n'en est jamais.
export const DELIVERED: readonly string[] = ["pr-review", "done"];

// Le statut qu'un ticket attendu doit avoir pour qu'un ticket pas commencé parte de sa pile : livré par défaut,
// sa QA passée avec l'option « enchaîner ».
export function startsAt(ticket: Ticket): readonly string[] {
  return ticket.chain === undefined ? DELIVERED : PASSED_QA;
}

export function startsFrom(
  ticket: Ticket, waited: { ticket: Ticket; subtasks: Subtask[]; merged: Set<string> } | null, begun: boolean,
): string | null {
  const on = ticket.dependsOn ?? [];
  if (on.length !== 1 || waited === null || waited.ticket.id !== on[0]) return null;
  if (ticket.repositories.length !== 1 || waited.ticket.repositories.length !== 1) return null;
  const repository = ticket.repositories[0]!.name;
  if (waited.ticket.repositories[0]!.name !== repository) return null;
  const top = stackOf(waited.subtasks, repository, waited.merged).at(-1);
  if (top === undefined) return null;
  if (!begun && !startsAt(ticket).includes(waited.ticket.status)) return null;
  return `agent/${top.id}`;
}

// La branche que `ticket.read` annonce comme candidate (`startsFrom`, T-23) : le sommet de la pile
// ENTIÈRE du seul ticket attendu (même dépôt), tant que ce ticket existe. Elle ne dit pas que le
// ticket est posé dessus : la machine de l'humain décide de la limite (`forge ship`, `fetch`,
// `review`), car la pile attendue peut être fusionnée (squash compris), réécrite, ou le ticket
// replacé sur la base. Le contrôle ne la restreint donc ni par la fusion, ni par le statut.
export function candidateBranch(
  ticket: Ticket, waited: { ticket: Ticket; subtasks: Subtask[] } | null,
): string | null {
  const on = ticket.dependsOn ?? [];
  if (on.length !== 1 || waited === null || waited.ticket.id !== on[0]) return null;
  if (ticket.repositories.length !== 1 || waited.ticket.repositories.length !== 1) return null;
  const repository = ticket.repositories[0]!.name;
  if (waited.ticket.repositories[0]!.name !== repository) return null;
  const top = stackOf(waited.subtasks, repository).at(-1);
  return top === undefined ? null : `agent/${top.id}`;
}

// La branche d'où part un ticket qui en reprend un autre, annulé (T-146) : le sommet de la pile que l'ancien a laissée, dans le miroir
// d'équipe : la dernière sous-tâche vivante, non fusionnée, de la pile qui a une branche (`branch` n'est posée qu'à la publication). Ce
// n'est pas `startsFrom` : l'ancien ticket ne livre rien, il n'est pas attendu, et ses commits deviennent ceux du ticket repris, que
// `forge ship` signe avec les siens. Un seul dépôt (la même règle que `startsFrom`) ; null sinon, ou sans branche publiée : le ticket
// part alors de la base de son dépôt. L'ancien n'est jamais modifié.
export function resumedBranch(
  ticket: Ticket, old: { ticket: Ticket; subtasks: Subtask[]; merged: Set<string> } | null,
): string | null {
  if (ticket.resumes === undefined || old === null || old.ticket.id !== ticket.resumes) return null;
  if (ticket.repositories.length !== 1 || old.ticket.repositories.length !== 1) return null;
  const repository = ticket.repositories[0]!.name;
  if (old.ticket.repositories[0]!.name !== repository) return null;
  const top = stackOf(old.subtasks, repository, old.merged).filter((s) => s.branch !== null).at(-1);
  return top === undefined ? null : `agent/${top.id}`;
}

export async function resumedFrom(tickets: Connector, ticket: Ticket): Promise<string | null> {
  if (ticket.resumes === undefined) return null;
  try {
    const old = await tickets.getTicket({ id: ticket.resumes });
    const subtasks = await tickets.listSubtasks({ ticket: old.id });
    const merged = mergedOf((await tickets.listComments({ ticket: old.id })).comments);
    return resumedBranch(ticket, { ticket: old, subtasks, merged });
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    return null;
  }
}

// La branche d'où part le ticket (T-23, `startsFrom`) : le sommet de la pile du seul ticket qu'il
// attend, ou null. Une base illisible est dite par le tour suivant ; ici, null (la retenue de T-12).
export async function stackedOn(tickets: Connector, ticket: Ticket, begun: boolean): Promise<string | null> {
  // Un ticket qui en reprend un autre part du sommet de sa pile (T-146), quel que soit le statut de l'ancien (annulé) et sans attente.
  if (ticket.resumes !== undefined) return resumedFrom(tickets, ticket);
  const on = ticket.dependsOn ?? [];
  if (on.length !== 1) return null;
  try {
    const waited = await tickets.getTicket({ id: on[0]! });
    const started = begun || (await tickets.listRuns({ ticket: ticket.id })).length > 0;
    if (waited.status === "cancelled" && !started) return null;
    const subtasks = await tickets.listSubtasks({ ticket: waited.id });
    const merged = mergedOf((await tickets.listComments({ ticket: waited.id })).comments);
    return startsFrom(ticket, { ticket: waited, subtasks, merged }, started);
  } catch (e) {
    if (!(e instanceof ConnectorError)) throw e;
    return null;
  }
}
