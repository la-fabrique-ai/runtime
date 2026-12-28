// The page « Briefs » as data, with no Herdr: from what the engine read of the folder of this machine (`briefs.local`) and of the host (`briefs.deposited`), the tab, the
// sort, the search's answer and the boxes ticked, the blocks and the tabs in their order, each with its state. Blocks and tabs are ordered lists (`BLOCKS`, `TABS`): the
// « Brouillons » block and its tab of another brief are added to them, nothing else of the page is redone. A title, a file name and a ticket's title are data: only numbers,
// dates, the engine's closed words and the order decide a filter, a count or a place (tests/console-next-briefs-page.test.ts).
import type { BriefSearchReply, BriefsLocal, BriefTicketRef, DepositedBrief, LocalBrief } from "../../engine/contract.ts";
import type { BriefSummary } from "../../../../shared/src/console-engine/brief-summary.ts";
import { keepOrder } from "../state/stable-order.ts";
import type { Loadable } from "../state/loadable.ts";

export type TabId = "all" | "toSend" | "awaits" | "running" | "done" | "none";
/** The tabs in their order; a tab of drafts is added here (and to `SHOWS`) when drafts exist. */
export const TABS: readonly TabId[] = ["all", "toSend", "awaits", "running", "done", "none"];
export type BlockId = "local" | "deposited";
/** The blocks in the order of « Tous »: the posted drafts will come first, then this machine's folder against the host, then the briefs the host holds. */
export const BLOCKS: readonly BlockId[] = ["local", "deposited"];
/** Which blocks a tab shows: « À envoyer » is the block of this machine, the four others are the briefs of the host, « Tous » is both. */
export const SHOWS: Record<TabId, readonly BlockId[]> = {
  all: BLOCKS, toSend: ["local"], awaits: ["deposited"], running: ["deposited"], done: ["deposited"], none: ["deposited"],
};
export type SortId = "recent" | "name";
export const SORTS: readonly SortId[] = ["recent", "name"];
/** The longest search the page sends (the engine bounds it too). */
export const SEARCH_MAX = 80;

export type View = { tab: TabId; sort: SortId; search: string };
export const START: View = { tab: "all", sort: "recent", search: "" };

/** What the page said of a brief it sent: sent, or not, and why (the engine's reason, cleaned). */
export type SendResult = { name: string; ok: boolean; text: string };
export type Deposited = { entries: DepositedBrief[]; sets: string[]; failed: string[] };

export type LocalRow = {
  name: string;
  kind: "file" | "folder";
  files: number;
  title: string;
  state: LocalBrief["state"];
  /** The version of the brief this machine last saw at the host (null: none). */
  seen: number | null;
  why: NonNullable<LocalBrief["why"]> | null;
  /** A link or a name a set does not take: shown, never sent. */
  problem: NonNullable<LocalBrief["problem"]> | null;
  /** new and modified entries can be ticked; a brief the host holds a newer version of cannot. */
  selectable: boolean;
  checked: boolean;
  /** Of a modified entry: the tickets it would retain (null: the host's tickets could not be read; empty: none). */
  retains: BriefTicketRef[] | null;
};

export type LocalBlock =
  | { kind: "reading" }
  | { kind: "no-folder"; how: string }
  | { kind: "folder-missing"; why: "absent" | "link" | "not-a-folder" }
  | { kind: "host-outdated" }
  | { kind: "too-big"; bound: "files" | "file" | "set"; limit: number }
  | { kind: "failed"; error: string }
  | { kind: "ready"; folder: string; set: string; rows: LocalRow[]; current: number; stale: string | null; selected: number };

export type DepositedRow = {
  key: string;
  set: string;
  name: string;
  kind: "file" | "folder";
  files: number;
  title: string;
  version: number | null;
  summary: BriefSummary;
};

export type DepositedBlock =
  | { kind: "reading" }
  | { kind: "failed"; error: string }
  | { kind: "ready"; rows: DepositedRow[]; stale: string | null; /** The host holds more than one set: the name of the set is shown. */ multiSets: boolean; /** Sets that could not be read. */ failedSets: number; /** No date from the host: the order falls back on the last ticket. */ undated: boolean; total: number };

export type BriefsModel = {
  view: View;
  /** The tabs in order, each with its count (null while what it counts is read). */
  tabs: { id: TabId; count: number | null }[];
  /** The blocks the tab shows, in order. */
  shown: BlockId[];
  local: LocalBlock;
  deposited: DepositedBlock;
  /** The header's two numbers (null while read). */
  summary: { toSend: number | null; deposited: number | null };
  /** The search's answer is on screen. */
  searching: boolean;
  /** What the last send said, brief by brief. */
  sent: SendResult[];
  sending: boolean;
  /** The order the rows have now, for the next drawing. */
  order: { key: string; local: string[]; deposited: string[] };
};

export const NOTHING_ORDER: BriefsModel["order"] = { key: "", local: [], deposited: [] };

export type Input = {
  local: Loadable<BriefsLocal> | undefined;
  deposited: Loadable<Deposited> | undefined;
  view: View;
  answer: BriefSearchReply | null;
  /** The boxes the human chose by name; a name that is not there is ticked when it is new, and never otherwise. */
  chosen: ReadonlyMap<string, boolean>;
  sent: SendResult[];
  sending: boolean;
  order: BriefsModel["order"];
  host: string | null;
};

/** « À envoyer » counts what a click could send (new or modified); a brief the host is ahead of stays in the block, uncounted. */
const toSendOf = (rows: readonly LocalRow[]): number => rows.filter((r) => r.selectable).length;
const byName = (a: string, b: string): number => a.localeCompare(b, "fr");

function localBlock(read: Loadable<BriefsLocal> | undefined, chosen: ReadonlyMap<string, boolean>): { block: LocalBlock; all: LocalRow[] } {
  const none = (block: LocalBlock) => ({ block, all: [] as LocalRow[] });
  if (read === undefined || read.phase === "loading") return none({ kind: "reading" });
  if (read.phase === "failed") return none({ kind: "failed", error: read.error });
  const value = read.value;
  switch (value.status) {
    case "no-folder": return none({ kind: "no-folder", how: value.how });
    case "folder-missing": return none({ kind: "folder-missing", why: value.why });
    case "host-outdated": return none({ kind: "host-outdated" });
    case "too-big": return none({ kind: "too-big", bound: value.bound, limit: value.limit });
    case "ok": break;
  }
  const all = value.entries.map((e): LocalRow => {
    const selectable = (e.state === "new" || e.state === "modified") && e.problem === undefined;
    // A new brief is ticked at first (the maquette); a modified one never is, since a push of it holds tickets back.
    const checked = selectable && (chosen.get(e.name) ?? e.state === "new");
    return { name: e.name, kind: e.kind, files: e.files, title: e.title, state: e.state, seen: e.seen, why: e.why ?? null, problem: e.problem ?? null, selectable, checked, retains: e.retains ?? null };
  });
  return { block: { kind: "ready", folder: value.folder, set: value.set, rows: all, current: value.current, stale: read.stale ? read.error ?? "" : null, selected: 0 }, all };
}

/** The date of a brief when every brief of the host has one; else the number of its last ticket (the briefs with none last). */
function newestFirst(rows: DepositedRow[], dates: Map<string, number | undefined>, undated: boolean): DepositedRow[] {
  const at = (r: DepositedRow): number => (undated ? r.summary.lastTicket ?? -1 : dates.get(r.key) ?? -1);
  return [...rows].sort((a, b) => at(b) - at(a) || byName(a.name, b.name));
}

export function briefsModel(input: Input): BriefsModel {
  const { view, answer } = input;
  const found = view.search !== "" && answer !== null ? answer : null;
  const { block: localRead, all: localAll } = localBlock(input.local, input.chosen);

  const depRead = input.deposited;
  const depAll: DepositedBrief[] = depRead?.phase === "ready" ? depRead.value.entries : [];
  const dates = new Map(depAll.map((e) => [e.key, e.modified]));
  const undated = depAll.some((e) => e.modified === undefined);
  const depRows: DepositedRow[] = depAll.map((e) => ({ key: e.key, set: e.set, name: e.name, kind: e.kind, files: e.files, title: e.title, version: e.version, summary: e.summary }));

  // The search keeps what it found, in its order (relevance); without one the sort decides.
  const localPlace = found === null ? null : new Map(found.local.map((n, i) => [n, i]));
  const depPlace = found === null ? null : new Map(found.deposited.map((k, i) => [k, i]));
  const localKept = localPlace === null ? localAll : localAll.filter((r) => localPlace.has(r.name));
  const depKept = depPlace === null ? depRows : depRows.filter((r) => depPlace.has(r.key));

  // Counts of the tabs: over what the search found (or the whole when none), null while what they count is read.
  const localReading = localRead.kind === "reading", depReading = depRead === undefined || depRead.phase === "loading";
  const count = (id: TabId): number | null => {
    const fromDep = (category: string): number | null => (depReading ? null : depKept.filter((r) => r.summary.category === category).length);
    switch (id) {
      case "toSend": return localReading ? null : toSendOf(localKept);
      case "all": return localReading || depReading ? null : toSendOf(localKept) + depKept.length;
      default: return fromDep(id);
    }
  };

  // The rows of the tab, ordered.
  const tab = view.tab;
  const depForTab = tab === "all" ? depKept : tab === "toSend" ? [] : depKept.filter((r) => r.summary.category === tab);
  const orderKey = JSON.stringify([input.host, tab, view.sort, view.search, found?.text ?? null]);
  let localOrdered: LocalRow[], depOrdered: DepositedRow[];
  if (found !== null) {
    localOrdered = [...localKept].sort((a, b) => localPlace!.get(a.name)! - localPlace!.get(b.name)!);
    depOrdered = [...depForTab].sort((a, b) => depPlace!.get(a.key)! - depPlace!.get(b.key)!);
  } else {
    localOrdered = view.sort === "name" ? [...localKept].sort((a, b) => byName(a.name, b.name)) : localKept;
    depOrdered = view.sort === "name" ? [...depForTab].sort((a, b) => byName(a.name, b.name)) : newestFirst(depForTab, dates, undated);
  }
  // What is on screen keeps its place while the view does not change: a row that arrives goes after the others, one that leaves is dropped.
  const same = input.order.key === orderKey;
  const localNames = same ? keepOrder(input.order.local, localOrdered.map((r) => r.name)) : localOrdered.map((r) => r.name);
  const depKeys = same ? keepOrder(input.order.deposited, depOrdered.map((r) => r.key)) : depOrdered.map((r) => r.key);
  const localBy = new Map(localOrdered.map((r) => [r.name, r])), depBy = new Map(depOrdered.map((r) => [r.key, r]));
  const localRows = localNames.map((n) => localBy.get(n)!);
  const depShown = depKeys.map((k) => depBy.get(k)!);

  const local: LocalBlock = localRead.kind === "ready" ? { ...localRead, rows: localRows, selected: localRows.filter((r) => r.checked).length } : localRead;
  let deposited: DepositedBlock;
  if (depRead === undefined || depRead.phase === "loading") deposited = { kind: "reading" };
  else if (depRead.phase === "failed") deposited = { kind: "failed", error: depRead.error };
  else deposited = { kind: "ready", rows: depShown, stale: depRead.stale ? depRead.error ?? "" : null, multiSets: depRead.value.sets.length > 1, failedSets: depRead.value.failed.length, undated: undated && depAll.length > 0, total: depAll.length };

  return {
    view,
    tabs: TABS.map((id) => ({ id, count: count(id) })),
    shown: [...SHOWS[tab]],
    local, deposited,
    summary: { toSend: localReading ? null : toSendOf(localAll), deposited: depReading ? null : depAll.length },
    searching: found !== null,
    sent: input.sent, sending: input.sending,
    order: { key: orderKey, local: localNames, deposited: depKeys },
  };
}
