// The gestures a row may carry. A gesture shows only when the host offers it (the offers read with the ticket's detail) or when it only opens
// the ticket; one that the host does not offer is not shown. The reason of the row (`reasons.ts`) lists the kinds it may carry; here, which
// of them are shown now. `start` and `resume` are done here; every other one opens the page of the ticket on the tab where it is done, except
// « Voir tourner » (the page cannot run the preview command) and « En parler au Pilote », which stay in the old console.
import type { IssueDetail } from "../../engine/contract.ts";
import type { Tab } from "../ticket/tabs.ts";
import { tabsOf } from "../ticket/tabs.ts";
import type { GestureKind, ReasonInfo } from "./reasons.ts";

/** `ticket`: the page of the ticket in this console, on `tab` (none: where the page opens); `old-ticket` and `old-pilot`: the old console. */
export type Where = "here" | "ticket" | "old-ticket" | "old-pilot";
export type Gesture = { kind: GestureKind; where: Where; primary: boolean; tab?: Tab };

const WHERE: Record<GestureKind, Where> = {
  start: "here", resume: "here", validate: "ticket", answer: "ticket", review: "ticket", "pull-requests": "ticket",
  change: "ticket", watch: "old-ticket", open: "ticket", pilot: "old-pilot",
};

/** What the host offers on this ticket, from its detail; undefined: not read (yet), so nothing that needs an offer. */
function offered(kind: GestureKind, detail: IssueDetail | undefined): boolean {
  const mission = detail?.mission;
  switch (kind) {
    case "start": return mission?.offers?.launch === true;
    case "resume": return mission?.ticketOffers?.resume === true;
    case "validate": return mission?.offers?.approve.spec !== undefined || mission?.offers?.approve.split !== undefined || mission?.planChange !== undefined;
    case "change": return mission?.offers?.change.spec !== undefined || mission?.offers?.change.split !== undefined;
    case "watch": return mission?.deliveryCommands?.preview !== undefined;
    default: return true;
  }
}

/**
 * The tab of the page where a gesture of a reason is done; undefined: the page opens where it opens. A closed list (the tabs of the page), never a text.
 * « Relire » goes to « Revue » when the page has it, else to « QA » (where the head block sends a held ticket); the file of a reason (spec, plan) is
 * where « Valider » and « Demander un changement » are.
 */
export function tabOf(code: string | undefined, kind: GestureKind, detail: IssueDetail | undefined): Tab | undefined {
  const file: Tab | undefined = code === "spec-approval" ? "spec" : code === "split-approval" || code === "launch" ? "plan" : undefined;
  switch (kind) {
    case "answer": return "questions";
    case "validate": case "change": return file;
    case "review": return detail !== undefined && tabsOf(detail).some((t) => t.id === "review") ? "review" : "qa";
    case "pull-requests": return "follow";
    default: return undefined;
  }
}

export function gesturesFor(info: ReasonInfo, detail: IssueDetail | undefined, code?: string): Gesture[] {
  const shown = info.gestures.filter((kind) => offered(kind, detail));
  // « Lire et valider » is shown only while the host offers the approval; the others open a page and need nothing else.
  // A row with nothing offered (no detail read, a failed read, a ticket beyond the bound) still opens the ticket.
  if (shown.length === 0) return [{ kind: "open", where: WHERE.open, primary: true }];
  return shown.map((kind, index) => {
    const tab = WHERE[kind] === "ticket" ? tabOf(code, kind, detail) : undefined;
    return { kind, where: WHERE[kind], primary: index === 0, ...(tab !== undefined ? { tab } : {}) };
  });
}

/** The version a gesture done here names: the plan's, as the detail shows it; null when the detail does not say one. */
export function versionOf(detail: IssueDetail | undefined): number | null {
  const version = detail?.mission?.plan?.version;
  return typeof version === "number" ? version : null;
}
