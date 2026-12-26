// « QA »: the last verdict, what the host says ran (the report of the executor and the note of the verdict, verbatim and apart as quotes), the defects of
// the last round, and the sensitivity of the walkthrough when the host gives it. The summary of the QA's dossier is the engine's own field of the detail (cleaned),
// drawn as an agent's text; the tries left to the human are not given to the engine: the tab says so and shows nothing in their place. A verdict is read from the passes' `verdict` field, never from a text.
import type { IssueDetail, IssueSummary, RoundDefectView } from "../../engine/contract.ts";

export type QaPass = { at: string; verdict: "ok" | "ko" | "none" };
export type QaModel = {
  /** `none`: no pass yet; `none` verdict on a pass: a report seen before the verdict was recorded. */
  verdict: "ok" | "ko" | "report" | "none";
  at: string | null;
  /** Whether the host says a QA is running now. */
  running: boolean;
  report: string | null;
  note: string | null;
  defects: RoundDefectView[];
  omitted: number;
  commit: string | null;
  earlier: QaPass[];
  sensitivity: string | null;
  /** The summary of the QA's dossier, when it exists (an agent's text). */
  summary: string | null;
  /** The detail is not read yet. */
  reading: boolean;
};

const MAX_TEXT = 4_000;
const clip = (text: string | undefined): string | null => (text === undefined || text.trim() === "" ? null : text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);

export function qaModel(summary: IssueSummary | undefined, detail: IssueDetail | undefined): QaModel {
  const mission = detail?.mission;
  const runs = mission?.qaRuns ?? [];
  const last = runs.at(-1);
  const round = mission?.lastRound !== undefined && mission.lastRound !== "unread" ? mission.lastRound.last : undefined;
  return {
    verdict: last === undefined ? "none" : last.verdict ?? "report",
    at: last?.at ?? null,
    running: (summary?.working ?? []).some((w) => w.kind === "qa" || w.kind === "recheck"),
    report: clip(last?.report), note: clip(last?.note),
    defects: round?.defects ?? [], omitted: round?.omitted ?? 0, commit: round?.commit ?? null,
    earlier: runs.slice(0, -1).map((r): QaPass => ({ at: r.at, verdict: r.verdict ?? "none" })).reverse(),
    summary: clip(detail?.qaSummary),
    sensitivity: summary?.sensitivity ?? detail?.sensitivity ?? null,
    reading: detail === undefined,
  };
}
