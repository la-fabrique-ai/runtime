// La pile de chaque dépôt d'un ticket, telle que le contrôle la donne : lue par `forge team ticket` (pour forge
// ship) et par l'aperçu (le haut de la pile qu'il lance).
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import type { Comment, Subtask } from "../../../../shared/src/ticket/model.ts";import { prOwner } from "../../../../shared/src/ticket/review.ts";

export type ReplySubtask = { id: string; repository: string; position: number; status: string; kind: string; pr: string | null; title?: string | null; text: string };

export type ReplyTicket = {
  ticket: { id: string; title: string; status: string; repositories: { name: string; base: string }[]; dependsOn?: string[]; changing?: { file: string; revision: number } };
  subtasks: ReplySubtask[];
  comments: Comment[];
  // Le ticket attendu et sa branche `agent/<id>` d'où le ticket part (T-23) ; absente d'un contrôle d'avant.
  startsFrom?: { ticket: string; branch: string } | null;
};

// La pile de chaque dépôt du ticket : ses sous-tâches d'implémentation non annulées, par position, le bas
// d'abord ; un dépôt sans sous-tâche n'en a pas. Lue aussi par l'aperçu (le haut de la pile qu'il lance).
export function ticketStacks(id: string, p: ProjectConfig, ticket: ReplyTicket["ticket"], subtasks: ReplySubtask[], startsFrom: ReplyTicket["startsFrom"] = null) {
  // `startsFrom` du contrôle dit le ticket attendu et sa branche `agent/<id>` ; un seul dépôt.
  const from = startsFrom !== null && ticket.repositories.length === 1 ? startsFrom : null;
  return ticket.repositories.map((r) => {
    if (r.base.startsWith("stack:")) throw new ForgeError(`${id}: ${printableText(r.name)} is based on another ticket's stack, which comes with part 4`);
    const own = subtasks.filter((s) => s.kind === "implementation" && s.repository === r.name && s.status !== "cancelled")
      .sort((a, b) => a.position - b.position);
    return {
      repository: r.name, base: `origin/${r.base}`,
      // Un ticket n'a qu'un dépôt quand il part d'un autre (T-23) ; la pile de ce dépôt s'y pose.
      startsFrom: from, specDir: p.repositories[r.name]?.specDir ?? null,
      // `carries` : les sous-tâches que sa PR porte, elle-même et ses correctifs (spec T-24).
      subtasks: own.map((s) => ({
        id: s.id, branch: `agent/${s.id}`, text: s.text.split("\n", 1)[0] ?? "",
        // Le titre de la sous-tâche, celui de la PR de secours ; la première ligne du texte quand il est nul.
        title: s.title?.trim() ? s.title : (s.text.split("\n", 1)[0] ?? ""), pr: s.pr,
        carries: 1 + subtasks.filter((f) => f.kind === "fix" && f.status !== "cancelled" && prOwner(subtasks as unknown as Subtask[], f.id) === s.id).length,
      })),
    };
  }).filter((s) => s.subtasks.length > 0);
}
