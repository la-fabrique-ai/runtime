// What the page « Équipe » keeps: whether it is the page shown, and the places of its cards by host. The data are read by the stores that already read them
// (`YouStore` reads `team.list` every 15 s, `ShellStore` the list of tickets): this page reads nothing and writes nothing. No Herdr in it.
import { keepOrder } from "../state/stable-order.ts";

export class TeamPageStore {
  /** The page shown (else another page of the new console). */
  active = false;
  private shown = new Map<string, string[]>();
  private keep: (active: boolean) => void;
  private changed: () => void;

  constructor(keep: (active: boolean) => void = () => {}, changed: () => void = () => {}) {
    this.keep = keep;
    this.changed = changed;
  }

  open(): void {
    if (this.active) return;
    this.active = true;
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
