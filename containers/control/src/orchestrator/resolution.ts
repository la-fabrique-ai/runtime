// T-154 : la sous-tâche de résolution d'un replacement, créée ICI, par l'orchestrateur, quand une mission de replacement est
// rendue (jamais par l'agent : aucun verbe d'exécuteur ne crée de sous-tâche). Elle porte le compte rendu de l'agent, comme une
// donnée, sans rien interpréter ; celui du développeur de la sous-tâche rejouée reste sous elle.
//   - des commits par-dessus la pile (`onTop` de l'évènement, que l'hôte a compté) : la sous-tâche a sa branche, que l'hôte sépare
//     de la branche rejouée (`split`), `done` : une pull request de plus en haut de la pile ;
//   - sans commit par-dessus : `cancelled` avec la note `[forge no-commit]`, sans branche à livrer.
// Chaque étape se rejoue sans effet de plus (l'évènement relu après un arrêt retrouve la sous-tâche par sa marque et l'id de l'évènement).
import type { Connector } from "../tickets/connector.ts";
import { HostError } from "./host-client.ts";
import type { HostApi } from "./host-client.ts";
import type { DoneEvent } from "../../../../shared/src/container-api/missions.ts";
import type { Subtask } from "../../../../shared/src/ticket/model.ts";
import { noCommitsOf, noCommitText } from "../../../../shared/src/ticket/no-commit.ts";
import { resolutionOf, resolutionText, resolutionTitle } from "../../../../shared/src/ticket/resolution.ts";
import { RuleError } from "./rule.ts";
import { reportText } from "./tick.ts";

export const NO_COMMIT_ON_TOP = "The replacement added no commit on top of the stack: nothing to ship for it. The agent's report is kept under this sub-task.";

// La note de l'orchestrateur sur la sous-tâche de résolution, une fois réglée : sa première ligne fait foi, la deuxième dit les commits par-dessus.
export const settledText = (resolution: string, replaced: string, onTop: number): string =>
  `[forge resolution] ${resolution} settled: the replacement of ${replaced} is recorded\nOn top: ${onTop}\n`;
const SETTLED = /^\[forge resolution\] (\S+) settled: /;
// Les sous-tâches de résolution réglées depuis l'index `after` des commentaires, avec leurs commits par-dessus.
export function settledSince(comments: { author: string; kind: string; text: string }[], after: number): Map<string, number> {
  const out = new Map<string, number>();
  comments.forEach((c, i) => {
    if (i <= after || c.author !== "orchestrator" || c.kind !== "note") return;
    const m = SETTLED.exec(c.text.split("\n", 1)[0] ?? "");
    const n = /^On top: (\d+)$/m.exec(c.text)?.[1];
    if (m !== null && n !== undefined) out.set(m[1]!, Number(n));
  });
  return out;
}

export async function settleResolution(tickets: Connector, host: HostApi, ev: DoneEvent, s: Subtask, subtasks: Subtask[]): Promise<Subtask> {
  const onTop = ev.onTop ?? 0;
  let r = subtasks.find((x) => { const m = resolutionOf(x); return m !== null && m.replaced === s.id && m.event === ev.id; });
  if (r === undefined) {
    const stack = subtasks.filter((x) => x.kind === "implementation" && x.repository === s.repository);
    r = await tickets.createSubtask({
      ticket: ev.ticket, repository: s.repository,
      // En haut de la pile, au-dessus des annulées aussi : jamais deux à une position ; son rang passe après tous les autres.
      position: stack.reduce((max, x) => Math.max(max, x.position), 0) + 1,
      rank: subtasks.reduce((max, x) => Math.max(max, x.rank), 0) + 1,
      kind: "implementation", title: resolutionTitle(s.id), text: resolutionText({ replaced: s.id, branch: ev.branch, event: ev.id, onTop }),
    });
    subtasks.push(r);
  }
  if (r.status === "done" || r.status === "cancelled") return r;
  if (onTop > 0) {
    try {
      await host.split(s.repository, `agent/${s.id}`, `agent/${r.id}`, onTop);
    } catch (e) {
      // Une erreur de l'hôte ne casse pas le tour : l'évènement reste à faire, dit comme un problème du ticket.
      if (e instanceof HostError) throw new RuleError(`${ev.ticket}: the host could not separate the commits on top of ${s.id} for ${r.id}: ${e.message.split("\n", 1)[0]}`);
      throw e;
    }
    await tickets.setSubtaskLinks({ id: r.id, branch: `agent/${r.id}` });
  }
  // Le compte rendu : sous la sous-tâche de résolution, une fois.
  if (ev.report !== null) {
    const text = reportText(r.id, ev.report);
    const { comments } = await tickets.listComments({ ticket: ev.ticket });
    if (!comments.some((c) => c.author === ev.executor && c.kind === "note" && c.text === text)) {
      await tickets.addComment({ ticket: ev.ticket, author: ev.executor, kind: "note", subtask: r.id, text });
    }
  }
  // La note qui dit que la sous-tâche est réglée, et combien de commits elle porte : la QA bornée la lit (`scopeOf`).
  const { comments } = await tickets.listComments({ ticket: ev.ticket });
  const settled = settledText(r.id, s.id, onTop);
  if (!comments.some((c) => c.author === "orchestrator" && c.kind === "note" && c.subtask === r!.id && c.text.split("\n", 1)[0] === settled.split("\n", 1)[0])) {
    await tickets.addComment({ ticket: ev.ticket, author: "orchestrator", kind: "note", subtask: r.id, text: settled });
  }
  if (onTop > 0) {
    await tickets.setSubtaskStatus({ id: r.id, status: "done" });
    r.status = "done";
    return r;
  }
  if (!noCommitsOf(comments).some((n) => n.subtask === r!.id)) {
    await tickets.addComment({ ticket: ev.ticket, author: "orchestrator", kind: "note", subtask: r.id, text: noCommitText(r.id, NO_COMMIT_ON_TOP) });
  }
  await tickets.setSubtaskStatus({ id: r.id, status: "cancelled" });
  r.status = "cancelled";
  return r;
}
