// The writes of the new console go one at a time, and a write whose outcome is unknown is read back before any other goes: the same rule as the
// old console's ledger, for the writes this module sends (a gesture on a ticket, a line to the Pilot, a brief).
export type Reply = { data: unknown } | { error: { code: string; message: string } };
/** `settle`: reads what the write may have done back; true (it happened), false (it did not), null (still unknown). */
export type Attempt = { send(): Promise<Reply>; settle(): Promise<boolean | null> };
export type Outcome = { kind: "done"; reply: Reply } | { kind: "refused"; message: string; code: string } | { kind: "unknown" } | { kind: "busy" } | { kind: "settled"; happened: boolean };

/** The outcome codes that say a write may have happened. */
const UNKNOWN = new Set(["outcome_unknown"]);

export class Writes {
  private sending = false;
  private unsettled: Attempt | null = null;

  /** An earlier write's outcome is still unknown: nothing else is sent. */
  get pending(): boolean { return this.unsettled !== null; }

  async send(attempt: Attempt): Promise<Outcome> {
    if (this.sending) return { kind: "busy" };
    this.sending = true;
    try {
      if (this.unsettled !== null) {
        const happened = await this.unsettled.settle();
        if (happened === null) return { kind: "unknown" };
        this.unsettled = null;
        // What was read back is told; the new write is sent only on the next gesture, so the person sees what the old one came to first.
        return { kind: "settled", happened };
      }
      let reply: Reply;
      try { reply = await attempt.send(); } catch { this.unsettled = attempt; return { kind: "unknown" }; }
      if ("error" in reply) {
        if (UNKNOWN.has(reply.error.code)) { this.unsettled = attempt; return { kind: "unknown" }; }
        return { kind: "refused", message: reply.error.message, code: reply.error.code };
      }
      return { kind: "done", reply };
    } finally {
      this.sending = false;
    }
  }
}
