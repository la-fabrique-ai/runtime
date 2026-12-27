// What the page « Équipe » keeps: whether it is the page shown, and the places of its cards by host. The data are read by the stores that already read them
// (`YouStore` reads `team.list` every 15 s, `ShellStore` the list of tickets): this page reads nothing and writes nothing. No Herdr in it.
import { keepOrder } from "../state/stable-order.ts";
import { keepQueueOrder, type OrderEntry, type Shown } from "../team/queue-order.ts";

/** The views of the queue; a stored value that is not one of them reads as the first. */
export type QueueView = "priority" | "dependencies";
export const viewOf = (value: unknown): QueueView => (value === "dependencies" ? "dependencies" : "priority");

export class TeamPageStore {
  /** The page shown (else another page of the new console). */
  active = false;
  private shown = new Map<string, string[]>();
  private keep: (active: boolean) => void;
  private changed: () => void;
  private queue = new Map<string, Shown>();
  /** The view of the queue, kept by `next.teamView` from one opening to the next. */
  view: QueueView;
  private keepView: (view: QueueView) => void;

  constructor(keep: (active: boolean) => void = () => {}, changed: () => void = () => {}, view: unknown = null, keepView: (view: QueueView) => void = () => {}) {
    this.keep = keep;
    this.changed = changed;
    this.view = viewOf(view);
    this.keepView = keepView;
  }

  setView(view: QueueView): void {
    if (this.view === view) return;
    this.view = view;
    this.keepView(view);
    this.changed();
  }

  /** The keys of the queue in the order already shown on `host` (see `keepQueueOrder`). */
  orderQueue(host: string, entries: readonly OrderEntry[]): string[] {
    const shown = keepQueueOrder(this.queue.get(host), entries);
    this.queue.set(host, shown);
    return shown.keys;
  }

  open(): void {
    if (this.active) return;
    this.active = true;
    this.queue.clear();
    this.keep(true);
    this.changed();
  }

  close(): void {
    if (!this.active) return;
    this.active = false;
    this.keep(false);
    this.changed();
  }

  /** The names in the order already shown on `host`: what was shown stays where it was, what left is dropped, what is new comes after. */
  order(host: string, names: readonly string[]): string[] {
    const kept = keepOrder(this.shown.get(host) ?? [], names);
    this.shown.set(host, kept);
    return kept;
  }
}
