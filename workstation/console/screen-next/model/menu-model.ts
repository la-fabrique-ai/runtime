// The project's menu: its entries, what each counts, and whether its page exists in the new console or opens the old one's.
import type { OldPage } from "../switch/old-target.ts";
import type { ShellStore } from "../store/shell-store.ts";
import { countOf, type CountView } from "./rail-model.ts";

export type PageKey = "you" | "tickets" | "team" | "ticket" | "briefs" | "pilot" | "project" | "notebook" | "hosts";
export type MenuIcon = "inbox" | "list" | "activity" | "book" | "document" | "compass" | "sliders";

/** `here`: a page of the new console. `old`: the page does not exist here yet; the entry opens that page of the old console and says so with a sign. */
export type MenuEntry =
  | { key: string; icon: MenuIcon; count: CountView | null; opens: { kind: "here"; page: PageKey }; selected: boolean; label?: string }
  | { key: string; icon: MenuIcon; count: CountView | null; opens: { kind: "old"; page: OldPage }; selected: false; label?: string };

const ENTRIES: { key: string; icon: MenuIcon; opens: { kind: "here"; page: PageKey } | { kind: "old"; page: OldPage } }[] = [
  { key: "you", icon: "inbox", opens: { kind: "here", page: "you" } },
  { key: "tickets", icon: "list", opens: { kind: "here", page: "tickets" } },
  { key: "team", icon: "activity", opens: { kind: "here", page: "team" } },
  { key: "notebook", icon: "book", opens: { kind: "here", page: "notebook" } },
  { key: "briefs", icon: "document", opens: { kind: "here", page: "briefs" } },
  { key: "pilot", icon: "compass", opens: { kind: "here", page: "pilot" } },
  { key: "project", icon: "sliders", opens: { kind: "here", page: "project" } },
];

/** The pages of the menu, in order: each has a sample state that shows it (workstation/tests/console-sample-states.test.ts). */
export const MENU_PAGE_KEYS: readonly string[] = ENTRIES.map((e) => e.key);

export type MenuModel = { project: string | null; entries: MenuEntry[] };

/** The notebook's count is the observations waiting for a consolidation (no « à lire »: nothing says it). Not known: no count at all. */
function notebookCount(store: ShellStore, host: string | null): CountView | null {
  if (host === null) return null;
  const read = store.notebook.get(host);
  if (read?.phase === "ready") return read.value === null || read.value === 0 ? null : { kind: "n", n: read.value, unknown: 0 };
  return read?.phase === "failed" ? null : { kind: "loading" };
}

export function menuModel(store: ShellStore, page: PageKey, lastTicket: string | null = null): MenuModel {
  const host = store.host;
  const project = store.projects.phase === "ready" ? store.projects.value.find((p) => p.host === host)?.name ?? null : null;
  // The ticket last opened on this host (T-171): a line under « Tickets » that opens the page of that ticket.
  const ticketEntry: MenuEntry[] = lastTicket === null ? [] : [{ key: "ticket", icon: "list", count: null, opens: { kind: "here", page: "ticket" }, selected: page === "ticket", label: lastTicket }];
  const entries = ENTRIES.map((entry): MenuEntry => {
      const count = entry.key === "you" ? (host === null ? null : countOf(store, host)) : entry.key === "notebook" ? notebookCount(store, host) : null;
      return entry.opens.kind === "here"
        ? { key: entry.key, icon: entry.icon, count, opens: entry.opens, selected: entry.opens.page === page }
        : { key: entry.key, icon: entry.icon, count, opens: entry.opens, selected: false };
    });
  const at = entries.findIndex((e) => e.key === "tickets");
  return { project, entries: [...entries.slice(0, at + 1), ...ticketEntry, ...entries.slice(at + 1)] };
}
