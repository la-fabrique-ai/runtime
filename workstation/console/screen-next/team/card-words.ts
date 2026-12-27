// What a card says, as two lines of text (no Herdr): a title (what the executor is busy with) and a detail (the mission's kind, the host's reason, the version, how
// long, a pause). A part the host gave nothing for is left out, never guessed. A title of a ticket and a branch are data: text only, cut by the card.
import { ageMs, ageWords } from "../state/since.ts";
import { WORDS } from "../words.ts";
import { cutTitle } from "./branch-ticket.ts";
import type { ExecutorCard } from "./executor-card.ts";

export type CardLines = { title: string; detail: string | null };

const W = WORDS.team;
const BRANCH_MAX = 60;
const join = (parts: (string | null)[]): string | null => parts.filter((p): p is string => p !== null && p !== "").join(" · ") || null;

export function cardLines(card: ExecutorCard, now: number): CardLines {
  const d = card.doing;
  const aged = ageMs(card.since, now);
  const age = aged === null ? null : W.since(ageWords(aged));
  const extra = join([card.pause === undefined ? null : card.pause.state === "pausing" ? W.pausing : W.paused(card.pause.by), card.stopping === undefined ? null : W.stopping]);
  switch (d.kind) {
    case "subtask": return { title: W.subtask(d.subtask, d.ticketTitle), detail: join([W.missions[d.mission] ?? W.mission, age, extra]) };
    case "ci": return { title: W.ci(d.ticket, d.ticketTitle), detail: join([W.onBranch(cutTitle(d.branch, BRANCH_MAX)), age, extra]) };
    case "preparing": return { title: W.preparing, detail: join([age, extra]) };
    case "prepare-failed": return { title: W.prepareFailed, detail: join([W.prepareFailedDoes, age, extra]) };
    case "rebuilding": return { title: W.rebuilding, detail: join([d.step === null ? null : W.steps[d.step] ?? null, age, extra]) };
    case "queued": return { title: W.queued, detail: join([d.behind === null ? null : W.behind(cutTitle(d.behind, BRANCH_MAX)), age, extra]) };
    case "aside": return { title: W.asideReasons[d.reason] ?? W.asideStates[d.state]!, detail: join([W.asideStates[d.state] ?? null, age, d.state === "redo" ? W.asideMission : null, extra]) };
    case "free": {
      const prepared = d.prepared;
      const at = prepared === null ? null : ageMs(prepared.at, now);
      return { title: W.free, detail: join([prepared === null ? null : W.prepared(prepared.version), at === null ? null : W.preparedAt(ageWords(at)), extra]) };
    }
    case "absent": return { title: W.absent, detail: extra };
  }
}
