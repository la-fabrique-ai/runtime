// Which older version of the spec or the plan the human is reading, and what the engine read of it (`tickets.revision`, read only: it changes nothing).
// The choice is not kept between sessions. A version that cannot be read is not named as read. No Herdr here.
import type { Results } from "../../engine/contract.ts";
import { arrived, missed, type Loadable } from "../state/loadable.ts";
import type { DocReads } from "../ticket/tab-documents.ts";
import { rowId } from "../you/rows.ts";
import type { TicketStore } from "./ticket-store.ts";

type Revision = Results["tickets.revision"];
type File = "spec" | "split";

export class DocStore implements DocReads {
  private choice = new Map<string, number>();
  private revisions = new Map<string, Loadable<Revision>>();
  private loading = new Set<string>();
  private t: TicketStore;

  constructor(ticket: TicketStore) { this.t = ticket; }

  private id(file: File): string { const o = this.t.open; return o === null ? "" : `${rowId(o.host, o.key)}/${file}`; }

  selected(file: File): number | null { return this.choice.get(this.id(file)) ?? null; }
  revision(file: File, n: number): Loadable<Revision> | undefined { return this.revisions.get(`${this.id(file)}/${n}`); }

  /** Read version `n` without choosing it (the pending version of a launched plan): once. */
  async ensure(file: File, n: number): Promise<void> {
    const o = this.t.open;
    if (o === null) return;
    const key = `${this.id(file)}/${n}`;
    const held = this.revisions.get(key);
    if (this.loading.has(key) || held !== undefined) return; // a version's text does not change; a failed read is not retried by a redraw
    this.loading.add(key);
    try {
      const reply = await this.t.readOf("tickets.revision", { host: o.host, issueKey: o.key, file, revision: n });
      this.revisions.set(key, "data" in reply ? arrived(reply.data as Revision) : missed(held, reply.error.message));
    } catch (error) {
      this.revisions.set(key, missed(held, error instanceof Error ? error.message : "Lecture impossible."));
    } finally { this.loading.delete(key); }
    this.t.changed();
  }

  /** Read version `n` (only an older one is read; the current one is the ticket's own reading). `null` goes back to the current version. */
  async select(file: File, n: number | null): Promise<void> {
    const o = this.t.open;
    if (o === null) return;
    const id = this.id(file);
    if (n === null) { this.choice.delete(id); this.t.changed(); return; }
    this.choice.set(id, n);
    const key = `${id}/${n}`;
    const held = this.revisions.get(key);
    this.t.changed();
    if (held?.phase === "ready" && !held.stale) return;
    try {
      const reply = await this.t.readOf("tickets.revision", { host: o.host, issueKey: o.key, file, revision: n });
      this.revisions.set(key, "data" in reply ? arrived(reply.data as Revision) : missed(held, reply.error.message));
    } catch (error) {
      this.revisions.set(key, missed(held, error instanceof Error ? error.message : "Lecture impossible."));
    }
    this.t.changed();
  }
}
