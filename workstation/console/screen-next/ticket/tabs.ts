// The tabs of the page: Suivi, Besoin, Spec, Plan, QA, Questions, and Revue when there is a walkthrough or a review report. No tab for the Pilot (a panel). A tab turns
// yellow when something waits for the human there: an open question, a version of the spec or the plan the host offers to approve. The host's
// offers decide it; a text never does.
import type { IssueDetail } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";

export const TABS = ["follow", "need", "spec", "plan", "qa", "questions", "review"] as const;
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
