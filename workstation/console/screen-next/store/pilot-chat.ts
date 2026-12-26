// What the Pilot's panel shows of the conversation: the last reading of `pilot.messages` (the session's state and the messages), kept on screen while a
// new reading is under way and marked old when one fails. The writing goes through `PilotWriter` (its guards are those of « À vous »). No Herdr here.
import type { Conversation, PilotWriter } from "./pilot-writer.ts";

const EVERY_MS = 5_000;
export const SHOWN_MESSAGES = 30;

export class PilotChat {
  conversation: Conversation | null = null;
  /** The last reading failed: what is shown is old (or nothing). */
  failed = false;
  private at = 0;
  private reading: Promise<void> | null = null;
  private writer: PilotWriter;
  private now: () => number;
  private changed: () => void;

  constructor(writer: PilotWriter, now: () => number, changed: () => void) { this.writer = writer; this.now = now; this.changed = changed; }

  /** Read now (the panel opens, a message was sent). One reading at a time. */
  read(host: string): Promise<void> {
    if (this.reading !== null) return this.reading;
    const one = this.writer.refresh(host).then((data) => {
      this.at = this.now();
      this.failed = data === null;
      if (data !== null) this.conversation = data;
      this.changed();
    }).finally(() => { this.reading = null; });
    this.reading = one;
    return one;
  }

  /** The timer's beat: read again when the panel is open and the last reading is old enough. */
  tick(host: string | null, open: boolean): void {
    if (open && host !== null && this.now() - this.at >= EVERY_MS) void this.read(host);
  }

  /** The conversation only when it belongs to this host (a reading of another host is not shown). */
  of(host: string | null): Conversation | null { return host !== null && this.conversation?.host === host ? this.conversation : null; }
}
