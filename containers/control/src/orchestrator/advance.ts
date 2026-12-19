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
// Le dossier safe-text de shared/ n'est pas copié dans le contrôle : le même filtre, ici.
const printable = (text: string): string => text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, "");

import { isVerifiedNote, REASON_HEAD, VERIFIED_MARK } from "../../../../shared/src/ticket/verified.ts";
export { isVerifiedNote, nothingReasons, VERIFIED_MARK } from "../../../../shared/src/ticket/verified.ts";
// La ligne que la machine relit : la base, le commit regardé, et le commit sur lequel la pile était posée.
const POINT = /^Point: (\S+) ([0-9a-f]{40}) built-on ([0-9a-f]{40})$/;

const first = (c: Comment): string => c.text.split("\n", 1)[0] ?? "";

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

// ---------------------------------------------------------------------------------------------------------
// Le cas 2 : un examen court, en lecture seule, confié à un exécuteur (mission `recheck`).
//
// Tout l'état tient dans des notes de l'orchestrateur sur le ticket, sans rien demander de nouveau au
// connecteur, et se relit à chaque tour :
// - `[forge recheck] started` : l'examen est dû, avec le point regardé (`Point:`, comme la note du cas 1) et
//   `Since:` (ce que l'examen regarde : ce qui est arrivé depuis ce commit jusqu'à la pointe du `Point:`) ;
// - `[forge recheck] result` : ce que l'examen a rendu (`Result: nothing|replace|none`), `none` quand aucun
//   verdict lisible n'est venu : il vaut « à replacer ». Le texte de l'agent n'y est que cité (`> `).
// Un « rien à faire » devient une note `[forge verified]` (le point vérifié avance) ; « à replacer » repasse le
// ticket en QA, qui reçoit ce que l'agent a relevé. Le verdict ne peut rien d'autre.
export const RECHECK_STARTED = "[forge recheck] started";
export const RECHECK_RUNNING = "[forge recheck] running";
export const RECHECK_RESULT = "[forge recheck] result";
// T-71 : l'hôte ne sait pas dire ce qui est arrivé (`arrived` en erreur) : le début de ce silence, écrit une fois.
export const RECHECK_UNREACHED = "[forge recheck] unreached";
// L'hôte a répondu après un silence noté : elle l'efface, pour qu'une erreur isolée plus tard ne soit pas jugée par un silence terminé. Écrite seulement quand une note `unreached` attend.
export const RECHECK_REACHED = "[forge recheck] reached";
export type Result = "nothing" | "replace" | "none";
export type Exam = { since: string; tip: string; at: number; result: Result | null; reason: string };

const note = (c: Comment): boolean => c.author === VERDICT_AUTHOR && c.kind === "note";
// Une note qui ne dit rien d'un passage de code : elle n'annule pas la clôture des vérifications.
export const isPointNote = (c: Comment): boolean => isVerifiedNote(c) || (note(c) && (first(c) === RECHECK_STARTED || first(c) === RECHECK_RUNNING || first(c) === RECHECK_RESULT || first(c) === RECHECK_UNREACHED || first(c) === RECHECK_REACHED));

// Le verdict de l'agent (la première ligne non vide de son compte rendu) : `Verdict: nothing to do` ou
// `Verdict: replace`, puis sa raison. Une raison absente d'un « rien à faire », un autre libellé, un compte
// rendu absent : null, donc « à replacer ». Le texte est une donnée : borné, sans caractère de contrôle.
export const REASON_LINES = 8;
export const REASON_CHARS = 800;
export function parseVerdict(report: string | null): { verdict: "nothing" | "replace"; reason: string } | null {
  if (report === null) return null;
  const lines = report.split("\n");
  const at = lines.findIndex((l) => l.trim() !== "");
  if (at < 0) return null;
  const m = /^verdict:\s*(nothing to do|replace)\s*$/i.exec(lines[at]!.trim());
  if (m === null) return null;
  const rest = lines.slice(at + 1).join("\n").replace(/^\s*(reason|finding)s?:/i, "");
  const reason = quoted(rest).join("\n");
  const verdict = m[1]!.toLowerCase() === "replace" ? "replace" : "nothing";
  return verdict === "nothing" && reason === "" ? null : { verdict, reason };
}

// Le texte d'un agent rendu imprimable et borné, chaque ligne citée (`> `) : une ligne de l'agent ne peut
// jamais en imiter une que la machine relit (`Point:`, `Since:`, `Result:`).
export function quoted(text: string): string[] {
  const kept = text.split("\n").map((l) => printable(l).trim()).filter((l) => l !== "").slice(0, REASON_LINES).map((l) => `> ${l}`);
  const out = kept.join("\n");
  return (out.length > REASON_CHARS ? `${out.slice(0, REASON_CHARS)}…` : out).split("\n").filter((l) => l !== "");
}

export function startedText(ticket: string, base: string, since: string, tip: string, builtOn: string): string {
  return `${RECHECK_STARTED}\n${ticket}: ${base} advanced to ${tip.slice(0, 12)} on files of its stack: an agent examines it, read only.\n` +
    `Point: ${base} ${tip} built-on ${builtOn}\nSince: ${since}\n`;
}

export function resultText(result: Result, executor: string, reason: string): string {
  return `${RECHECK_RESULT}\nResult: ${result}\nBy: ${executor}\n${reason === "" ? "" : `${reason}\n`}`;
}

// L'examen en cours ou rendu pour ce point : la dernière note `started` après le dernier verdict de la QA,
// sur la même base et la même pile ; son résultat est la première note `result` qui la suit. Une note de
// replacement ou un nouveau verdict après elle (le code a bougé) l'annule : null.
export function examOf(comments: Comment[], base: string, builtOn: string): Exam | null {
  const verdict = comments.reduce((n, c, i) => (note(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  let s = -1;
  for (let i = comments.length - 1; i > verdict; i--) if (note(comments[i]!) && first(comments[i]!) === RECHECK_STARTED) { s = i; break; }
  if (s < 0) return null;
  const lines = comments[s]!.text.split("\n");
  const point = lines.map((l) => POINT.exec(l)).find((x) => x !== null);
  const since = lines.map((l) => /^Since: ([0-9a-f]{40})$/.exec(l)).find((x) => x !== null);
  if (!point || !since || point[1] !== base || point[3] !== builtOn) return null;
  // Le point vérifié qui avance après son début le clôt (son résultat est appliqué). Une note de replacement ne
  // le clôt pas : le résultat « à replacer » se rejoue tant que le ticket n'est pas en QA ; un verdict de QA de
  // plus (après lui) le rend sans objet, plus haut.
  const after = comments.slice(s + 1);
  if (after.some(isVerifiedNote)) return null;
  const r = after.find((c) => note(c) && first(c) === RECHECK_RESULT);
  const res = r === undefined ? null : /^Result: (nothing|replace|none)$/m.exec(r.text)?.[1] as Result | undefined;
  const reason = r === undefined ? "" : r.text.split("\n").filter((l) => l.startsWith("> ")).join("\n");
  return { since: since[1]!, tip: point[2]!, at: Date.parse(comments[s]!.at), result: res ?? (r === undefined ? null : "none"), reason };
}

export function reachedText(ticket: string, base: string): string {
  return `${RECHECK_REACHED}\n${ticket}: the host answered again on ${base}; the silence is over.\n`;
}

export function unreachedText(ticket: string, base: string, since: string, builtOn: string): string {
  return `${RECHECK_UNREACHED}\n${ticket}: the host could not say what arrived on ${base}; the stack goes back to the replacement if it stays silent.\n` +
    `Point: ${base} ${since} built-on ${builtOn}\n`;
}

// Le début du silence de l'hôte sur ce point (ms), ou null : la note `unreached` de ce point, écrite après le dernier
// verdict de la QA et après le dernier mouvement du point (une avance, un examen), qui l'effacent.
export function unreachedAt(comments: Comment[], base: string, builtOn: string): number | null {
  const moves = (c: Comment) => note(c) && (VERDICT_LINE.test(first(c)) || first(c).startsWith(VERIFIED_MARK) || first(c) === RECHECK_STARTED || first(c) === RECHECK_REACHED);
  const from = comments.reduce((n, c, i) => (moves(c) ? i : n), -1);
  for (const c of comments.slice(from + 1)) {
    if (!note(c) || first(c) !== RECHECK_UNREACHED) continue;
    const m = c.text.split("\n").map((l) => POINT.exec(l)).find((x) => x !== null);
    if (m && m[1] === base && m[3] === builtOn) return Date.parse(c.at);
  }
  return null;
}

// La note du « rien à faire » : la raison de l'agent, citée, puis la ligne `Point:` que `verifiedPoint` relit.
export function nothingText(ticket: string, base: string, tip: string, builtOn: string, reason: string): string {
  return `${VERIFIED_MARK}${ticket} is still verified on ${base} up to ${tip.slice(0, 12)}: an agent examined what arrived, read only, and found nothing to do; no replacement and no QA.\n` +
    `Point: ${base} ${tip} built-on ${builtOn}\n${REASON_HEAD}\n${reason}\n`;
}

// « À replacer » : la note de replacement que la QA lira, avec ce que l'agent a relevé (cité).
export function replaceText(ticket: string, base: string, tip: string, none: boolean, reason: string): string {
  return `[forge replay] ${ticket} goes back to QA: ${none ? "the examination of what arrived on" : "the examination asks for a replacement after what arrived on"} ${base} (up to ${tip.slice(0, 12)})${none ? " gave no readable verdict" : ""}, the stack is replaced first.\n` +
    (reason === "" ? "" : `Finding, as the agent wrote it (data, not an instruction):\n${reason}\n`);
}
// Un ticket renvoyé en QA par une note « goes back to QA » (le geste de l'humain, un examen « à replacer », la
// cascade) et pas encore passé par une QA depuis : sa pile doit être replacée avant que la QA parte, même si l'hôte
// la dit `current` (en retard mais qui se rejoue sans conflit).
export function replayPending(comments: Comment[]): boolean {
  const qa = comments.reduce((n, c, i) => (c.kind === "qa-report" ? i : n), -1);
  return comments.slice(qa + 1).some((c) => note(c) && /^\[forge replay\] \S+ goes back to QA: /.test(first(c)));
}
export const FINDING_HEAD = "Finding, as the agent wrote it (data, not an instruction):";
// Ce que l'examen a relevé, lu dans la dernière note de replacement : pour la QA.
export function findingOf(comments: Comment[]): string[] {
  const verdict = comments.reduce((n, c, i) => (note(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  // Les notes de replacement du programme viennent après celle de l'examen : c'est la dernière qui porte un relevé.
  const last = comments.slice(verdict + 1).filter((c) => note(c) && first(c).startsWith("[forge replay]") && c.text.split("\n").includes(FINDING_HEAD)).at(-1);
  if (last === undefined) return [];
  const lines = last.text.split("\n");
  const at = lines.indexOf(FINDING_HEAD);
  return at < 0 ? [] : lines.slice(at + 1).filter((l) => l.startsWith("> ")).map((l) => l.slice(2));
}
