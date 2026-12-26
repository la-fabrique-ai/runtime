// The « Plus » menu: its entries, in the order of the brief (go now, wait for a ticket, approve alone; pause or resume, ask a change, decide the
// brief; cancel, apart), and only those the host offers for this ticket. The offers are the engine's relay of the host's `actions`
// (`MissionDetail.gestures`); an entry the host does not list is not here. Nothing an agent wrote reaches a label or an entry.
import type { IssueDetail, IssueSummary, TicketOption } from "../../engine/contract.ts";
import { WORDS } from "../words.ts";
import { stageOf, STAGE_ORDER } from "./stages.ts";

export type PlusKind = "pass" | "wait" | "approve-spec" | "approve-plan" | "approve-launch" | "pause" | "resume" | "change" | "withdraw" | "brief" | "replace" | "cancel";
export type PlusEntry = { kind: PlusKind; label: string; group: 0 | 1 | 2 };

/** A ticket the host still lets wait for another: not launched (no sub-task made, a stage before the development). */
export function canWait(summary: IssueSummary): boolean {
  const stage = stageOf(summary);
  const counts = summary.subtasks;
  const made = counts ? counts.ready + counts.inDev + counts.done > 0 : false;
  const at = stage === null ? -1 : STAGE_ORDER.indexOf(stage);
  return at >= 0 && at < STAGE_ORDER.indexOf("development") && !made;
}

const optionSet = (detail: IssueDetail, option: TicketOption): boolean => (detail.mission?.options ?? []).some((o) => o.option === option);

/** `undefined` detail: the offers are not read yet, so there is nothing to offer. */
export function plusEntries(summary: IssueSummary, detail: IssueDetail | undefined): PlusEntry[] {
  const mission = detail?.mission;
  if (detail === undefined || mission === undefined) return [];
  const g = mission.gestures ?? {};
  const m = WORDS.ticket.menu;
  const out: PlusEntry[] = [];
  const add = (kind: PlusKind, label: string, group: 0 | 1 | 2) => out.push({ kind, label, group });
  if (g.pass?.on === true) add("pass", m.pass, 0);
  // The host takes a new wait only before the launch (ticket.depends-add) and on an open ticket (it offers the cancel only then): both are read here.
  if (canWait(summary) && g.cancel === true) add("wait", m.wait, 0);
  // « Approuver seul » is an option of a ticket still in preparation: it counts for the next version only, and the screen never ticks one by itself.
  if (mission.preparing !== undefined) {
    if (!optionSet(detail, "approve-spec") && mission.spec?.validated !== true) add("approve-spec", m.approveAlone(WORDS.ticket.options.spec!), 0);
    if (!optionSet(detail, "approve-plan") && mission.plan?.validated !== true) add("approve-plan", m.approveAlone(WORDS.ticket.options.split!), 0);
    if (mission.launchable === true && !optionSet(detail, "launch")) add("approve-launch", m.approveAlone(WORDS.ticket.options.launch!), 0);
  }
  if (g.resume === true) add("resume", m.resume, 1); else if (g.pause === true) add("pause", m.pause, 1);
  if (g.withdrawChange === true) add("withdraw", m.withdraw, 1);
  else if (g.change !== undefined && Object.keys(g.change).length > 0) add("change", m.change, 1);
  if (g.decideBrief === true) add("brief", m.brief, 1);
  if (g.replace === true) add("replace", m.replace, 1);
  if (g.cancel === true) add("cancel", m.cancel, 2);
  return out;
}
