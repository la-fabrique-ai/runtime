// « QA », the QA's folder as data (no Herdr): the verdict at the head (read from the pass's own `verdict` field, never from a text), then blocks that exist only when the
// QA wrote them: the summary, what to try yourself (with the human's boxes), what to look at closely, the QA's rounds, the delivery notes, the gap with the frame, the
// proposed pull-request texts, the captures. The engine cleans every text (they are an agent's: shown as data); what the host does not give is not shown, and the tab says so.
// What decides the colour, the sensitivity and the offered gestures is the host's: no text of the folder does.
import type { CapturesView, IssueDetail, IssueSummary, LastRoundView, QaFolderView } from "../../engine/contract.ts";
import { attentionPoints } from "./qa-attention.ts";
import { capturesAtHead, viewerOf, type Viewer } from "./qa-viewer.ts";
import { dossierKey, NO_QA_READS, type QaReads } from "./qa-checks.ts";

export type QaTest = { n: number; run: string; expect: string; checked: boolean };
export type QaDefect = { subtask: string | null; text: string; security: boolean; fixed: boolean };
export type QaRound = { n: number | null; verdict: "ok" | "ko"; defects: QaDefect[]; omitted: number; fixes: string[] };
export type QaProposal = { id: string; subtask: string; title: string; body: string; open: boolean };
export type QaHead = {
  /** `none`: no pass yet; `report`: a report seen before the verdict was recorded. */
  verdict: "ok" | "ko" | "report" | "none";
  /** Whether the host says a QA is running now. */
  running: boolean;
  /** The pass the verdict is of, counted by the host (1 = the first). Null when the host gives no pass. */
  round: number | null;
  subtasks: number | null;
  files: number | null;
  repositories: number | null;
  commit: string | null;
  /** The host's own word for the sensitivity (cleaned), or null. */
  sensitivity: string | null;
  /** The walkthrough exists and the « Revue » tab can open it (sub-task 3 branches it: off until then). */
  tour: { steps: number; complete: boolean } | null;
  /** The « Revue » tab exists (the host has a review report): the button to the walkthrough goes there; without it the button is off. */
  review: boolean;
  /** The host's mark (T-232): the ticket changes a screen and the QA did not look at it. False without it, and for a host that does not say. */
  screenUnseen: boolean;
};
export type QaModel = {
  reading: boolean;
  head: QaHead;
  summary: string | null;
  /** Null: the QA wrote no test for the human. */
  tests: QaTest[] | null;
  checkedCount: number;
  /** What the boxes are kept under: the ticket and the dossier (null without tests). */
  boxes: { ticket: string; dossier: string } | null;
  attention: string[];
  /** The rounds of the QA, the last first; a held ticket's last round (« dernier tour ») with its earlier ones. */
  rounds: QaRound[];
  lastRound: { commit: string | null; defects: QaDefect[]; omitted: number; earlier: { commit: string | null; defects: QaDefect[]; omitted: number }[] } | "unread" | null;
  notes: { kind: string; text: string }[];
  frameGap: string | null;
  proposals: QaProposal[];
  /** The captures as the engine read them; null: the engine says nothing (no QA yet, or the ticket is finished). */
  captures: CapturesView | null;
  /** The ticket the tab is of (the key the capture in large is kept under). */
  ticket: string;
  /** The block « Captures » goes to the head of the page, under the verdict: the ticket changes a screen. */
  capturesAtHead: boolean;
  /** The capture open in large, or null. */
  viewer: Viewer | null;
};

const MAX_TEXT = 4_000;
const clip = (text: string | undefined): string | null => (text === undefined || text.trim() === "" ? null : text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);

/** A held ticket's rounds carry what the program knows of the fix of each defect; a pass of the host is matched to its round by the event, and a defect by its text. */
function roundsOf(folder: QaFolderView | undefined, last: LastRoundView | undefined): QaRound[] {
  const passes = folder?.passes ?? [];
  const total = folder?.passCount ?? passes.length;
  const known = last === undefined ? [] : [last.last, ...last.earlier];
  return passes.map((p, i): QaRound => {
    const round = known.find((r) => r.event === p.event);
    return {
      n: total - passes.length + i + 1, verdict: p.verdict, omitted: p.omitted, fixes: p.fixes,
      defects: p.defects.map((d) => {
        const match = round?.defects.find((x) => x.text === d.text && x.subtask === d.subtask);
        return { subtask: d.subtask, text: d.text, security: match?.security === true, fixed: (match?.fixDelivered ?? []).length > 0 };
      }),
    };
  }).reverse();
}

export function qaModel(summary: IssueSummary | undefined, detail: IssueDetail | undefined, reads: QaReads = NO_QA_READS, ticket: string = ""): QaModel {
  const mission = detail?.mission;
  const folder = mission?.qaFolder;
  const runs = mission?.qaRuns ?? [];
  const lastRun = runs.at(-1);
  const lastRound = mission?.lastRound;
  const round = lastRound !== undefined && lastRound !== "unread" ? lastRound.last : undefined;
  const tests = folder?.tests ?? null;
  const dossier = dossierKey(folder?.testsCommit ?? folder?.commit ?? null, tests);
  const ticked = dossier === null ? new Set<number>() : reads.checked(ticket, dossier);
  const viewTests = tests === null ? null : tests.map((t, i): QaTest => ({ n: i + 1, run: t.run, expect: t.expect, checked: ticked.has(i) }));
  const rounds = roundsOf(folder, lastRound === "unread" ? undefined : lastRound);
  const defectOf = (d: { subtask: string | null; text: string; security?: true; fixDelivered?: string[] }): QaDefect => ({ subtask: d.subtask, text: d.text, security: d.security === true, fixed: (d.fixDelivered ?? []).length > 0 });
  return {
    reading: detail === undefined,
    head: {
      verdict: lastRun !== undefined ? lastRun.verdict ?? "report" : (folder?.passes.at(-1)?.verdict ?? "none"),
      running: (summary?.working ?? []).some((w) => w.kind === "qa" || w.kind === "recheck"),
      round: folder === undefined || folder.passCount === 0 ? null : folder.passCount,
      subtasks: folder === undefined ? null : folder.subtasks,
      files: folder?.tour == null ? null : folder.tour.files,
      repositories: folder === undefined ? null : folder.repositories,
      commit: folder?.commit ?? round?.commit ?? null,
      sensitivity: summary?.sensitivity ?? detail?.sensitivity ?? null,
      tour: folder?.tour == null ? null : { steps: folder.tour.steps, complete: folder.tour.complete },
      review: mission?.reviewReport !== undefined || folder?.visit != null,
      screenUnseen: (summary?.screenUnseen ?? detail?.screenUnseen) === true,
    },
    summary: clip(detail?.qaSummary),
    tests: viewTests,
    checkedCount: viewTests === null ? 0 : viewTests.filter((t) => t.checked).length,
    boxes: dossier === null ? null : { ticket, dossier },
    attention: attentionPoints(mission?.reviewReport),
    rounds,
    lastRound: lastRound === "unread" ? "unread" : lastRound === undefined ? null : {
      commit: lastRound.last.commit, defects: lastRound.last.defects.map(defectOf), omitted: lastRound.last.omitted,
      earlier: lastRound.earlier.map((r) => ({ commit: r.commit, defects: r.defects.map(defectOf), omitted: r.omitted })),
    },
    notes: folder?.notes ?? [],
    frameGap: folder?.frameGap ?? null,
    proposals: (mission?.prProposals ?? []).map((p) => ({ id: `${ticket}/${p.subtask}`, subtask: p.subtask, title: p.title, body: p.body, open: reads.prOpen(`${ticket}/${p.subtask}`) })),
    captures: mission?.captures ?? null,
    ticket,
    capturesAtHead: capturesAtHead(mission?.captures ?? null),
    viewer: viewerOf(mission?.captures ?? null, reads.viewing(ticket), (ref) => reads.mockup(ticket, ref)),
  };
}
