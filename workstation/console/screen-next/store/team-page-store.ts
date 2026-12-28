// What the page « Équipe » keeps: whether it is the page shown, and the places of its cards by host. The data are read by the stores that already read them
// (`YouStore` reads `team.list` every 15 s, `ShellStore` the list of tickets): this page reads nothing and writes nothing. No Herdr in it.
import { keepOrder } from "../state/stable-order.ts";
import { toggleUnfolded } from "../team/bands-model.ts";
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

  /** The ticket under the pointer on the view « Dépendances » (a key as the page was drawn: the model only lights one that is in the queue). */
  hovered: string | null = null;
  /** The far bands the human opened on this page: not kept from one opening to the next. */
  unfolded: ReadonlySet<number> = new Set();
  private bands = new Map<string, string[][]>();

  /** The pointer enters (`on`) or leaves a card: leaving a card that is not the hovered one changes nothing, so a late « leave » never clears the new one. */
  hover(key: string, on: boolean): void {
    const next = on ? key : this.hovered === key ? null : this.hovered;
    if (next === this.hovered) return;
    this.hovered = next;
    this.changed();
  }

  toggleBand(band: number): void {
    this.unfolded = toggleUnfolded(this.unfolded, band);
    this.changed();
  }

  /** The keys of each band in the order already shown on `host`: a band keeps what it showed (`keepOrder`), what arrives comes after, what left is dropped. */
  orderBands(host: string, bands: readonly (readonly string[])[]): string[][] {
    const shown = this.bands.get(host) ?? [];
    const kept = bands.map((keys, i) => keepOrder(shown[i] ?? [], keys));
    this.bands.set(host, kept);
    return kept;
  }

  open(): void {
    if (this.active) return;
    this.active = true;
    this.queue.clear();
    this.bands.clear();
    this.hovered = null;
    this.unfolded = new Set();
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
