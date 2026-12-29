// The header of a ticket's page: the pills above the title (stage, the state that asks something, the priority), the title, the line (number, the
// brief it comes from, the sensitivity when the host says it, who waits for this ticket) and the buttons: « Pilote », « Plus », and a third only
// for the gesture of the stage. What is said comes from numbers and the host's closed words; a title is shown as data and decides nothing.
import { stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import type { Tone } from "../theme.ts";
import { WORDS } from "../words.ts";
import { mainGesture, type MainGesture } from "./main-gesture.ts";
import { stageOf } from "./stages.ts";
import { spansOf, type Span } from "./document.ts";

export type Pill = { text: string; tone: Tone };
export type StepButton = "watch" | "fixes";
export type HeaderView = {
  stage: Pill | null;
  state: Pill | null;
  /** 0..4 from the host; null when it did not say. */
  priority: number | null;
  priorityWord: string | null;
  title: string;
  /** The title cut by its marks (code in a box, never a backtick). */
  titleSpans: Span[];
  key: string;
  brief: string | null;
  /** « Décider du brief changé »: only when the host offers the gesture. */
  changeBrief: boolean;
  sensitivity: string | null;
  waiters: string[];
  buttons: StepButton[];
  /** The one gesture the step in progress waits for from the human, from what the host offers; null when nothing waits. */
  main: MainGesture | null;
};

/** The brief a ticket comes from, in a few words: the entry's folder, or the file's name without its extension; `+ n` when it comes from several. */
export function briefName(briefs: readonly string[] | undefined): string | null {
  const first = briefs?.[0];
  if (first === undefined) return null;
  const parts = first.split("/");
  const name = (parts.length >= 3 ? parts[1]! : parts.at(-1)!).replace(/\.[A-Za-z0-9]{1,6}$/, "");
  return briefs!.length > 1 ? `${name} + ${briefs!.length - 1}` : name;
}

const TONE_OF_STATE: Record<string, Tone> = { you: "validate", paused: "held", replacement: "validate", waiting: "neutral", unknown: "neutral" };

/** The open tickets of the list that wait for this one (`dependsOn`, not yet satisfied), at most three keys. */
export function waitersOf(list: readonly IssueSummary[], key: string): string[] {
  return list.filter((t) => t.key !== key && !["done", "cancelled"].includes(stageOf(t) ?? "") && (t.dependsOn ?? []).some((d) => d.key === key && !d.satisfied)).map((t) => t.key).slice(0, 3);
}

/** A QA that ended well: the last pass of the ticket says `ok`. Read from the passes, never from a text. */
export const qaPassed = (detail: IssueDetail | undefined): boolean => detail?.mission?.qaRuns?.at(-1)?.verdict === "ok";

export function headerOf(summary: IssueSummary, detail: IssueDetail | undefined, list: readonly IssueSummary[]): HeaderView {
  const stage = stageOf(summary);
  const unsatisfied = (summary.dependsOn ?? []).filter((d) => !d.satisfied).length;
  const state = stateOf(summary).state;
  const word = state === undefined ? undefined : WORDS.ticket.state[state];
  const stateText = typeof word === "function" ? word(unsatisfied) : word;
  const gestures = detail?.mission?.gestures;
  const delivery = stage === "review" || stage === "pull-request";
  const buttons: StepButton[] = [];
  if (delivery && qaPassed(detail) && detail?.mission?.deliveryCommands?.preview !== undefined) buttons.push("watch");
  if (delivery) buttons.push("fixes");
  return {
    stage: stage === null ? null : { text: WORDS.stage[stage] ?? stage, tone: "neutral" },
    state: stateText === undefined || state === undefined ? null : { text: stateText, tone: TONE_OF_STATE[state] ?? "neutral" },
    priority: typeof summary.priority === "number" ? summary.priority : null,
    priorityWord: typeof summary.priority === "number" ? WORDS.ticket.priority[summary.priority] ?? null : null,
    title: summary.title, titleSpans: spansOf(summary.title), key: summary.key,
    brief: briefName(summary.briefs ?? detail?.briefs), changeBrief: gestures?.decideBrief === true,
    sensitivity: summary.sensitivity ?? detail?.sensitivity ?? null,
    waiters: waitersOf(list, summary.key), buttons, main: mainGesture(summary, detail),
  };
}
