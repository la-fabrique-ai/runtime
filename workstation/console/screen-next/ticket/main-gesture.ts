// The one main gesture of a ticket's page (T-226.3): what the step in progress waits for from the human, whatever tab is open. « Répondre » (opens
// « Questions »), « Approuver la spec », « Approuver le plan », « Relire » (opens « Revue »). It comes from the gestures the host offers (`actions`) and
// from the reason the host gives; never from a text an agent wrote. Nothing waits: no main gesture. No Herdr in it.
import { stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import type { IssueDetail, IssueSummary, MissionDetail } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";
import { openQuestions, type Tab } from "./tabs.ts";

/** What the menu of the approval offers besides the approval itself. `launch`: approve and start (the plan) or approve with the options (the spec). */
export type MainEntry = { id: "launch" | "change"; label: string };
/** `revision`: the version the host offered when the page was drawn; the gesture is sent with it and refused if the host no longer offers it. */
export type ApproveOffer = { file: "spec" | "split"; revision: number; label: string; entries: MainEntry[] };
export type MainGesture =
  | ({ id: "approve" } & ApproveOffer)
  | { id: "answer"; label: string; tab: Tab }
  | { id: "review"; label: string; tab: Tab };

/** The approval of a version the host offers, with the entries of its menu (only the ones the host offers too). */
export function approveOffer(mission: MissionDetail | undefined, file: "spec" | "split"): ApproveOffer | null {
  const g = mission?.gestures;
  const revision = g?.approve?.[file];
  if (revision === undefined) return null;
  const entries: MainEntry[] = [];
  // « Approuver et lancer » goes on from the approval: not for a plan that already runs and is being changed.
  if (mission?.plan?.launched !== true && mission?.planChange === undefined) entries.push({ id: "launch", label: WORDS.main.launch });
  if (g?.change?.[file] !== undefined) entries.push({ id: "change", label: WORDS.follow.gestures.change });
  return { file, revision, label: file === "spec" ? WORDS.main.spec : WORDS.main.plan, entries };
}

/** Every label the main button can carry: it is as wide as the longest, so it does not change width from one step to the next. */
export const MAIN_LABELS: string[] = [WORDS.main.spec, WORDS.main.plan, WORDS.main.answer, WORDS.main.review];

export function mainGesture(summary: IssueSummary | undefined, detail: IssueDetail | undefined): MainGesture | null {
  const mission = detail?.mission;
  if (summary === undefined || mission === undefined) return null;
  const spec = approveOffer(mission, "spec");
  if (spec !== null) return { id: "approve", ...spec };
  const plan = approveOffer(mission, "split");
  if (plan !== null) return { id: "approve", ...plan };
  const view = stateOf(summary);
  if (view.state !== "you") return null;
  const code = view.reason?.code;
  if (code === "question" || code === "answer") return mission.gestures?.answer === true && openQuestions(detail) > 0 ? { id: "answer", label: WORDS.main.answer, tab: "questions" } : null;
  if (code === "review") return { id: "review", label: WORDS.main.review, tab: "review" };
  return null;
}
