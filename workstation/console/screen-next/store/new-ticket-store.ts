// « Nouveau ticket » of the page « Tickets »: a small form (a title, two lines of need) that creates a ticket without a brief through the engine's
// `tickets.new` (the host's `ticket.new`, on the human's channel) and then opens the new ticket's page. Nothing else creates a ticket here: no file, no command.
// The title and the need are the human's data: they are bounded as `ticket.new` bounds them, handed to the engine and to nothing else (no notice, no log
// quotes them). A refusal of the host is shown as it said it and the typed text stays. No Herdr in it: the fields are the screen's, their text is handed in.
import { TICKET_TITLE_MAX } from "../../../../shared/src/ticket/model.ts";
import type { Reply } from "../engine/writes.ts";
import { WORDS } from "../words.ts";
import type { Reader } from "./shell-store.ts";

/** The longest need `ticket.new` takes (the verb's `text`). */
export const NEED_MAX = 65_536;

export type NewTicketState = { open: false } | { open: true; sending: boolean; error: string | null };

export class NewTicketStore {
  state: NewTicketState = { open: false };
  /** The id of the send under way or of the last one whose outcome is unknown: sent again with the same text, the host answers `already` instead of creating a second ticket. */
  private pending: { gesture: string; title: string; text: string } | null = null;
  private counter = 0;

  private write: Reader;
  private host: () => string | null;
  private now: () => number;
  private created: (host: string, key: string) => void;
  private changed: () => void;

  constructor(write: Reader, host: () => string | null, now: () => number, created: (host: string, key: string) => void, changed: () => void) {
    this.write = write; this.host = host; this.now = now; this.created = created; this.changed = changed;
  }

  get sending(): boolean { return this.state.open && this.state.sending; }

  open(): void {
    if (this.state.open) return;
    this.state = { open: true, sending: false, error: null };
    this.changed();
  }

  /** « Annuler »: the form closes; what was typed is emptied by the screen. Not while a send is under way. */
  close(): boolean {
    if (!this.state.open || this.state.sending) return false;
    this.state = { open: false };
    this.pending = null;
    this.changed();
    return true;
  }

  /** « Créer le ticket ». Resolves true when the ticket was created (the form is closed, its page opened). */
  async submit(typedTitle: string, typedNeed: string): Promise<boolean> {
    if (!this.state.open || this.state.sending) return false;
    const title = typedTitle.trim();
    const text = typedNeed.trim();
    const host = this.host();
    // An empty title or need sends nothing; neither does a text over the bounds of `ticket.new` or a project not chosen.
    const refusal = host === null ? WORDS.newTicket.noHost : title === "" ? WORDS.newTicket.titleEmpty : text === "" ? WORDS.newTicket.needEmpty
      : title.length > TICKET_TITLE_MAX ? WORDS.newTicket.titleLong(TICKET_TITLE_MAX) : text.length > NEED_MAX ? WORDS.newTicket.needLong : null;
    if (refusal !== null || host === null) { this.state = { open: true, sending: false, error: refusal }; this.changed(); return false; }
    // The same text after an unknown outcome goes with the same id; another text is another ticket.
    const same = this.pending !== null && this.pending.title === title && this.pending.text === text;
    const gesture = same ? this.pending!.gesture : `n${this.now().toString(36)}${(this.counter++).toString(36)}`;
    this.pending = { gesture, title, text };
    this.state = { open: true, sending: true, error: null };
    this.changed();
    let reply: Reply;
    try { reply = await this.write("tickets.new", { host, title, text, gesture }); } catch { reply = { error: { code: "outcome_unknown", message: "" } }; }
    if ("error" in reply) {
      const unknown = reply.error.code === "outcome_unknown";
      if (!unknown) this.pending = null;
      this.state = { open: true, sending: false, error: unknown ? WORDS.newTicket.unknown : reply.error.message };
      this.changed();
      return false;
    }
    const key = (reply.data as { issueKey?: unknown } | null)?.issueKey;
    this.pending = null;
    this.state = { open: false };
    this.changed();
    if (typeof key === "string") this.created(host, key);
    return true;
  }
}
