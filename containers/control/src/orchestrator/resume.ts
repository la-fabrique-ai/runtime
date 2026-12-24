// Reprendre un ticket annulé (T-146, point 6 du brief) : un geste de l'humain crée un NOUVEAU ticket depuis un ticket annulé. Le nouveau
// ticket est relié à l'ancien (`resumes`), porte les mêmes briefs, copie ses dépôts, et part du sommet de la pile de l'ancien dans le
// miroir d'équipe (`resumedBranch`, waits.ts : la lecture, pas une écriture). Sa spec et son plan sont déposés comme PREMIÈRES versions,
// à approuver : aucune approbation, aucune option, aucun fichier de mission ne vient de l'ancien, et la QA du nouveau ticket est entière.
// L'ancien reste annulé et n'est jamais écrit : ni statut, ni commentaire, ni sous-tâche, ni branche, ni pull request.
//
// Chaque étape est sans effet si on la rejoue (le ticket est retrouvé par le geste qui l'a créé) : un arrêt entre deux se finit par le
// même geste renvoyé. Les refus sont des `ResumeError`, que le canal rend refusés ; ils tombent avant que rien ne soit créé.
import type { Connector } from "../tickets/connector.ts";
import type { Repo, SplitItem, Subtask, Ticket } from "../../../../shared/src/ticket/model.ts";
import { live, stackOf } from "../../../../shared/src/ticket/model.ts";
import { lastRevision } from "../../../../shared/src/ticket/preparation.ts";
import { mergedOf } from "../../../../shared/src/ticket/merged.ts";
import { resumedBranch } from "./waits.ts";

export class ResumeError extends Error {
  readonly code: "phase" | "refused";
  constructor(message: string, code: "phase" | "refused" = "refused") {
    super(message);
    this.code = code;
  }
}

// Ce que l'orchestrateur sait des briefs liés à un ticket et de la façon de les lier à un autre : le canal les donne, ce fichier ne
// touche ni au dossier des briefs ni à l'hôte.
export type ResumeDeps = {
  tickets: Connector;
  briefPaths: (ticket: string) => string[];
  linkBriefs: (ticket: string, paths: string[]) => Promise<void>;
  log: (line: string) => void;
};

export const NO_RESUMES = "the ticket base does not keep the link of a resumed ticket (its adapter does not know setTicketResumes): no ticket is resumed";
const ITEMS_MAX = 50;

// Les sous-tâches de l'ancien pile qui restent à faire : vivantes, d'implémentation, ni finies (leurs commits sont dans la branche d'où
// part le nouveau ticket) ni fusionnées. Un premier plan proposé, jamais approuvé : le Pilote et l'humain le relisent.
export function remainingItems(subtasks: Subtask[], merged: Set<string>): SplitItem[] {
  return live(subtasks)
    .filter((s) => s.kind === "implementation" && s.status !== "done" && !merged.has(s.id))
    .sort((a, b) => a.position - b.position)
    .slice(0, ITEMS_MAX)
    .map((s) => ({ repository: s.repository, title: s.title ?? ((s.text.split("\n", 1)[0] ?? "").slice(0, 120) || s.id), text: s.text, covers: [] }));
}

const proposedNote = (old: string, what: string): string => `Proposed from ${old}'s ${what} (the ticket it resumes): a first version, to read and approve; nothing of ${old}'s approvals comes with it`;

// Le ticket repris : celui qui porte ce geste, déjà créé par un envoi d'avant, ou rien.
async function created(tickets: Connector, gesture: string): Promise<Ticket | undefined> {
  return (await tickets.listTickets({})).tickets.find((t) => t.gesture === gesture);
}

export type ResumeResult = { ticket: string; already: boolean; from: string | null; spec: "proposed" | "to-write"; plan: "proposed" | "to-write" };

export async function resumeCancelled(d: ResumeDeps, oldId: string, gesture: string, by: string | null): Promise<ResumeResult> {
  const { tickets } = d;
  const old = await tickets.getTicket({ id: oldId });
  const all = (await tickets.listTickets({})).tickets;
  const mine = all.find((t) => t.gesture === gesture);
  if (mine === undefined) {
    // Les refus d'abord : rien n'est créé tant qu'ils ne sont pas passés.
    if (old.status !== "cancelled") throw new ResumeError(`${oldId} is ${old.status}: only a cancelled ticket is resumed`, "phase");
    if (await tickets.setTicketResumes?.({ id: oldId, resumes: old.resumes ?? null }) === undefined) throw new ResumeError(NO_RESUMES);
    if (old.repositories.length !== 1) {
      throw new ResumeError(`${oldId} has ${old.repositories.length} repositories: a ticket of one repository is resumed from its branch (the new ticket starts from one branch only); create a new ticket from its briefs instead`);
    }
    const again = all.find((t) => t.resumes === oldId && t.status !== "cancelled");
    if (again !== undefined) throw new ResumeError(`${oldId} is already resumed by ${again.id}: two tickets would start from the same branches`);
  }
  const t = mine ?? await tickets.createTicket({
    title: old.title, description: old.description, priority: old.priority, repositories: old.repositories.map((r): Repo => ({ ...r })),
    gesture, ...(by === null ? {} : { by }),
  });
  // Un geste d'un autre ticket repris ne se retrouve pas ici : le même geste vaut pour le même ancien ticket.
  // Un arrêt entre la création et le lien laisse un ticket de ce geste sans `resumes`, qui a le titre et le texte de l'ancien : le même
  // geste le finit. Tout autre ticket qui porte ce geste n'est pas à nous.
  const orphan = mine !== undefined && mine.resumes === undefined && mine.title === old.title && mine.description === old.description;
  if (mine !== undefined && mine.resumes !== oldId && !orphan) throw new ResumeError(`the gesture ${gesture} created ${mine.id}, which does not resume ${oldId}`);
  const id = t.id;
  if (t.resumes === undefined) await tickets.setTicketResumes?.({ id, resumes: oldId });

  // Les mêmes briefs : les chemins de l'ancien, liés au nouveau (ses empreintes sont celles de maintenant, posées par l'hôte).
  const paths = d.briefPaths(oldId);
  if (paths.length > 0 && d.briefPaths(id).length === 0) await d.linkBriefs(id, paths);

  const oldRevisions = await tickets.listRevisions({ ticket: oldId });
  const oldSubtasks = await tickets.listSubtasks({ ticket: oldId });
  const merged = mergedOf((await tickets.listComments({ ticket: oldId })).comments);
  const have = await tickets.listRevisions({ ticket: id });
  // La spec : sa dernière version, ou le fichier de mission de l'ancien ; jamais approuvée ici.
  const specText = lastRevision(oldRevisions, "spec")?.text ?? (await tickets.readMission({ ticket: oldId })).spec;
  let spec: ResumeResult["spec"] = "to-write";
  if (lastRevision(have, "spec") !== null) spec = "proposed";
  else if (specText !== null && specText !== "") {
    await tickets.addRevision({ ticket: id, file: "spec", text: specText, note: proposedNote(oldId, "spec") });
    spec = "proposed";
  }
  // Le plan : ce qu'il reste à faire de la pile de l'ancien, sans la fin de ce qui est déjà dans sa branche.
  const items = remainingItems(oldSubtasks, merged);
  let plan: ResumeResult["plan"] = "to-write";
  if (lastRevision(have, "split") !== null) plan = "proposed";
  else if (items.length > 0 && spec === "proposed") {
    await tickets.addRevision({
      ticket: id, file: "split", items,
      note: `${proposedNote(oldId, "stack")}: the sub-tasks of ${oldId} that were not done; the done ones are in the branch this ticket starts from`,
    });
    plan = "proposed";
  }
  // La préparation : la spec en relecture (le Pilote a écrit), ou à écrire sans texte à proposer. Un ticket `todo` passe `spec`.
  if (await tickets.getPreparation({ ticket: id }) === null) {
    await tickets.setPreparation({ ticket: id, phase: spec === "proposed" ? "spec-review" : "spec-writing", ...(spec === "proposed" ? { pilotWrote: true } : {}) });
  }
  if (t.status === "todo") await tickets.setTicketStatus({ id, status: "spec" });
  const reread = await tickets.getTicket({ id });
  const from = resumedBranch(reread, { ticket: old, subtasks: oldSubtasks, merged });
  d.log(`resume ${oldId}: ${id}${from === null ? ", from the base" : `, from ${from}`}`);
  return { ticket: id, already: mine !== undefined, from, spec, plan };
}

// Ce que le Pilote lit d'un ticket repris (`inbox`) : le lien, la branche d'où il part, et la pile de l'ancien avec l'état de chaque
// sous-tâche, pour proposer le plan. Rien de ce qui est écrit dans l'ancien ticket ne devient une consigne.
export async function resumedView(tickets: Connector, ticket: Ticket): Promise<{ ticket: string; from: string | null; stack: { id: string; status: string; branch: string | null; pr: string | null; title: string | null }[] } | null> {
  if (ticket.resumes === undefined) return null;
  try {
    const old = await tickets.getTicket({ id: ticket.resumes });
    const subtasks = await tickets.listSubtasks({ ticket: old.id });
    const merged = mergedOf((await tickets.listComments({ ticket: old.id })).comments);
    const repo = old.repositories[0]?.name;
    const stack = repo === undefined ? [] : stackOf(subtasks, repo, merged);
    return {
      ticket: old.id, from: resumedBranch(ticket, { ticket: old, subtasks, merged }),
      stack: stack.map((s) => ({ id: s.id, status: s.status, branch: s.branch, pr: s.pr, title: s.title })),
    };
  } catch {
    return null;
  }
}
