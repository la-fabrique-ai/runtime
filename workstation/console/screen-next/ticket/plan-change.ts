// The plan changed after the start: the fate of each sub-task if the human approves. The fate is the closed code the forge's calculation gives
// (`shared/src/ticket/plan-summary.ts`, relayed by the engine as `PlanChange.items[].code`); the words are the screen's, chosen by that code. A title
// (the Pilot's) is shown as data and decides nothing: neither the fate, nor the words, nor the colour.
import type { IssueDetail, PlanChange } from "../../engine/contract.ts";
import type { Tone } from "../theme.ts";
import { WORDS } from "../words.ts";
import { subtaskRows, type SubtaskRow } from "./subtasks.ts";

export type FateRow = {
  /** null: a new sub-task, which has no number yet. */
  id: string | null;
  title: string;
  fate: string;
  tone: Tone;
  /** What the host does with it, from the fate and from whether its mission is running. */
  does: string;
  /** The line of the sub-task as « Suivi » draws it (its repository, executor, report); null for a new one. */
  line: SubtaskRow | null;
};

const TONE: Record<string, Tone> = { keep: "merge", redo: "alert", remove: "held", new: "validate" };

/** The rows of a changed plan; null when the host gives no changed plan (the block is then as before). Items with no fate code are left out: no fate is invented. */
export function fateRows(detail: IssueDetail | undefined, now: number): FateRow[] | null {
  const change: PlanChange | undefined = detail?.mission?.planChange;
  if (change === undefined) return null;
  const lines = new Map(subtaskRows(detail, now).map((r) => [r.id, r]));
  const stopped = new Set(change.stopped ?? []);
  const w = WORDS.follow.planChange;
  return change.items.flatMap((item) => {
    const code = item.code;
    if (code === undefined) return [];
    const running = item.subtask !== undefined && (stopped.has(item.subtask) || lines.get(item.subtask)?.state === WORDS.follow.subtasks.state["in-dev"]);
    return [{
      id: item.subtask ?? null, title: item.title, fate: w.fate[code] ?? code, tone: TONE[code] ?? "neutral",
      does: (w.does[code] ?? w.does.keep!)(running), line: item.subtask === undefined ? null : lines.get(item.subtask) ?? null,
    }];
  });
}
