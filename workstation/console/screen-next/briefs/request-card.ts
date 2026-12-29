// The card of the tickets of a brief, for the request « Créer les tickets » (T-214.3): from the page the engine read and what the human typed, which state the card is in, with its words
// and the buttons it offers. The button « Créer les tickets » exists only for a brief without ticket whose host takes the request and where no request is queued or running; « Retirer la
// demande » only while she is queued; « Ouvrir le Pilote » while she runs and when she ended with no ticket. Nothing here sends: a button is a gesture of the store.
import type { BriefPage } from "../../engine/contract.ts";
import { ageMs, ageWords } from "../state/since.ts";
import { WORDS } from "../words.ts";
import type { Draft } from "./brief-page-model.ts";

const R = WORDS.briefs.page.request;
export type CreateButton = { label: string; busy: boolean; enabled: boolean; title: string };
export type NoteField = { label: string; placeholder: string; value: string; max: number; count: string };
export type RequestCardView =
  /** The brief has tickets and no request in sight: the card is the list of tickets, as before. */
  | { kind: "none" }
  /** The host does not take the request (too old) or could not be read: the card says so and offers nothing. */
  | { kind: "outdated"; text: string }
  | { kind: "unread"; text: string }
  /** The button and the word. `earlier`: the last request ended with no ticket (the Pilot's answer is not known to the console). */
  | { kind: "idle"; text: string; create: CreateButton; note: NoteField; earlier: { title: string; text: string; pilot: boolean } | null }
  | { kind: "queued"; title: string; lines: string[]; sentNote: string | null; withdraw: { label: string; busy: boolean; title: string } }
  | { kind: "running"; title: string; lines: string[]; pilot: { label: string; title: string } }
  | { kind: "made"; title: string; lines: string[] };

const since = (at: string | null, now: number): string | null => { const ms = ageMs(at, now); return ms === null ? null : ageWords(ms); };

/** `summary`: the line of the folded chip of 960 px when the request changes it; null keeps the usual one. */
export function requestCardView(page: BriefPage, draft: Draft, busy: string | null, now: number): { kind: RequestCardView["kind"]; view: RequestCardView; summary: string | null } {
  const request = page.request ?? { supported: false, view: { state: "none" as const } };
  const has = page.tickets.length > 0;
  const state = request.view.state;
  const give = (view: RequestCardView, summary: string | null = null) => ({ kind: view.kind, view, summary });
  if (has) {
    // Tickets exist: the request that made them (still kept by the host, or sent from this screen) is told above the list.
    if (request.supported && (state === "queued" || state === "running" || state === "done" || draft.sent)) {
      const at = "at" in request.view ? request.view.at : null;
      const age = since(at, now);
      return give({ kind: "made", title: R.made(page.tickets.length), lines: [...(age === null ? [] : [R.madeAgo(age)]), ...(draft.posed ? [R.optionsPosed] : [])] }, R.made(page.tickets.length));
    }
    return give({ kind: "none" });
  }
  if (!request.supported) return give({ kind: "outdated", text: R.outdated });
  // Tickets the host could not say, or a request it could not read: not known that the brief has none, so no button.
  if (state === "unread" || page.unread > 0) return give({ kind: "unread", text: R.unread });
  if (request.view.state === "queued") {
    const q = request.view;
    const age = since(q.at, now);
    const waits = R.waits(q.waits, q.ticket);
    return give({
      kind: "queued", title: R.queued(q.rank),
      lines: [waits, ...(age === null ? [] : [R.sent(age)])].filter((l) => l !== ""),
      sentNote: q.note === "" ? null : R.sentNote(q.note),
      withdraw: { label: busy === "withdraw" ? R.withdrawing : R.withdraw, busy: busy === "withdraw", title: R.withdrawTitle },
    }, R.queued(q.rank));
  }
  if (request.view.state === "running") {
    const age = since(request.view.told ?? request.view.at, now);
    return give({ kind: "running", title: R.running, lines: [...(age === null ? [] : [R.since(age)]), R.mayAsk], pilot: { label: R.openPilot, title: R.openPilotTitle } }, R.running);
  }
  const sending = busy === "request";
  return give({
    kind: "idle", text: R.none,
    create: { label: sending ? R.creating : R.create, busy: sending, enabled: busy === null, title: R.createTitle },
    note: { label: R.noteLabel, placeholder: R.notePlaceholder, value: draft.note, max: R.noteMax, count: R.noteCount([...draft.note].length) },
    earlier: request.view.state === "done" ? { title: R.noTicket, text: R.noTicketHow, pilot: true } : null,
  });
}
