// Quels autres tickets ouverts partagent des fichiers changés avec celui-ci (T-56) : une ligne du compte rendu de
// relecture, pour que l'humain choisisse l'ordre de fusion. C'est le calcul du cas 1 (les fichiers que deux
// ensembles de commits changent), entre deux piles, fait par l'hôte en lecture seule (verbe `overlap`).
// Une information : rien n'attend, rien n'est refusé, aucun agent n'en juge. Une panne de l'hôte ou de la base
// n'écrit pas la ligne (elle ne retient jamais l'entrée en revue). Les chemins viennent d'un dépôt : la ligne n'en
// cite que le nombre, comme la note du point vérifié.
import type { Connector } from "../tickets/connector.ts";
import type { HostApi } from "./host-client.ts";
import { OVERLAP_OTHERS_MAX } from "../../../../shared/src/container-api/missions.ts";
import { mergedOf } from "../../../../shared/src/ticket/merged.ts";
import { ConnectorError, stackOf } from "../../../../shared/src/ticket/model.ts";
import type { Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { HostError } from "./host-client.ts";

// Les tickets dont la pile peut encore gêner celle-ci : tout ticket ouvert qui a une pile.
const OPEN = ["dev", "qa", "human-review", "pr-review"] as const;

const topOf = async (tickets: Connector, t: Ticket): Promise<{ id: string; branch: string } | null> => {
  const repository = t.repositories[0]?.name;
  if (t.repositories.length !== 1 || repository === undefined) return null;
  const subtasks: Subtask[] = await tickets.listSubtasks({ ticket: t.id });
  const stack = stackOf(subtasks, repository, mergedOf((await tickets.listComments({ ticket: t.id })).comments));
  const top = stack.at(-1);
  return top === undefined ? null : { id: t.id, branch: `agent/${top.id}` };
};

// La ligne, ou null : aucun ticket en commun, un ticket de plusieurs dépôts ou sans pile, une panne.
export async function sharedLine(tickets: Connector, host: HostApi, ticket: string): Promise<string | null> {
  try {
    const mine = await tickets.getTicket({ id: ticket });
    const repository = mine.repositories[0]?.name;
    const base = mine.repositories[0]?.base;
    if (mine.repositories.length !== 1 || repository === undefined || base === undefined || base.startsWith("stack:")) return null;
    const own = await topOf(tickets, mine);
    if (own === null) return null;
    const others: { id: string; branch: string }[] = [];
    for (const t of (await tickets.listTickets({ status: [...OPEN] })).tickets) {
      if (t.id === ticket || t.repositories.length !== 1 || t.repositories[0]!.name !== repository) continue;
      const top = await topOf(tickets, t);
      if (top !== null) others.push(top);
    }
    if (others.length === 0) return null;
    const found = await host.overlap(repository, `origin/${base}`, own.branch, others.slice(0, OVERLAP_OTHERS_MAX).map((o) => o.branch));
    const named = found.flatMap((f) => {
      const o = others.find((x) => x.branch === f.top);
      return o === undefined ? [] : [`${o.id} (${f.sharedCount} file${f.sharedCount === 1 ? "" : "s"})`];
    });
    if (named.length === 0) return null;
    return `Open tickets that change the same files as ${ticket}: ${named.join(", ")}. Information only: nothing waits, you choose the order of the merges.`;
  } catch (e) {
    if (e instanceof HostError || e instanceof ConnectorError) return null;
    throw e;
  }
}
