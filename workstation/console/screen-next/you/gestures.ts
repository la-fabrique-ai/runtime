// The gestures a row may carry. A gesture shows only when the host offers it (the offers read with the ticket's detail) or when it only opens
// the ticket; one that the host does not offer is not shown. The reason of the row (`reasons.ts`) lists the kinds it may carry; here, which
// of them are shown now. `start` and `resume` are done here; every other one opens the ticket or the Pilot in the old console.
import type { IssueDetail } from "../../engine/contract.ts";
import type { GestureKind, ReasonInfo } from "./reasons.ts";

export type Where = "here" | "old-ticket" | "old-pilot";
export type Gesture = { kind: GestureKind; where: Where; primary: boolean };

const WHERE: Record<GestureKind, Where> = {
  start: "here", resume: "here", validate: "old-ticket", answer: "old-ticket", review: "old-ticket", "pull-requests": "old-ticket",
  change: "old-ticket", watch: "old-ticket", open: "old-ticket", pilot: "old-pilot",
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

export function gesturesFor(info: ReasonInfo, detail: IssueDetail | undefined): Gesture[] {
  const shown = info.gestures.filter((kind) => offered(kind, detail));
  // « Lire et valider » is shown only while the host offers the approval; the others open a page and need nothing else.
  // A row with nothing offered (no detail read, a failed read, a ticket beyond the bound) still opens the ticket.
  if (shown.length === 0) return [{ kind: "open", where: WHERE.open, primary: true }];
  return shown.map((kind, index) => ({ kind, where: WHERE[kind], primary: index === 0 }));
}

/** The version a gesture done here names: the plan's, as the detail shows it; null when the detail does not say one. */
export function versionOf(detail: IssueDetail | undefined): number | null {
  const version = detail?.mission?.plan?.version;
  return typeof version === "number" ? version : null;
}
