// The ticket's thread of steps: the stage the host gives, in the order of shared/src/ticket/stage-state.ts (a module cannot import it; the
// order is written here and tests/console-next-ticket-frame.test.ts compares the two). Past steps are ticked, with the version of the spec and
// of the plan when the engine gives it (never a default « v1 »); the current one says where it stands; a replacement is inserted after the
// development when there is one. A stage this table does not know (a newer host) marks no step current.
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";

export const STAGE_ORDER: readonly string[] = ["request", "need", "spec", "plan", "ready", "development", "qa", "review", "pull-request", "done"];
export type StepStatus = "done" | "current" | "todo";
export type StepView = { id: string; label: string; status: StepStatus; note: string | null };

/** The stage when the host does not say it (an older host): from its status word. */
const FROM_PHASE: Record<string, string> = { todo: "request", spec: "spec", dev: "development", qa: "qa", "human-review": "review", "pr-review": "pull-request", done: "done", cancelled: "cancelled" };

export function stageOf(summary: IssueSummary): string | null {
  return summary.ticketStage ?? (summary.phase !== undefined ? FROM_PHASE[summary.phase] ?? null : null);
}

const unsatisfied = (summary: IssueSummary): number => (summary.dependsOn ?? []).filter((d) => !d.satisfied).length;
const isReplacing = (summary: IssueSummary, detail: IssueDetail | undefined): boolean =>
  summary.ticketState === "replacement" || (detail?.mission?.replacement !== undefined && detail.mission.replacement.state !== "none");

export function stepsOf(summary: IssueSummary, detail: IssueDetail | undefined): StepView[] {
  const stage = stageOf(summary);
  const at = stage === null ? -1 : STAGE_ORDER.indexOf(stage);
  const versions = detail?.mission?.versions;
  const counts = summary.subtasks;
  const total = counts ? counts.ready + counts.inDev + counts.done : 0;
  const replacing = at >= 0 && isReplacing(summary, detail);
  const steps: StepView[] = STAGE_ORDER.map((id, index) => {
    const status: StepStatus = at < 0 ? "todo" : index < at ? "done" : index === at && !replacing ? "current" : index === at ? "done" : "todo";
    const last = id === "spec" ? versions?.spec : id === "plan" ? versions?.plan : undefined;
    // A version approved by the option of the ticket says so where it stands (the host's `approval`, never a text).
    let note: string | null = last !== undefined && status !== "todo" ? `${WORDS.ticket.stepVersion(last.version)}${last.approval?.kind === "automatic" ? ` · ${WORDS.follow.approval.short}` : ""}` : null;
    if (id === "development" && (status === "current" || (status === "done" && replacing)) && total > 0 && summary.ticketState !== "waiting") note = WORDS.ticket.stepOf(counts!.done, total);
    if (status === "current" && summary.ticketState === "waiting" && unsatisfied(summary) > 0) note = WORDS.ticket.stepWaits(unsatisfied(summary));
    return { id, label: WORDS.ticket.steps[id] ?? id, status, note };
  });
  if (replacing) {
    const state = detail?.mission?.replacement?.state;
    const note = state === undefined || state === "none" ? null : WORDS.ticket.replacement[state] ?? null;
    steps.splice(STAGE_ORDER.indexOf("development") + 1, 0, { id: "replacement", label: WORDS.ticket.steps.replacement!, status: "current", note });
  }
  return steps;
}
