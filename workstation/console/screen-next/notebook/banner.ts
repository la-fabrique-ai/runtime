// The band under the tabs and the button « Consolider maintenant », from what the host says of the consolidation. Both are data with no Herdr: the view draws them, a test reads them.
// The band appears only when it says something (« none » draws nothing, no empty place). The order is the old console's: running, blocked, requested, stopped.
import type { NotebookConsolidationView } from "../../engine/contract.ts";

export type BlockReason = NonNullable<NotebookConsolidationView["blocked"]>;
export type BannerModel =
  | { state: "none" }
  | { state: "running"; team: true }
  | { state: "blocked"; reason: BlockReason; retry: boolean }
  | { state: "requested" }
  | { state: "stopped"; failures: number; retry: boolean };

/** `asking`: the request of the human is on its way (the button keeps its place and says so). */
export type ConsolidateButton = { enabled: boolean; why: "ready" | "nothing-waits" | "running" | "asking" };

const REASONS: readonly string[] = ["instruction-too-large", "notebook-too-large", "no-repository"];

export function consolidateButton(pending: number, c: NotebookConsolidationView | undefined, asking: boolean): ConsolidateButton {
  if (asking) return { enabled: false, why: "asking" };
  if (c?.running === true) return { enabled: false, why: "running" };
  if (pending === 0) return { enabled: false, why: "nothing-waits" };
  return { enabled: true, why: "ready" };
}

export function bannerModel(pending: number, c: NotebookConsolidationView | undefined, button: ConsolidateButton): BannerModel {
  if (c === undefined) return { state: "none" };
  if (c.running) return { state: "running", team: true };
  // « Bloquée » is said only while an observation waits; a code this screen does not know says nothing.
  if (pending > 0 && c.blocked != null && REASONS.includes(c.blocked)) return { state: "blocked", reason: c.blocked, retry: button.enabled };
  if (c.requested) return { state: "requested" };
  if (c.stopped) return { state: "stopped", failures: c.failures, retry: button.enabled };
  return { state: "none" };
}
