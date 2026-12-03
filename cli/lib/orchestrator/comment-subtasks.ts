// La sous-tâche de chaque commentaire d'un ticket (#240, lot 2), relue de ce
// que forge y a écrit : le protocole des adaptateurs ne la porte pas (un
// commentaire est {id, ticket, author, kind, at, text}). Une sous-tâche que le
// ticket n'a pas, ou un commentaire du ticket entier : null.
import type { Comment } from "../tickets/model.ts";
import { MERGED_LINE } from "./merged.ts";
import { qaPasses, VERDICT_AUTHOR, VERDICT_LINE } from "./verdicts.ts";

// La première ligne du compte rendu d'un exécuteur, à son `done`.
const REPORT_LINE = /^\[forge report\] (\S+)$/;
export const reportText = (subtask: string, report: string): string => `[forge report] ${subtask}\n\n${report}`;

const REBASE_LINE = /^\[forge rebase\] agent\/(\S+) conflicts with /;
// La deuxième ligne d'un commentaire de pair (verbe peer-comments).
const PEER_LINE = /^From [^,]*, on sub-task (\S+?)(?: \(.*\))?:$/;

export function commentSubtasks(comments: Comment[], ids: Set<string>): (string | null)[] {
  const known = (x: string | null | undefined): string | null => (x !== null && x !== undefined && ids.has(x) ? x : null);
  // Un compte rendu de QA : la sous-tâche testée par le verdict qui le nomme.
  const ofReport = new Map(qaPasses(comments).flatMap((p) => (p.reportId === null ? [] : [[p.reportId, p.subtask] as const])));
  return comments.map((c) => {
    const lines = c.text.split("\n");
    const first = lines[0] ?? "";
    if (c.kind === "qa-report") return known(ofReport.get(c.id));
    if (c.kind !== "note") return null;
    if (c.author === VERDICT_AUTHOR) {
      if (VERDICT_LINE.test(first)) {
        const end = lines.indexOf("");
        return known(lines.slice(1, end < 0 ? lines.length : end).map((l) => /^Tested: (.+)\.$/.exec(l)?.[1]).find((x) => x !== undefined));
      }
      const merged = MERGED_LINE.exec(first)?.[1]?.split(" ");
      if (merged !== undefined) return merged.length === 1 ? known(merged[0]) : null;
      return known(REBASE_LINE.exec(first)?.[1]);
    }
    if (c.author === "peer") return /^\[github /.test(first) ? known(PEER_LINE.exec(lines[1] ?? "")?.[1]) : null;
    if (c.author === "pilot") return null;
    return known(REPORT_LINE.exec(first)?.[1]);
  });
}
