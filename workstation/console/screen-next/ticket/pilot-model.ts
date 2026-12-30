// The Pilot's panel as data: on which ticket it is open (« Ouvert sur T-36 », never that the Pilot reads it: nothing says so), the Pilot's state in the
// words of the host's closed list (free, at work, the others said as they are), and the last messages. A message is a datum: plain text, no link, no
// gesture. No Herdr in it.
import type { Conversation } from "../store/pilot-writer.ts";
import { SHOWN_MESSAGES } from "../store/pilot-chat.ts";
import { WORDS } from "../words.ts";
import { parseDocument, type Block } from "./document.ts";

export type PilotMessageView = {
  who: "human" | "pilot" | "forge"; at: string; text: string;
  /** The text cleaned by the engine: the only one drawn. */
  shown: string;
  /**
   * `shown` read by the documents' parser (ticket/document.ts), for a message of the Pilot only: paragraphs, lists, bold, italic, code, code blocks, and the keys of
   * known tickets as `ticket` spans. null for the human's and the forge's messages: they are drawn as `shown`, plain text, their marks left as typed. The forge's
   * messages are the host's own lines (a notice, not Markdown that an agent writes: nothing in the reading says otherwise), so they are not read.
   */
  blocks: Block[] | null;
};
export type PilotPanelModel = {
  ticket: string | null;
  /** The state's word, or null before any reading. */
  state: { word: string; free: boolean } | null;
  messages: PilotMessageView[];
  /** The reading holds more than is shown (the oldest are left out). */
  more: boolean;
  /** `reading`: nothing read yet; `failed`: the last reading failed (what is shown, if any, is old). */
  status: "reading" | "failed" | "ready";
  /** A text typed for an earlier conversation waits for the human's say. */
  consent: boolean;
  sending: boolean;
};

/**
 * A message of the Pilot as data: where it is drawn (the panel, today the only place a message is read) is told by this one function. The same parser as the
 * documents', with the addresses kept as text and the known tickets as the only links.
 */
export function pilotMessageView(m: { who: "human" | "pilot" | "forge"; at: string; text: string; shown: string }, known: ReadonlySet<string>): PilotMessageView {
  return { ...m, blocks: m.who === "pilot" ? parseDocument(m.shown, { tickets: known, addresses: true }) : null };
}

export function pilotPanelModel(ticket: string | null, conversation: Conversation | null, failed: boolean, consent: boolean, sending: boolean, tickets: readonly string[] = []): PilotPanelModel {
  const w = WORDS.ticket.pilotPanel;
  const session = conversation?.session;
  const known = new Set(tickets);
  const messages = (conversation?.messages ?? []).slice(-SHOWN_MESSAGES).map((m) => pilotMessageView(m, known));
  return {
    ticket,
    state: session === undefined ? null : { word: w.states[session] ?? session, free: session === "idle" },
    messages, more: (conversation?.messages.length ?? 0) > messages.length || conversation?.truncated === true,
    status: conversation === null ? (failed ? "failed" : "reading") : failed ? "failed" : "ready",
    consent, sending,
  };
}

/** The host the Pilot's panel of a ticket's page reads and writes: the open ticket's own, never the rail's (the rail stays clickable on a page). */
export const panelHost = (open: { host: string } | null, railHost: string | null): string | null => open?.host ?? railHost;
