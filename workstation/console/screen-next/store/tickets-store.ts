// What the page « Tickets » knows: whether it is the page shown, the host's whole list (every status, read by `issues.list` with `all`, only while the page is shown),
// and the view the human chose (filter, sort, brief, how many rows). A read never empties what is shown: the earlier list stays until the new one arrives and is marked old
// when a read fails. The rows keep their places while the view does not change, so a ticket arriving never moves the row under the cursor. No Herdr in it.
import type { IssueSummary } from "../../engine/contract.ts";
import type { SearchReply } from "../../engine/ticket-search.ts";
import { arrived, missed, type Loadable } from "../state/loadable.ts";
import type { FilterId } from "../tickets/category.ts";
import { NOTHING_SHOWN, PAGE_SIZE, SEARCH_MAX, START, ticketsModel, type MenuKind, type Shown, type SortId, type TicketsModel, type View } from "../tickets/list-model.ts";
import type { Reader, ShellStore } from "./shell-store.ts";

const READ_EVERY_MS = 6_000;
/** The silence after the last key before the search is asked: not a request at each key. */
export const SEARCH_AFTER_MS = 150;
/** Runs `fn` after `ms` and gives back what cancels it (the app's timer: the screen has no `setTimeout`). */
export type Later = (ms: number, fn: () => void) => () => void;
const failure = (error: unknown): string => (error instanceof Error ? error.message : "Lecture impossible.");

export class TicketsStore {
  /** The page shown (else « À vous », or a ticket's page that was opened from here and returns here). */
  active: boolean;
  view: View = { ...START };
  /** The list open under the sort or the brief button, and the line under the cursor. */
  menu: MenuKind | null = null;
  menuIndex = 0;
  /** The engine's last answer to a search, with the host it is for; only the newest request's answer is ever kept. */
  private answer: { host: string; reply: SearchReply } | null = null;
  /** A search that failed (the message), shown under the controls while the list stays. */
  searchError: string | null = null;
  private requests = 0;
  private cancelWait: (() => void) | null = null;
  private shown: Shown = NOTHING_SHOWN;
  private lists = new Map<string, Loadable<IssueSummary[]>>();
  private reading = new Set<string>();
  private readAt = new Map<string, number>();

  private shell: ShellStore;
  private read: Reader;
  private now: () => number;
  private changed: () => void;
  private keep: (active: boolean) => void;
  private later: Later;

  constructor(shell: ShellStore, read: Reader, now: () => number, changed: () => void, active = false, keep: (active: boolean) => void = () => {}, later: Later = () => () => {}) {
    this.shell = shell; this.read = read; this.now = now; this.changed = changed; this.active = active; this.keep = keep; this.later = later;
    this.shell.feedFrom?.(() => this.active);
  }

  /** The page opens (the menu's « Tickets »): the list is read at once. */
  open(): void {
    this.active = true;
    this.keep(true);
    this.changed();
    this.refresh();
  }

  close(): void {
    if (!this.active) return;
    this.active = false;
    this.keep(false);
    this.changed();
  }

  /** One turn of the timer: while the page is shown (a ticket's page opened from it too), the list is read again when it is due. */
  tick(): void {
    if (this.active) this.refresh();
  }

  private refresh(): void {
    const host = this.shell.host;
    if (host === null || this.reading.has(host) || this.now() - (this.readAt.get(host) ?? -Infinity) < READ_EVERY_MS) return;
    void this.readList(host);
  }

  private async readList(host: string): Promise<void> {
    this.reading.add(host);
    this.readAt.set(host, this.now());
    try {
      const reply = await this.read("issues.list", { host, all: true });
      if ("data" in reply) {
        this.lists.set(host, arrived(reply.data as IssueSummary[]));
        this.shell.takeWhole?.(host, reply.data as IssueSummary[]); // the frame's open list comes from this one: one read a turn
      } else {
        this.lists.set(host, missed(this.lists.get(host), reply.error.message));
        this.shell.missedWhole?.(host, reply.error.message);
      }
    } catch (error) {
      this.lists.set(host, missed(this.lists.get(host), failure(error)));
      this.shell.missedWhole?.(host, failure(error));
    } finally {
      this.reading.delete(host);
    }
    this.changed();
  }

  /** The page's data for the shown host. Computing it keeps the order shown, which is why it is a method and not a pure read. */
  model(now: number): TicketsModel {
    const host = this.shell.host;
    const answer = this.answer !== null && this.answer.host === host ? this.answer.reply : null;
    const model = ticketsModel(host === null ? undefined : this.lists.get(host), this.view, this.shown, now, answer);
    if (model.phase === "ready") this.shown = model.order;
    return model;
  }

  /** A button of the controls opens its list (the cursor on the line chosen now) or closes it. */
  toggleMenu(kind: MenuKind, lines: number, current: number): void {
    this.menu = this.menu === kind ? null : kind;
    this.menuIndex = Math.min(Math.max(current, 0), Math.max(lines - 1, 0));
    this.changed();
  }

  closeMenu(): void { if (this.menu !== null) { this.menu = null; this.changed(); } }

  // ---- the human's choices: each one puts the page back to its first rows ---------------------------------------------------------

  private choose(next: Partial<View>): void {
    this.view = { ...this.view, ...next, limit: PAGE_SIZE };
    this.menu = null;
    // A filter or a brief chosen during a search asks again at once (the list stays until the answer is there).
    if (this.view.search !== "" && (next.filter !== undefined || next.brief !== undefined)) this.ask();
    this.changed();
  }

  setFilter(filter: FilterId): void { this.choose({ filter }); }
  setSort(sort: SortId): void { this.choose({ sort }); }
  setBrief(brief: string | null): void { this.choose({ brief }); }
  /** « Retirer le filtre »: the filter and the brief go; the list shows whole. */
  clearFilter(): void { this.choose({ filter: "all", brief: null }); }
  /**
   * The text of the search field changed. Nothing is asked at each key: the request leaves after a short silence. An empty text gives back the list as it was,
   * at once, and any answer still to come is ignored.
   */
  typeSearch(text: string): void {
    const typed = text.slice(0, SEARCH_MAX).trim();
    if (typed === this.view.search) return;
    this.cancelWait?.(); this.cancelWait = null;
    this.requests++; // an answer for the older text, still on its way, is ignored
    if (typed === "") return this.clearSearch();
    this.view = { ...this.view, search: typed, limit: PAGE_SIZE };
    this.cancelWait = this.later(SEARCH_AFTER_MS, () => { this.cancelWait = null; this.ask(); });
    this.changed();
  }

  /** « Effacer la recherche »: the plain list comes back, in the order it had. */
  clearSearch(): void {
    this.cancelWait?.(); this.cancelWait = null;
    this.requests++;
    this.answer = null; this.searchError = null;
    this.choose({ search: "" });
  }

  /** The request: only the newest one counts, an answer that comes after a more recent request is dropped. */
  private ask(): void {
    const host = this.shell.host;
    if (host === null || this.view.search === "") return;
    const mine = ++this.requests;
    const { search: text, filter, brief } = this.view;
    void this.read("issues.search", { host, text, filter, brief }).then((reply) => {
      if (mine !== this.requests) return;
      if ("data" in reply) { this.answer = { host, reply: reply.data as SearchReply }; this.searchError = null; }
      else this.searchError = reply.error.message;
      this.changed();
    }, (error) => {
      if (mine !== this.requests) return;
      this.searchError = failure(error);
      this.changed();
    });
  }

  /** « Afficher 20 tickets de plus »: the rows already shown stay where they are, the new ones come under them. */
  showMore(): void {
    this.view = { ...this.view, limit: this.view.limit + PAGE_SIZE };
    this.changed();
  }
}
