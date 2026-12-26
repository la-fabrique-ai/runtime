// T-154 : une seule mission de replacement, pour deux cas. Un agent part quand une branche entre en conflit de lignes avec sa base
// (cas du programme, `needs-agent`), ou quand la base d'un ticket relu a avancé sur des fichiers de sa pile sans conflit (ce
// que faisait la mission `recheck`, retirée). Ce fichier porte le second : les notes de l'orchestrateur qui le disent, et leur
// lecture. Rien d'un chemin de fichier n'y entre (ils viennent d'un dépôt) : la mission les relit auprès de l'hôte.
//
// L'état tient dans des notes, relues à chaque tour (jamais de verbe de plus au connecteur) :
// - la note de retour en QA (`[forge replay] <ticket> goes back to QA: …`) porte la ligne `Reread: <since> <tip> <base>` :
//   la pile est replacée par le programme, puis un agent la relit ; elle tient lieu de marque quand le tour s'arrête entre les deux ;
// - la note de la sous-tâche du haut (`[forge rebase] <branche> goes to an agent: …`) porte la même ligne : c'est elle que la
//   mission lit pour dire lequel des deux cas l'a fait partir.
import type { Comment } from "../../../../shared/src/ticket/model.ts";
import { VERDICT_AUTHOR } from "../../../../shared/src/ticket/verdicts.ts";

const REREAD = /^Reread: ([0-9a-f]{40}) ([0-9a-f]{40}) (\S+)$/;
const first = (c: Comment): string => c.text.split("\n", 1)[0] ?? "";
const note = (c: Comment): boolean => c.author === VERDICT_AUTHOR && c.kind === "note";

// Ce que la mission a besoin de savoir d'une base qui a avancé : d'où (`since`, le dernier point connu bon), jusqu'où (`tip`),
// et la base de la première branche (`base`, pour demander à l'hôte les fichiers en commun).
export type Reread = { since: string; tip: string; base: string };

const line = (r: Reread): string => `Reread: ${r.since} ${r.tip} ${r.base}`;

// La note de retour en QA : écrite avant le statut et avant le replacement.
export function backToQaText(ticket: string, r: Reread): string {
  return `[forge replay] ${ticket} goes back to QA: ${r.base} advanced to ${r.tip.slice(0, 12)} on files of its stack (no conflict in text): ` +
    `the stack is replaced first, then an agent reads it.\n${line(r)}\n`;
}

// La note de la sous-tâche du haut, une fois la pile replacée : pourquoi un agent.
export function rereadAgentText(branch: string, r: Reread): string {
  return `[forge rebase] ${branch} goes to an agent: ${r.base} advanced to ${r.tip.slice(0, 12)} on files of the stack (no conflict in text), ` +
    `the stack is replaced, the agent reads it, then QA again.\n${line(r)}`;
}

const readLine = (c: Comment): Reread | null => {
  for (const l of c.text.split("\n")) {
    const m = REREAD.exec(l);
    if (m) return { since: m[1]!, tip: m[2]!, base: m[3]! };
  }
  return null;
};

// La relecture due : la dernière note de retour en QA qui la porte, écrite après la dernière QA, et qu'aucune note de la sous-tâche
// du haut (`[forge rebase] <branche> goes to an agent: …`) ne suit. Null : rien n'est dû (ou l'agent est déjà parti).
export function rereadDue(comments: Comment[], topBranch: string): Reread | null {
  const qa = comments.reduce((n, c, i) => (c.kind === "qa-report" ? i : n), -1);
  const sent = `[forge rebase] ${topBranch} goes to an agent: `;
  for (let i = comments.length - 1; i > qa; i--) {
    const c = comments[i]!;
    if (!note(c)) continue;
    if (first(c).startsWith(sent)) return null;
    if (/^\[forge replay\] \S+ goes back to QA: /.test(first(c))) return readLine(c);
  }
  return null;
}

// Ce que dit la dernière note de replacement de la sous-tâche : la relecture qui l'a fait partir, ou null (un conflit de lignes).
export function rereadOf(comments: Comment[], subtask: string): Reread | null {
  const last = comments.filter((c) => c.author === "orchestrator" && c.kind === "note" && c.subtask === subtask && first(c).startsWith("[forge rebase] ")).at(-1);
  return last === undefined ? null : readLine(last);
}
