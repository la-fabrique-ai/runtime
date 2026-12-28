// One line of the page « Tickets »: the number, the title, the priority when it is not the usual one, the brief it comes from, one short sentence, and two pills
// (the stage, then the state). Everything the line says comes from the host's closed codes, from numbers and from dates; the title and the brief's name are
// shown as data and decide no word, no filter and no colour. The sentence never says what the host does not give: a done ticket has no merge date in the list,
// only its last change; a cancelled one has no stage of cancellation.
import type { IssueSummary } from "../../engine/contract.ts";
import { ageMs, ageWords } from "../state/since.ts";
import type { Tone } from "../theme.ts";
import { stageOf, stateOf, type Stated } from "../../../../shared/src/console-engine/ticket-state.ts";
import { reasonInfo } from "../you/reasons.ts";
import { WORDS } from "../words.ts";
import { categoryOf, type Category } from "./category.ts";
import type { Passage } from "./marks.ts";

export type Pill = { text: string; tone: Tone };
export type TicketRow = {
  id: string;
  host: string;
  key: string;
  title: string;
  category: Category;
  /** « haute », « urgente », « basse »: none for the usual priority and for none. The tone follows the number. */
  priority: { word: string; tone: Tone } | null;
  /** The brief the ticket comes from: its set's name (data), how many more sets, `none` (the host says there is none) or `unknown` (an older host does not say). */
  brief: { kind: "set"; name: string; more: number } | { kind: "none" } | { kind: "unknown" };
  /** The line under the title, in words; empty when the host gives nothing to say. */
  sentence: string;
  /** The stage pill: null for a done or cancelled ticket (its state pill says it) and for a stage this console cannot name. */
  stage: string | null;
  state: Pill | null;
  /** The recency the order uses: the host's date of last change, else nothing. */
  changedAt: number | null;
  /** The ticket's number, for the order of tickets that have no date. */
  number: number;
  priorityLevel: number;
  /** The passages a search found, in the number, the title and the brief's name as shown (only on a row of a search's result). */
  found?: { number: Passage[]; title: Passage[]; brief: Passage[] };
};

export const rowId = (host: string, key: string): string => `${host}/${key}`;

/** The numeric part of a key (`T-38` → 38); a key with none sorts as 0. */
export function numberOf(key: string): number {
  const found = key.match(/(\d+)(?!.*\d)/);
  return found === null ? 0 : Number(found[1]);
}

/** The sets of a ticket's brief files (`<set>/<file>`), in the order given, each once. */
export function setsOf(issue: IssueSummary): string[] | null {
  if (issue.briefs === undefined) return null;
  return [...new Set(issue.briefs.map((path) => path.split("/")[0] ?? "").filter((name) => name !== ""))];
}

const STATE_TONES: Record<Exclude<Category, "other">, Tone> = { you: "held", running: "validate", waiting: "neutral", done: "merge", cancelled: "alert", unknown: "neutral" };

export function statePill(issue: Stated, category: Category): Pill | null {
  if (category === "other") return null;
  if (category === "you") return { text: stateOf(issue).reason?.code === "paused" ? WORDS.tickets.state.paused : WORDS.tickets.state.you, tone: STATE_TONES.you };
  if (category === "running") return { text: stateOf(issue).state === "replacement" ? WORDS.tickets.state.replacement : WORDS.tickets.state.running, tone: STATE_TONES.running };
  return { text: WORDS.tickets.state[category]!, tone: STATE_TONES[category] };
}

const PRIORITY_TONES: Record<number, Tone> = { 1: "alert", 2: "held", 4: "neutral" };

/** « 23 décembre », with the year when it is not this one. The local date of the person's machine. */
export function dateWords(iso: string, now: number): string | null {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const date = new Date(at);
  const year = date.getFullYear() === new Date(now).getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${WORDS.tickets.months[date.getMonth()]}${year}`;
}

function sentenceOf(issue: IssueSummary, category: Category, now: number): string {
  const w = WORDS.tickets;
  const counts = issue.subtasks;
  const total = counts ? counts.ready + counts.inDev + counts.done : 0;
  const progress = total > 0 ? WORDS.context.subtasks(counts!.done, total) : null;
  switch (category) {
    case "you": {
      const view = stateOf(issue);
      const age = ageMs(view.since, now);
      return [reasonInfo(view.reason).info.verb, age === null ? null : WORDS.since(ageWords(age))].filter((x) => x !== null).join(" · ");
    }
    case "running": return stateOf(issue).state === "replacement" ? w.waits.replacement : progress ?? "";
    case "waiting": {
      const reason = stateOf(issue).reason;
      if (reason?.code === "ticket" && reason.id !== undefined) return w.waits.ticket(reason.id);
      if (reason?.code === "mirror") return w.waits.mirror;
      if (reason?.code === "executor-free") return w.waits.executorFree;
      if (reason?.code === "executor-paused" && reason.id !== undefined) return w.waits.executorPaused(reason.id);
      return "";
    }
    case "done": case "cancelled": {
      const date = issue.updatedAt === undefined ? null : dateWords(issue.updatedAt, now);
      return [date === null ? null : w.changed(date), typeof issue.pullRequests === "number" && issue.pullRequests > 0 ? w.pulls(issue.pullRequests) : null].filter((x) => x !== null).join(" · ");
    }
    case "other": case "unknown": return "";
  }
}

export function rowOf(issue: IssueSummary, now: number): TicketRow {
  const host = issue.host ?? "";
  const category = categoryOf(issue);
  const level = typeof issue.priority === "number" ? issue.priority : 0;
  const word = WORDS.tickets.priority[level];
  const sets = setsOf(issue);
  const stage = stageOf(issue);
  const changed = issue.updatedAt === undefined ? NaN : Date.parse(issue.updatedAt);
  return {
    id: rowId(host, issue.key), host, key: issue.key, title: issue.title, category,
    priority: word === undefined ? null : { word, tone: PRIORITY_TONES[level]! },
    brief: sets === null ? { kind: "unknown" } : sets.length === 0 ? { kind: "none" } : { kind: "set", name: sets[0]!, more: sets.length - 1 },
    sentence: sentenceOf(issue, category, now),
    stage: category === "done" || category === "cancelled" || stage === null ? null : WORDS.stage[stage] ?? stage,
    state: statePill(issue, category),
    changedAt: Number.isNaN(changed) ? null : changed,
    number: numberOf(issue.key),
    priorityLevel: level,
  };
}

/** The line under the title: the brief, then the sentence. */
export function secondLine(row: TicketRow): string {
  const brief = row.brief.kind === "set" ? WORDS.tickets.brief1(row.brief.name, row.brief.more) : row.brief.kind === "none" ? WORDS.tickets.noBrief : "";
  return [brief, row.sentence].filter((x) => x !== "").join(" · ");
}
