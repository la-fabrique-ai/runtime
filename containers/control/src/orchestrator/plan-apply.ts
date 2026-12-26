// L'application d'une version du plan approuvée sur un ticket parti (T-146) : le sort de chaque sous-tâche. Appelée par `approve`
// (channel.ts) après que la version est approuvée ; chaque étape est sans effet si on la rejoue (un arrêt entre deux laisse le
// changement ouvert, et le même geste renvoyé finit ce qui manque). Les refus sont des `FatesError`, que le canal rend `refused`.
import type { Connector } from "../tickets/connector.ts";
import type { HostApi } from "./host-client.ts";
import type { SplitItem, Subtask } from "../../../../shared/src/ticket/model.ts";
import { VERDICT_AUTHOR } from "../../../../shared/src/ticket/verdicts.ts";
import { changesStack, FatesError, livingImplementation, stackedOn, type FatePlan } from "./plan-fates.ts";

// La première ligne des notes que forge écrit sur une sous-tâche refaite, retirée ou jetée : `launch` la lit pour dire à la mission
// que sa branche porte déjà du travail (`redoneAs`), et un rejeu ne l'écrit pas deux fois.
export const REDO_MARK = "[forge redo]";
export const REMOVE_MARK = "[forge removed]";
export const DISCARD_MARK = "[forge discarded]";

// Ce que `launch` lit : la sous-tâche a été refaite par une version du plan, et sa branche porte le travail d'avant.
export const wasRedone = (comments: { subtask: string | null; text: string }[], id: string): boolean =>
  comments.some((c) => c.subtask === id && c.text.startsWith(`${REDO_MARK} `));

type Deps = { tickets: Connector; host: HostApi | null | undefined; log: (line: string) => void };

const noteOnce = async (d: Deps, ticket: string, subtask: string, text: string): Promise<void> => {
  const { comments } = await d.tickets.listComments({ ticket });
  if (comments.some((c) => c.subtask === subtask && c.text === text)) return;
  await d.tickets.addComment({ ticket, author: VERDICT_AUTHOR, kind: "note", subtask, text });
};

// Ce que « jeter le travail et recommencer » met de côté, dit à l'humain avant son oui : la branche de chaque sous-tâche à refaire
// qu'il veut voir repartir de sa base. Rien n'est supprimé : la branche garde son nom dans le miroir d'équipe, et la sous-tâche
// refaite est une sous-tâche neuve (autre id, autre branche) qui part de la base de la pile.
export function discardWarning(ticket: string, ids: string[], subtasks: Subtask[]): string {
  const lines = ids.map((id) => {
    const s = subtasks.find((x) => x.id === id)!;
    return `${id} (branch agent/${id}${s.pr === null ? "" : `, pull request ${s.pr}`}): its commits stay on that branch in the team mirror; the sub-task is redone as a new sub-task that starts from the base`;
  });
  return `${ticket}: throwing the work away sets aside ${ids.length === 1 ? "this branch" : "these branches"} (no commit is deleted): ${lines.join("; ")}. Send confirm once you have seen it.`;
}

// Les refus que « jeter » pose, avant tout changement.
export function checkDiscard(plan: FatePlan, ids: string[], subtasks: Subtask[]): void {
  for (const id of ids) {
    const r = plan.redone.find((x) => x.subtask.id === id);
    if (r === undefined) throw new FatesError(`discard names ${id}, which the version does not redo`);
    if (r.subtask.pr !== null) throw new FatesError(`${id} has a pull request (${r.subtask.pr}): its work is not thrown away, it is redone on its branch`);
    const above = stackedOn(r.subtask, subtasks, plan.removed).filter((x) => !plan.redone.some((y) => y.subtask.id === x.id && ids.includes(y.subtask.id)));
    if (above.length > 0) throw new FatesError(`${id} cannot start from its base: ${above.map((x) => x.id).join(", ")} ${above.length === 1 ? "is" : "are"} stacked on it (redo or remove them too, or keep the work of ${id})`);
  }
}

export const NO_SUBTASK_TEXT = "the ticket base does not keep the text of a sub-task (its adapter does not know setSubtaskText): a version that redoes a sub-task cannot be applied";

// Un adaptateur qui ne connaît pas `setSubtaskText` répond `unknown op` : le client rend `undefined`, la propriété existe toujours.
// La présence se prouve donc par un appel, avant tout changement : le texte actuel de la première sous-tâche à refaire, réécrit tel quel.
export async function requireSubtaskText(tickets: Connector, plan: FatePlan, discard: string[]): Promise<void> {
  const first = plan.redone.find(({ subtask: s }) => !discard.includes(s.id) && s.status !== "cancelled");
  if (first === undefined) return;
  if (await tickets.setSubtaskText?.({ id: first.subtask.id, title: first.subtask.title ?? first.item.title, text: first.subtask.text }) === undefined) throw new FatesError(NO_SUBTASK_TEXT);
}

// Applique le sort. `discard` : les sous-tâches à refaire qui repartent de leur base (déjà confirmées). Rend les missions à arrêter.
export async function applyPlan(d: Deps, ticket: string, plan: FatePlan, discard: string[], items: SplitItem[]): Promise<{ stopped: string[] }> {
  const { tickets } = d;
  await requireSubtaskText(tickets, plan, discard);
  const toStop: { id: string; reason: "changes" | "cancelled" }[] = [];
  // Refaites : le texte neuf, la sous-tâche prête (une finie repart), le mot « refaite » ; leur mission est arrêtée si elle tourne.
  for (const { subtask: s, item } of plan.redone) {
    if (discard.includes(s.id) || s.status === "cancelled") continue;
    if (s.title !== item.title || s.text !== item.text) await tickets.setSubtaskText?.({ id: s.id, title: item.title, text: item.text });
    await noteOnce(d, ticket, s.id, `${REDO_MARK} ${s.id}: redone by an approved version of the plan; its branch agent/${s.id} keeps its commits, the new mission starts from them\n`);
    if (s.status === "done") await tickets.setSubtaskStatus({ id: s.id, status: "ready" });
    else if (s.status === "in-dev") toStop.push({ id: s.id, reason: "changes" });
  }
  // Jetées : une sous-tâche neuve prend la place, l'ancienne est annulée avec ses commits (sa branche reste, jamais supprimée).
  const living = livingImplementation(await tickets.listSubtasks({ ticket }));
  const referenced = new Set(items.flatMap((i) => (i.subtask === undefined ? [] : [i.subtask])));
  const extras = living.filter((s) => !referenced.has(s.id));
  const take = (item: SplitItem): Subtask | undefined => {
    const at = extras.findIndex((s) => s.repository === item.repository && s.text === item.text && s.title === item.title);
    return at < 0 ? undefined : extras.splice(at, 1)[0];
  };
  const create = async (item: SplitItem): Promise<Subtask> => {
    const all = await tickets.listSubtasks({ ticket });
    const position = Math.max(0, ...all.filter((x) => x.repository === item.repository).map((x) => x.position)) + 1;
    const rank = Math.max(0, ...all.map((x) => x.rank)) + 1;
    return tickets.createSubtask({ ticket, repository: item.repository, position, rank, kind: "implementation", title: item.title, text: item.text });
  };
  for (const { subtask: s, item } of plan.redone) {
    // Une sous-tâche déjà annulée est une jetée que le geste rejoué finit (sa remplaçante existe ou se crée).
    if (!discard.includes(s.id) && s.status !== "cancelled") continue;
    const fresh = take(item) ?? await create(item);
    await noteOnce(d, ticket, s.id, `${DISCARD_MARK} ${s.id}: set aside by an approved version of the plan, redone as ${fresh.id}; its commits stay on agent/${s.id} in the team mirror\n`);
    if (s.status !== "cancelled") await tickets.setSubtaskStatus({ id: s.id, status: "cancelled" });
    if (s.status === "in-dev") toStop.push({ id: s.id, reason: "cancelled" });
  }
  // Retirées : annulées, leurs commits restent.
  for (const s of plan.removed) {
    await noteOnce(d, ticket, s.id, `${REMOVE_MARK} ${s.id}: removed by an approved version of the plan; its commits stay on agent/${s.id}\n`);
    if (s.status !== "cancelled") await tickets.setSubtaskStatus({ id: s.id, status: "cancelled" });
    if (s.status === "in-dev") toStop.push({ id: s.id, reason: "cancelled" });
  }
  // Neuves : par-dessus la pile.
  for (const item of plan.added) if (take(item) === undefined) await create(item);
  const stopped: string[] = [];
  if (toStop.length > 0) {
    if (d.host === undefined || d.host === null) throw new FatesError("the host does not answer: the missions to stop were not stopped; send the approval again");
    const all = await tickets.listSubtasks({ ticket });
    try {
      for (const e of await d.host.status()) {
        const m = e.mission;
        if (m === null || m === undefined || m.ticket !== ticket || m.subtask === undefined) continue;
        const own = toStop.find((x) => x.id === m.subtask || all.some((f) => f.id === m.subtask && f.kind === "fix" && f.fixes === x.id));
        if (own === undefined) continue;
        await d.host.stop(e.name, own.reason);
        stopped.push(m.subtask);
      }
    } catch (e) {
      throw new FatesError(`the sub-tasks are changed, but a mission was not stopped: ${e instanceof Error ? e.message : String(e)}; send the approval again`);
    }
  }
  return { stopped };
}

export { changesStack };
