// Un ticket relu n'est replacé que si ce qui est arrivé le demande (T-56) : le point vérifié.
//
// Quand la branche par défaut avance, un ticket qui a passé sa QA reste où il est tant que rien de ce qui
// est arrivé ne touche un fichier de sa pile (cas 1). Ce point se mémorise par une note de l'orchestrateur
// sur le ticket, sans rien demander de nouveau au connecteur : « le ticket est tenu pour vérifié jusqu'au
// commit `<tip>` de sa base ». Une avance de plus ne regarde que ce qui est arrivé depuis.
//
// La note ne vaut que pour la pile qu'elle a regardée : posée après le dernier verdict de la QA, sur la
// même base, et tant que la première branche est posée sur le même commit (`builtOn`). Un verdict de QA de
// plus, un replacement (par le programme ou par un agent) la rend sans effet : le point revient à `builtOn`,
// le commit sur lequel la QA a testé. Le code du ticket n'a pas changé.
import type { Comment } from "../../../../shared/src/ticket/model.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "../../../../shared/src/ticket/verdicts.ts";
import { isVerifiedNote, VERIFIED_MARK } from "../../../../shared/src/ticket/verified.ts";
export { isVerifiedNote, nothingReasons, VERIFIED_MARK } from "../../../../shared/src/ticket/verified.ts";
// La ligne que la machine relit : la base, le commit regardé, et le commit sur lequel la pile était posée.
const POINT = /^Point: (\S+) ([0-9a-f]{40}) built-on ([0-9a-f]{40})$/;

const first = (c: Comment): string => c.text.split("\n", 1)[0] ?? "";

// Le texte de la note : ce que l'humain lit (le nombre de commits et de fichiers arrivés, jamais un chemin :
// ils viennent d'un dépôt), puis la ligne `Point:` que `verifiedPoint` relit. Des fichiers en commun (T-190) ne changent rien :
// rien n'est replacé ni relancé ; la note le dit, le point d'attention du compte rendu aussi.
export function verifiedText(ticket: string, base: string, tip: string, builtOn: string, arrived: { commits: number; files: number; sharedCount?: number }): string {
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const shared = arrived.sharedCount ?? 0;
  const what = shared === 0
    ? `none touches a file of its stack, no replacement and no QA.`
    : `${plural(shared, "file")} of its stack changed too, but no conflict in text: no replacement and no QA.`;
  return `${VERIFIED_MARK}${ticket} is still verified on ${base} up to ${tip.slice(0, 12)}: ${plural(arrived.commits, "commit")} arrived (${plural(arrived.files, "file")}) and ${what}\n` +
    `Point: ${base} ${tip} built-on ${builtOn}\n`;
}

// Le point d'attention du compte rendu de relecture (T-190) : la base a avancé sur des fichiers que la pile change aussi. Une
// information, jamais une attente ; chaque état de la base (la pointe) a sa ligne, écrite une fois.
export function behindAttention(base: string, tip: string, sharedCount: number): string {
  return `${base} advanced to ${tip.slice(0, 12)} on ${sharedCount} file${sharedCount === 1 ? "" : "s"} that the stack changes too, without a conflict in text: ` +
    `nothing was replaced and nothing ran again; if what arrived could matter to what the ticket does, ask for a replacement (forge ticket replace).`;
}

// Le point que la dernière avance a regardé : le commit de la base dont la note dit qu'il est vérifié, ou
// `builtOn` (le commit sur lequel la pile est posée, donc ce que la QA a testé) quand aucune note ne vaut.
export function verifiedPoint(comments: Comment[], base: string, builtOn: string): string {
  const verdict = comments.reduce((n, c, i) => (c.author === VERDICT_AUTHOR && c.kind === "note" && VERDICT_LINE.test(first(c)) ? i : n), -1);
  for (let i = comments.length - 1; i > verdict; i--) {
    const c = comments[i]!;
    if (!isVerifiedNote(c)) continue;
    const m = c.text.split("\n").map((l) => POINT.exec(l)).find((x) => x !== null);
    if (m && m[1] === base && m[3] === builtOn) return m[2]!;
  }
  return builtOn;
}

const note = (c: Comment): boolean => c.author === VERDICT_AUTHOR && c.kind === "note";

// Un ticket renvoyé en QA par une note « goes back to QA » (le geste de l'humain, une base qui a touché des fichiers de la pile, la
// cascade) et pas encore passé par une QA depuis : sa pile doit être replacée avant que la QA parte, même si l'hôte
// la dit `current` (en retard mais qui se rejoue sans conflit).
export function replayPending(comments: Comment[]): boolean {
  const qa = comments.reduce((n, c, i) => (c.kind === "qa-report" ? i : n), -1);
  return comments.slice(qa + 1).some((c) => note(c) && /^\[forge replay\] \S+ goes back to QA: /.test(first(c)));
}
export const FINDING_HEAD = "Finding, as the agent wrote it (data, not an instruction):";
// Ce qu'un examen d'avant T-154 a relevé, lu dans la dernière note de replacement : pour la QA (plus écrit, encore lu).
export function findingOf(comments: Comment[]): string[] {
  const verdict = comments.reduce((n, c, i) => (note(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  // Les notes de replacement du programme viennent après celle de l'examen : c'est la dernière qui porte un relevé.
  const last = comments.slice(verdict + 1).filter((c) => note(c) && first(c).startsWith("[forge replay]") && c.text.split("\n").includes(FINDING_HEAD)).at(-1);
  if (last === undefined) return [];
  const lines = last.text.split("\n");
  const at = lines.indexOf(FINDING_HEAD);
  return at < 0 ? [] : lines.slice(at + 1).filter((l) => l.startsWith("> ")).map((l) => l.slice(2));
}
