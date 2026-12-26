// Une seule mission de replacement, pour deux cas : un conflit de lignes entre une branche et sa base (`needs-agent`, le programme n'y
// peut rien), et le geste de l'humain (`forge ticket <id> replace`, T-190) : la pile est replacée par le programme, puis un agent lit
// ce qui est arrivé sur la base contre ce que fait la pile, conflit de fond compris. Une base qui avance sans conflit de texte ne
// lance plus rien (T-190) : les notes que ce cas écrivait (T-154) restent LUES, pour un ticket qui les porte à la mise à jour.
// Ce fichier porte les notes de l'orchestrateur qui le disent, et leur lecture. Rien d'un chemin de fichier n'y entre (ils viennent
// d'un dépôt) : la mission les relit auprès de l'hôte.
//
// L'état tient dans des notes, relues à chaque tour (jamais de verbe de plus au connecteur) :
// - la note de retour en QA (`[forge replay] <ticket> goes back to QA: …`) porte la ligne `Reread: <since> <tip> <base>` :
//   la pile est replacée par le programme, puis un agent la relit ; elle tient lieu de marque quand le tour s'arrête entre les deux ;
// - la note de la sous-tâche du haut (`[forge rebase] <branche> goes to an agent: …`) porte la même ligne : c'est elle que la
//   mission lit pour dire lequel des deux cas l'a fait partir.
import type { Comment } from "../../../../shared/src/ticket/model.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "../../../../shared/src/ticket/verdicts.ts";

const REREAD = /^Reread: ([0-9a-f]{40}) ([0-9a-f]{40}) (\S+)$/;
const first = (c: Comment): string => c.text.split("\n", 1)[0] ?? "";
const note = (c: Comment): boolean => c.author === VERDICT_AUTHOR && c.kind === "note";

// Ce que la mission a besoin de savoir d'une base qui a avancé : d'où (`since`, le dernier point connu bon), jusqu'où (`tip`),
// et la base de la première branche (`base`, pour demander à l'hôte les fichiers en commun).
export type Reread = { since: string; tip: string; base: string };

const line = (r: Reread): string => `Reread: ${r.since} ${r.tip} ${r.base}`;

// Le début de la note du geste de l'humain : elle ne se défait jamais (la sortie d'un replacement « sans conflit » la laisse en cours).
export const GESTURE_HEAD = "the human asked for the stack to be replaced on its base";

// La note du geste (`ticket.replace`) : écrite avant le statut et avant le replacement. Avec `r`, elle porte la ligne `Reread:` : un
// agent lira ce qui est arrivé sur la base ; sans (la base n'a rien gagné, ou l'hôte n'a pas su le dire), la pile est replacée et la QA repart.
export function gestureText(ticket: string, r: Reread | null): string {
  return `[forge replay] ${ticket} goes back to QA: ${GESTURE_HEAD}, the stack is replaced first` +
    `${r === null ? "" : `, then an agent reads what arrived on ${r.base} (up to ${r.tip.slice(0, 12)}) against what the stack does`}.\n${r === null ? "" : `${line(r)}\n`}`;
}

// La note de la sous-tâche du haut, une fois la pile replacée : pourquoi un agent.
export function rereadAgentText(branch: string, r: Reread): string {
  return `[forge rebase] ${branch} goes to an agent: the stack is replaced, the agent reads what arrived on ${r.base} (up to ${r.tip.slice(0, 12)}) ` +
    `against what the stack does, then QA again.\n${line(r)}`;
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

// T-190, la sortie : ce que l'ancienne règle écrivait pour un ticket « sans conflit de texte » : le retour en QA d'une base qui a
// touché des fichiers de la pile (T-154) ou après un silence de l'hôte (T-71). Une note du geste de l'humain n'en est pas une.
export const isNoConflictBack = (c: Comment): boolean =>
  note(c) && /^\[forge replay\] \S+ goes back to QA: (\S+ advanced to |the host could not say )/.test(first(c));

// Le geste de l'humain demandé depuis le dernier verdict de la QA : le replacement est son ordre, il n'est jamais défait.
export function gestureAsked(comments: Comment[]): boolean {
  const verdict = comments.reduce((n, c, i) => (note(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  return comments.slice(verdict + 1).some((c) => note(c) && first(c).includes(`goes back to QA: ${GESTURE_HEAD}`));
}
