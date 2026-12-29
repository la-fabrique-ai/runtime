// The tabs of the page: Suivi, Besoin, Spec, Plan, QA, Questions, and Revue when there is a walkthrough or a review report. No tab for the Pilot (a panel). A tab turns
// yellow when something waits for the human there: an open question, a version of the spec or the plan the host offers to approve. The host's
// offers decide it; a text never does.
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import { stageOf, stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import { WORDS } from "../words.ts";

export const TABS = ["follow", "need", "questions", "spec", "plan", "development", "qa", "review", "pull-request"] as const;
export type Tab = (typeof TABS)[number];
export type TabView = { id: Tab; label: string; note: string | null; yellow: boolean };

export const isTab = (value: unknown): value is Tab => typeof value === "string" && (TABS as readonly string[]).includes(value);

/** The questions of the Pilot and the requests of the executors still waiting for an answer. */
export function openQuestions(detail: IssueDetail | undefined): number {
  const mission = detail?.mission;
  if (mission === undefined) return 0;
  return mission.questions.filter((q) => q.answer === undefined).length + (mission.development?.requests ?? []).filter((r) => r.answer === undefined).length;
}

export function tabsOf(detail: IssueDetail | undefined): TabView[] {
  const mission = detail?.mission;
  const open = openQuestions(detail);
  const toApprove = (file: "spec" | "split") => mission?.gestures?.approve?.[file] !== undefined;
  const versioned = (id: "spec" | "plan", approve: boolean): { note: string | null; yellow: boolean } => {
    const version = mission?.versions?.[id]?.version;
    return { note: approve ? WORDS.ticket.tabToApprove : version !== undefined ? WORDS.ticket.stepVersion(version) : null, yellow: approve };
  };
  const spec = versioned("spec", toApprove("spec")), plan = versioned("plan", toApprove("split"));
  const tabs: TabView[] = [
    { id: "follow", note: null, yellow: false }, { id: "need", note: null, yellow: false },
    { id: "spec", ...spec }, { id: "plan", ...plan }, { id: "qa", note: null, yellow: false },
    { id: "questions", note: open > 0 ? WORDS.ticket.tabOpenQuestions(open) : null, yellow: open > 0 },
  ].map((t) => ({ ...t, label: WORDS.ticket.tabs[t.id]! })) as TabView[];
  // « Revue »: the walkthrough of the QA, or (an older ticket) the review report of the host: the tab opens on the code either way.
  if (mission?.reviewReport !== undefined || mission?.qaFolder?.visit != null) tabs.push({ id: "review", label: WORDS.ticket.tabs.review!, note: null, yellow: false });
  return tabs;
}

// ── The one line of tabs (T-226): the steps and their state, from the stage and the state the host gives. Never from a text of an agent. ──
/** `done`: ticked; `waiting`: waits for the human (yellow); `running`: in progress (blue); `todo`: to come (empty). `null`: « Suivi » and « Questions » have no step state. */
export type TabState = "done" | "waiting" | "running" | "todo";
export type LineTab = { id: Tab; label: string; state: TabState | null; yellow: boolean; note: string | null; willShow: string | null };

/** The tab each stage of the host belongs to (« Prêt » is the plan waiting to be launched; a request has none yet). */
const TAB_OF_STAGE: Record<string, Tab> = { need: "need", spec: "spec", plan: "plan", ready: "plan", development: "development", qa: "qa", review: "review", "pull-request": "pull-request" };
const STEP_TABS: readonly Tab[] = ["need", "spec", "plan", "development", "qa", "review", "pull-request"];
/** The reasons of « à vous » that the tab « Questions » carries: the step itself is then in progress, not waiting. */
const ASKED: ReadonlySet<string> = new Set(["question", "answer"]);

/** The state of each step tab, from the host's stage and state (`stage`, `state`). */
export function stepStates(summary: IssueSummary | undefined, detail: IssueDetail | undefined): Record<string, TabState> {
  const out: Record<string, TabState> = {};
  const stage = summary === undefined ? null : stageOf(summary);
  if (summary === undefined || stage === null) { for (const id of STEP_TABS) out[id] = "todo"; return out; }
  if (stage === "done") { for (const id of STEP_TABS) out[id] = "done"; return out; }
  if (stage === "cancelled") {
    // The host does not say where it stopped: only what its versions prove was done is ticked.
    const versions = detail?.mission?.versions;
    const reached = versions?.plan !== undefined ? 2 : versions?.spec !== undefined ? 1 : -1;
    STEP_TABS.forEach((id, i) => { out[id] = i <= reached ? "done" : "todo"; });
    return out;
  }
  const at = TAB_OF_STAGE[stage] === undefined ? -1 : STEP_TABS.indexOf(TAB_OF_STAGE[stage]!);
  const view = stateOf(summary);
  const waits = view.state === "you" && !ASKED.has(view.reason?.code ?? "");
  STEP_TABS.forEach((id, i) => { out[id] = at < 0 || i > at ? "todo" : i < at ? "done" : waits ? "waiting" : "running"; });
  return out;
}

export function tabLine(summary: IssueSummary | undefined, detail: IssueDetail | undefined): LineTab[] {
  const mission = detail?.mission;
  const states = stepStates(summary, detail);
  const open = openQuestions(detail);
  const counts = summary?.subtasks;
  const total = counts ? counts.ready + counts.inDev + counts.done : 0;
  const version = (id: "spec" | "plan"): string | null => { const v = mission?.versions?.[id]?.version; return v === undefined ? null : WORDS.ticket.stepVersion(v); };
  const notes: Partial<Record<Tab, string | null>> = {
    spec: version("spec"), plan: version("plan"),
    development: total > 0 ? WORDS.ticket.stepOf(counts!.done, total) : null,
    qa: (mission?.qaRuns?.length ?? 0) > 0 ? WORDS.ticket.tabQaRound(mission!.qaRuns!.length) : null,
    questions: open > 0 ? WORDS.ticket.tabOpenQuestions(open) : null,
  };
  return TABS.map((id): LineTab => {
    const state = id === "follow" || id === "questions" ? null : states[id]!;
    return {
      id, label: WORDS.ticket.tabs[id]!, state, note: notes[id] ?? null,
      yellow: id === "questions" ? open > 0 : state === "waiting",
      willShow: (id === "review" || id === "pull-request") && state === "todo" ? WORDS.ticket.tabWillShow[id]! : null,
    };
  });
}

/**
 * The tab the page opens on: a link that names one wins; else the first yellow tab, in the order of the line; else the tab kept from an earlier visit
 * (only when nothing waits); else « Suivi ». A kept or linked tab the line does not have is ignored.
 */
export function openingTab(line: readonly LineTab[], kept: unknown, linked?: unknown): Tab {
  const has = (t: unknown): t is Tab => isTab(t) && line.some((l) => l.id === t);
  if (has(linked)) return linked;
  const yellow = line.find((l) => l.yellow);
  if (yellow !== undefined) return yellow.id;
  return has(kept) ? kept : "follow";
}
