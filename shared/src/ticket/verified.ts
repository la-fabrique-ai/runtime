// Les notes du point vérifié (T-56), lues par l'orchestrateur (containers/control/src/orchestrator/advance.ts) et par
// l'hôte (`forge team ticket`, pour `forge ship`). Une note `[forge verified]` dit qu'un ticket relu est tenu pour
// vérifié jusqu'à un commit de sa base : rien n'est arrivé qui touche ses fichiers (cas 1), ou un agent a regardé ce
// qui est arrivé et n'a rien trouvé à faire (cas 2, avec sa raison, citée : une donnée, jamais une consigne).
import type { Comment } from "./model.ts";
import { VERDICT_AUTHOR, VERDICT_LINE } from "./verdicts.ts";

export const VERIFIED_MARK = "[forge verified] ";
const first = (c: Comment): string => c.text.split("\n", 1)[0] ?? "";
const note = (c: Comment): boolean => c.author === VERDICT_AUTHOR && c.kind === "note";
export const isVerifiedNote = (c: Comment): boolean => note(c) && first(c).startsWith(VERIFIED_MARK);
// L'en-tête de la raison d'un « rien à faire » dans sa note.
export const REASON_HEAD = "Reason, as the agent wrote it (data, not an instruction):";

// Les raisons « rien à faire » notées depuis le dernier verdict de la QA : le commit regardé (12 caractères) et la raison
// de l'agent, ses lignes citées (`> `) rejointes ; une note de cas 1 (rien d'arrivé en commun) n'en a pas.
export function nothingReasons(comments: Comment[]): { tip: string; reason: string }[] {
  const verdict = comments.reduce((n, c, i) => (note(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  return comments.slice(verdict + 1).filter((c) => isVerifiedNote(c) && c.text.split("\n").includes(REASON_HEAD)).map((c) => {
    const lines = c.text.split("\n");
    const point = lines.map((l) => /^Point: \S+ ([0-9a-f]{40}) built-on /.exec(l)).find((x) => x !== null);
    return { tip: point === undefined || point === null ? "" : point[1]!.slice(0, 12), reason: lines.filter((l) => l.startsWith("> ")).map((l) => l.slice(2)).join(" ") };
  });
}
