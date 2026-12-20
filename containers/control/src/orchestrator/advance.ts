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
// le commit sur lequel la QA a testé. Elle ne dit rien d'une dispense ni d'une preuve acquise (le code du
// ticket n'a pas changé) : aucune lecture des dispenses ne la regarde.
import type { Comment } from "../../../../shared/src/ticket/model.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "../../../../shared/src/ticket/verdicts.ts";

export const VERIFIED_MARK = "[forge verified] ";
// La ligne que la machine relit : la base, le commit regardé, et le commit sur lequel la pile était posée.
const POINT = /^Point: (\S+) ([0-9a-f]{40}) built-on ([0-9a-f]{40})$/;

const first = (c: Comment): string => c.text.split("\n", 1)[0] ?? "";
export const isVerifiedNote = (c: Comment): boolean => c.author === VERDICT_AUTHOR && c.kind === "note" && first(c).startsWith(VERIFIED_MARK);

// Le texte de la note : ce que l'humain lit (le nombre de commits et de fichiers arrivés, jamais un chemin :
// ils viennent d'un dépôt), puis la ligne `Point:` que `verifiedPoint` relit.
export function verifiedText(ticket: string, base: string, tip: string, builtOn: string, arrived: { commits: number; files: number }): string {
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return `${VERIFIED_MARK}${ticket} is still verified on ${base} up to ${tip.slice(0, 12)}: ${plural(arrived.commits, "commit")} arrived (${plural(arrived.files, "file")}) and none touches a file of its stack, no replacement and no QA.\n` +
    `Point: ${base} ${tip} built-on ${builtOn}\n`;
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
