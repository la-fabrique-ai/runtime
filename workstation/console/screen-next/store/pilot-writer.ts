// A line written to the Pilot from « À vous ». The guards are those of the old console's panel, written again here: the conversation is named
// by a reading (`pilot.messages`) right before the send and goes with it (`pilot.send`); one send at a time; a send whose outcome is not known is
// read back before any other goes; a text typed for an earlier conversation is never sent without the human's consent; the closed refusals
// of `pilot.send` are said. No Herdr in it.
import type { PilotConversation } from "../../../../shared/src/workstation-api/pilot-conversation.ts";
import { Writes, type Attempt, type Reply } from "../engine/writes.ts";
import { WORDS } from "../words.ts";
import type { Reader } from "./shell-store.ts";

type Marker = { who: string; at: string; text: string } | null;
export type Conversation = Omit<PilotConversation, "version" | "messages"> & { host: string; messages: (PilotConversation["messages"][number] & { shown: string })[] };

/** What a send came to; `text` is the line to say (a notice), `clear`: the typed text went and its field can be emptied. */
export type PilotResult =
  | { kind: "empty" }
  | { kind: "busy" }
  | { kind: "sent"; text: string; clear: true }
  | { kind: "refused" | "unknown" | "settled"; text: string; clear: boolean }
  | { kind: "consent"; text: string };

/** How long a read-back that finds nothing stays unknown: a delivery may be late, and the host's clock is not this machine's. */
export const SETTLE_AFTER_MS = 120_000;
const NEVER: Attempt = { send: async () => ({ error: { code: "failed", message: "" } }), settle: async () => null };

export const sentText = (value: string): string => value.trim();

/** Whether a reading lets a message go: only on forge's fresh `accepts: true`, else the reason, in words. */
export function decision(reply: Reply, host: string): { send: true; conversation: string | null; marker: Marker; truncated: boolean } | { send: false; why: string } {
  if ("error" in reply) return { send: false, why: reply.error.code === "pilot_session_unverified" ? WORDS.pilotBox.unverified : WORDS.pilotBox.notRead };
  const data = reply.data as Conversation;
  const session = data.session;
  if (!(data.host === host && data.accepts === true)) {
    if (session === "blocked") return { send: false, why: WORDS.pilotBox.blocked };
    if (data.host !== host || session === "idle" || session === "working" || session === "done") return { send: false, why: WORDS.pilotBox.cannot };
    return { send: false, why: WORDS.pilotBox.offline(session) };
  }
  const last = data.messages.at(-1);
  return { send: true, conversation: data.conversation ?? null, marker: last ? { who: last.who, at: last.at, text: last.text } : null, truncated: data.truncated && data.messages.length === 0 };
}

export class PilotWriter {
  private writes = new Writes();
  private working = false;
  /** The conversation each host's Pilot last named. */
  private named = new Map<string, string>();
  /** The host and conversation each field's typed text was written for (conversation null: none was known then), one draft per field (`slot`: « À vous » and the page's panel). */
  private drafts = new Map<string, { host: string; conversation: string | null }>();
  /** The reading that names the conversation for a draft started before any was known. */
  private binding: Promise<unknown> = Promise.resolve();
  /** A text waiting for the human's consent, and the conversation it would go to (`slot`: the field it was typed in). */
  consent: { host: string; text: string; conversation: string; slot: string } | null = null;

  private read: Reader;
  private write: Reader;
  private now: () => number;
  private changed: () => void;

  constructor(read: Reader, write: Reader, now: () => number, changed: () => void) {
    this.read = read;
    this.write = write;
    this.now = now;
    this.changed = changed;
  }

  get pending(): boolean { return this.writes.pending; }
  get sending(): boolean { return this.working; }

  /** The field changed: the first character of a draft binds it to the conversation known at that moment. */
  draftChanged(host: string, text: string, slot = "you"): void {
    if (sentText(text) === "") { this.drafts.delete(slot); if (this.consent?.slot === slot) this.consent = null; return; }
    if (this.drafts.has(slot)) return;
    const draft = { host, conversation: this.named.get(host) ?? null };
    this.drafts.set(slot, draft);
    // Not named yet: read it now, and a send waits for this reading, so the text is bound to the conversation it was typed under.
    if (draft.conversation === null) {
      this.binding = this.refresh(host).then((data) => { if (this.drafts.get(slot) === draft && data?.conversation !== undefined) draft.conversation = data.conversation; });
    }
  }

  /** A reading of the conversation, made on its own (not for a send): it keeps the name of the conversation current. */
  async refresh(host: string): Promise<Conversation | null> {
    const reply = await this.read("pilot.messages", { host }).catch(() => null);
    if (reply === null || "error" in reply) return null;
    const data = reply.data as Conversation;
    if (data.conversation !== undefined) this.named.set(host, data.conversation);
    return data;
  }

  async send(host: string, typed: string, consent = false, slot = "you"): Promise<PilotResult> {
    const text = sentText(typed);
    if (text === "") return { kind: "empty" };
    if (this.working) return { kind: "busy" };
    this.working = true;
    this.changed();
    try {
      await this.binding;
      // An earlier send whose outcome is unknown: read back first; the new text goes on the next press.
      if (this.writes.pending) return this.told(await this.writes.send(NEVER), true);
      let reading: Reply;
      try { reading = await this.read("pilot.messages", { host }); } catch { return { kind: "refused", text: WORDS.pilotBox.prepare, clear: false }; }
      const verdict = decision(reading, host);
      if (!verdict.send) return { kind: "refused", text: verdict.why, clear: false };
      if (verdict.conversation === null) return { kind: "refused", text: WORDS.pilotBox.conversationMissing, clear: false };
      if (verdict.truncated) return { kind: "refused", text: WORDS.pilotBox.cannot, clear: false };
      const draft = this.drafts.get(slot) ?? null;
      this.named.set(host, verdict.conversation);
      // Typed under another host, or for another conversation: nothing goes without the human's consent.
      if (draft !== null && (draft.host !== host || (draft.conversation !== null && draft.conversation !== verdict.conversation)) && !consent) {
        this.consent = { host, text, conversation: verdict.conversation, slot };
        return { kind: "consent", text: WORDS.pilotBox.consent };
      }
      this.consent = null;
      const sentAt = this.now();
      const conversation = verdict.conversation;
      const attempt: Attempt = {
        send: () => this.write("pilot.send", { host, text, conversation }),
        settle: () => this.delivered(host, text, verdict.marker, sentAt),
      };
      const outcome = await this.writes.send(attempt);
      if (outcome.kind === "done") this.drafts.delete(slot);
      return this.told(outcome, false);
    } finally {
      this.working = false;
      this.changed();
    }
  }

  /** Keeps the text for the conversation it was written for: the human's « Garder le texte ». */
  keep(): void { this.consent = null; }

  private told(outcome: Awaited<ReturnType<Writes["send"]>>, again: boolean): PilotResult {
    switch (outcome.kind) {
      case "done": return { kind: "sent", text: WORDS.pilotBox.sent, clear: true };
      case "refused": return { kind: "refused", text: WORDS.pilotBox.refused(outcome.message), clear: false };
      case "unknown": return { kind: "unknown", text: again ? WORDS.pilotBox.stillUnknown : WORDS.pilotBox.unknown, clear: false };
      case "busy": return { kind: "busy" };
      case "settled": return { kind: "settled", text: outcome.happened ? WORDS.pilotBox.settledYes : WORDS.pilotBox.settledNo, clear: outcome.happened };
    }
  }

  /** Whether the text is in the conversation after the marker it was sent behind: true; not there after a generous delay: false; else not known. */
  private async delivered(host: string, text: string, marker: Marker, sentAt: number): Promise<boolean | null> {
    const reply = await this.read("pilot.messages", { host }).catch(() => null);
    if (reply === null || "error" in reply) return null;
    const messages = (reply.data as Conversation).messages;
    const at = marker === null ? -1 : messages.findLastIndex((m) => m.who === marker.who && m.at === marker.at && m.text === marker.text);
    if (marker !== null && at < 0) return null; // the marker left the window: the reading cannot tell
    if (messages.slice(at + 1).some((m) => m.who === "human" && sentText(m.text) === text)) return true;
    return this.now() - sentAt >= SETTLE_AFTER_MS ? false : null;
  }
}
