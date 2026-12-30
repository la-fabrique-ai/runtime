// Une fusion apprise remet le ticket d'aplomb (T-72), d'où que la fusion vienne : le passage du poste
// (`pr-states`, le canal réservé à l'humain : la parole de son poste, comme avant T-72, que le geste vérifié de la sous-tâche 3 complète) ou l'orchestrateur lui-même (une branche qui a une pull request
// et que le dépôt de l'hôte dit déjà dans son socle). Les deux écrivent la même note `[forge pr] merged:`
// puis appellent `retireMerged` : la sous-tâche fusionnée est marquée `done` (elle sort de la pile par la
// note), son passage ouvert est clos, et l'exécuteur qui la tient (un replacement en cours sur du code déjà
// fusionné) est libéré. Chaque étape est sans effet quand on la rejoue : un envoi répété finit le travail.
import { isResearchQuestion } from "../../../../shared/src/ticket/research-questions.ts";
import type { Connector } from "../tickets/connector.ts";
import type { Comment, Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { provenOf, type Leftover } from "../../../../shared/src/ticket/merged.ts";
import { live } from "../../../../shared/src/ticket/model.ts";
import { FORGE_ANSWERER } from "../../../../shared/src/ticket/waiting.ts";
import { HostError, type HostApi } from "./host-client.ts";
import type { UnprovenReason } from "../../../../shared/src/container-api/merged-proof.ts";

// Les exécuteurs libérés. Une erreur de l'hôte ou de la base remonte : la note est déjà écrite, l'appelant
// la dit et la reprise (le tour suivant, ou le même envoi) refait ce qui manque.
export async function retireMerged(
  tickets: Connector, host: HostApi | null | undefined, ticket: string, subtasks: Subtask[], ids: string[],
): Promise<string[]> {
  const released: string[] = [];
  for (const id of ids) {
    const s = subtasks.find((x) => x.id === id);
    if (s === undefined || s.kind !== "implementation") continue;
    if (s.status === "cancelled") continue;
    // Les correctifs de la sous-tâche partagent sa branche : leur mission porte sur du code fusionné aussi.
    const mine = new Set([s.id, ...live(subtasks).filter((x) => x.kind === "fix" && x.fixes === s.id).map((x) => x.id)]);
    const holder = host ? (await host.status()).find((e) => mine.has(e.mission?.subtask ?? ""))?.name : undefined;
    // L'exécuteur d'abord, la sous-tâche `done` ensuite : une libération qui échoue laisse la sous-tâche
    // telle qu'elle est, et le même envoi reprend ici.
    if (holder !== undefined) {
      await host!.release(holder);
      released.push(holder);
    }
    for (const r of await tickets.listRuns({ ticket })) {
      if (r.endedAt === null && mine.has(r.subtask ?? "")) await tickets.closeRun({ ticket, id: r.id, outcome: "released" });
    }
    // Une demande ouverte d'une sous-tâche fusionnée n'a plus d'objet (T-126) : elle est close, avec une note qui dit
    // pourquoi, sinon le ticket fini garderait une question en attente. Rejoué, plus rien d'ouvert.
    for (const q of (await tickets.listRequests({ ticket, open: true })).filter((r) => mine.has(r.subtask ?? "") && !isResearchQuestion(r))) {
      await tickets.answerRequest({ ticket, id: q.id, text: `${s.id} is merged into its base: nothing is left to answer.\n`, by: FORGE_ANSWERER });
    }
    // Déjà `done` (une pull request livrée, que `pr-states` note le plus souvent) : la sous-tâche reste telle
    // quelle, mais un correctif vivant sur sa branche garde son exécuteur et son passage, libérés ci-dessus.
    if (s.status === "done") continue;
    await tickets.setSubtaskStatus({ id: s.id, status: "done", ...(s.reason === "rebase" ? { reason: "rebase" as const } : {}) });
    s.status = "done";
  }
  return released;
}

// Toutes les sous-tâches d'implémentation vivantes sont fusionnées : le ticket est fini, sans QA.
export function allMerged(subtasks: Subtask[], merged: Set<string>): boolean {
  const impl = subtasks.filter((s) => s.kind === "implementation" && s.status !== "cancelled");
  return impl.length > 0 && impl.every((s) => merged.has(s.id));
}

// La QA d'un ticket dont tout le code est fusionné n'a plus d'objet (T-72) : l'exécuteur qui la tient est libéré.
export async function releaseQa(host: HostApi | null | undefined, ticket: string): Promise<string[]> {
  const released: string[] = [];
  if (!host) return released;
  for (const e of await host.status()) {
    if (e.mission?.kind === "qa" && e.mission.ticket === ticket) {
      await host.release(e.name);
      released.push(e.name);
    }
  }
  return released;
}

// Une branche de sous-tâche est-elle dans le socle de son dépôt ? Lue par l'épreuve unique de l'hôte (T-220), jamais sur la
// parole d'un agent ni du poste. Trois valeurs, que tous les appelants lisent de la même façon :
// `merged` (fusionnée), `no` (la base ne contient pas ce changement), `unproven` (l'hôte n'a pas pu l'établir : miroir pas à jour,
// conflit… ; ce n'est pas « non », le ticket ne change pas et forge réessaie). `why` dit quelle branche, contre quelle base, et ce
// qui manque ; vide quand elle est fusionnée. Un hôte sans la capacité (ou une réponse de l'ancienne forme) ne sait dire que oui ou
// non : `legacy`, et tout ce qui n'est pas fusionné y est `no`, comme avant. Une erreur de l'hôte remonte : « je ne sais pas »
// n'est jamais « fusionnée ».
export type InBase = {
  state: "merged" | "no" | "unproven"; merged: boolean; branch: string; base: string; why: string;
  reason?: UnprovenReason; detail?: string; legacy: boolean;
  // T-239 : `noted` : une note du ticket qui vaut preuve la disait déjà fusionnée (l'hôte n'a pas été appelé) ; `byPr` : l'hôte vient de la
  // prouver sur la pull request que le poste a lue ; `leftover` : l'équipe a des commits que cette pull request n'avait pas (count > 0).
  noted?: boolean; byPr?: boolean; leftover?: Leftover;
};

// Ce que le poste a lu de la pull request, déjà vérifié par le verbe (`pr-states`) : la branche où elle est entrée, le commit de fusion et
// le sommet de sa branche à la fusion. Ni numéro ni dépôt n'arrivent à l'hôte.
export type PrRead = { base: string; merge: string; tip: string };

export function inBaseText(branch: string, base: string, o: Pick<InBase, "state" | "reason" | "detail"> & { teamAhead?: boolean }): string {
  if (o.state === "merged") return "";
  if (o.state === "unproven") return `${branch} is not proven in ${base} (${o.reason ?? "unknown"}): ${o.detail ?? "the host could not tell"}`;
  return `${branch} is not in ${base}: ${o.teamAhead === true ? "the team holds commits of this branch that GitHub does not have" : "the base does not contain this change"}`;
}

// Une sous-tâche dite fusionnée le reste (T-239) : les notes de `comments` qui valent preuve (écrite après l'épreuve de l'hôte, sur la pull
// request, ou sur la parole de l'humain) répondent d'abord, sans appeler l'hôte. Sans note : avec `pr` (lue par le poste), l'hôte refait les
// deux contrôles de la pull request ; sinon, quand la sous-tâche a un lien `pr`, l'épreuve par l'arbre dit « fusionnée » mais jamais « non »
// ni « conflit » contre lui (`pr-not-read`) ; sans lien, l'épreuve par l'arbre de T-220. Un hôte sans la capacité ne reçoit ni l'un ni l'autre
// (host-client.ts) : l'ancien comportement. Tous les appelants passent par ici : aucun ne refait la règle.
export async function branchInBase(host: HostApi, ticket: Ticket, s: Subtask, comments: Comment[], pr?: PrRead): Promise<InBase> {
  const repo = ticket.repositories.find((r) => r.name === s.repository);
  if (!repo || repo.base.startsWith("stack:")) throw new HostError(`${s.id}: the base of ${s.repository} is not a branch of the repository`);
  const base = `origin/${repo.base}`;
  const branch = `agent/${s.id}`;
  if (provenOf(comments).has(s.id)) return { state: "merged", merged: true, branch, base, why: "", legacy: false, noted: true };
  const linked = s.pr !== null;
  const out = await host.inBase({ repository: s.repository, branch, base }, { proof: true, ...(linked && pr === undefined ? { linked: true } : {}), ...(linked && pr !== undefined ? { pr } : {}) });
  if (out.kind === "pr-merged") {
    return { state: "merged", merged: true, branch, base, why: "", legacy: false, byPr: true, ...(out.leftover.count > 0 ? { leftover: out.leftover } : {}) };
  }
  if (out.kind === "pr-other-base") {
    return { state: "no", merged: false, branch, base, why: `${branch} is not in ${base}: its pull request entered ${out.base}, not ${out.onto}`, legacy: false };
  }
  if (out.kind === "no-object") return { state: "merged", merged: true, branch, base, why: "", legacy: false };
  if (out.kind === "unproven") {
    return { state: "unproven", merged: false, branch, base, why: inBaseText(branch, base, { state: "unproven", reason: out.reason, detail: out.detail }), reason: out.reason, detail: out.detail, legacy: false };
  }
  const legacy = out.kind !== "not-merged";
  return { state: "no", merged: false, branch, base, why: inBaseText(branch, base, { state: "no", teamAhead: out.kind === "not-merged" && out.teamAhead }), legacy };
}
