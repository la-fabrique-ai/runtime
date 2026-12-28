// The view « Dépendances » of the page « Équipe » as data, with no Herdr: each ticket of the queue (`queue-model.ts`, reused as it is) in a band, the bands from top to bottom
// (0 running, 1 leaving next, 2 waiting for a ticket, 3 further), the order inside a band, the fold of the far bands past ten waiting tickets, the neighbours of a ticket, and
// the tickets a gesture of the human holds. Everything comes from the host's numbers and closed words (`dependsOn`, `priority`, `ticketState`), never from a title.
// A ticket is one band lower than the lowest of those it waits for (among the tickets of the queue: a dependency done and satisfied is not one of them). A loop of
// dependencies (the forge refuses it when it is made) never stops the calculation: its tickets are said « further » and marked `loop`.
import type { IssueSummary } from "../../engine/contract.ts";
import { categoryOf, isOpen } from "../../../../shared/src/console-engine/ticket-category.ts";
import { urgency } from "../../../../shared/src/ticket/effective-priority.ts";
import { chainOf, queueOf, type Hold, type Pill } from "./queue-model.ts";

export const FOLD_ABOVE = 10;
export const BAND_KINDS = ["running", "next", "waiting", "far"] as const;
export type BandKind = (typeof BAND_KINDS)[number];
/** The bands that fold, the lowest first. Running and « leaving next » always show. */
const FOLDABLE = [3, 2];

export type BandedEntry = {
  key: string;
  number: number;
  title: string;
  priority: number;
  /** The band it is drawn in (0 to 3). */
  band: number;
  /** How many bands below the top it truly is (a chain of five goes to 5; `band` stops at 3). */
  depth: number;
  /** The tickets of the queue it waits for, in the queue's order. */
  waitsOn: string[];
  /** The tickets of the queue that wait for it. */
  waiters: string[];
  holds: Hold[];
  pill: Pill;
  /** It waits for a gesture of the human. */
  yellow: boolean;
  /** It is behind a ticket that waits for the human, directly or not. */
  behindHuman: boolean;
  /** It is in a loop of dependencies (malformed). */
  loop: boolean;
};

export type Band = { index: number; kind: BandKind; keys: string[]; count: number; folded: boolean };
export type BandsModel = { bands: Band[]; entries: Map<string, BandedEntry>; loops: string[]; empty: boolean };

/** The key of the tickets that sit on a cycle of `holders` (a ticket that can reach itself). */
function cycleOf(holders: ReadonlyMap<string, string[]>): Set<string> {
  const cycle = new Set<string>();
  for (const start of holders.keys()) {
    const seen = new Set<string>();
    const stack = [...(holders.get(start) ?? [])];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (next === start) { cycle.add(start); break; }
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(...(holders.get(next) ?? []));
    }
  }
  return cycle;
}

/** `unfolded` are the bands the human opened on this page: they are not kept from one opening to the next. */
export function bandsOf(all: readonly IssueSummary[], unfolded: ReadonlySet<number> = new Set()): BandsModel {
  const queue = queueOf(all);
  const open = all.filter((i) => isOpen(categoryOf(i)));
  const inQueue = new Set(queue.entries.map((e) => e.key));
  const holders = new Map<string, string[]>();
  const waiters = new Map<string, string[]>();
  for (const e of queue.entries) {
    const held = e.holds.flatMap((h) => (h.kind === "ticket" && inQueue.has(h.key) ? [h.key] : []));
    holders.set(e.key, held);
    for (const h of held) if (h !== e.key) waiters.set(h, [...(waiters.get(h) ?? []), e.key]);
  }
  const loops = cycleOf(holders);
  const group = new Map(queue.entries.map((e) => [e.key, e.group]));
  const depths = new Map<string, number>();
  const depthOf = (key: string): number => {
    const known = depths.get(key);
    if (known !== undefined) return known;
    let depth: number;
    if (group.get(key) === "running") depth = 0;
    else if (loops.has(key)) depth = 3;
    else {
      // A cycle ticket answers 3 without recursing, so this walk is over a DAG and ends.
      const held = holders.get(key) ?? [];
      depth = held.length === 0 ? 1 : Math.max(2, 1 + Math.max(...held.map(depthOf)));
    }
    depths.set(key, depth);
    return depth;
  };
  const order = new Map(queue.entries.map((e, i) => [e.key, i]));
  const byKey = new Map(queue.entries.map((e) => [e.key, e]));
  const rawBands = new Map<number, string[]>();
  for (const e of queue.entries) rawBands.set(depthOf(e.key), [...(rawBands.get(depthOf(e.key)) ?? []), e.key]);
  // Inside a band: priority, then the place of the first ticket it waits for in the band above, then number. The queue's order is already priority then number.
  const place = new Map<string, number>();
  const sorted = new Map<number, string[]>();
  for (const depth of [...rawBands.keys()].sort((a, b) => a - b)) {
    const keys = [...rawBands.get(depth)!].sort((a, b) => {
      const ea = byKey.get(a)!, eb = byKey.get(b)!;
      const above = (k: string): number => Math.min(...(holders.get(k) ?? []).filter((h) => depthOf(h) === depth - 1).map((h) => place.get(h)!), Infinity);
      return urgency(ea.priority) - urgency(eb.priority) || above(a) - above(b) || order.get(a)! - order.get(b)!;
    });
    keys.forEach((k, i) => place.set(k, i));
    sorted.set(depth, keys);
  }
  const keysOf = (band: number): string[] => (band < 3 ? sorted.get(band) ?? [] : [...sorted.keys()].filter((d) => d >= 3).sort((a, b) => a - b).flatMap((d) => sorted.get(d)!));
  const sizes = [0, 1, 2, 3].map((b) => keysOf(b).length);
  let shown = sizes[1]! + sizes[2]! + sizes[3]!;
  const folds = new Set<number>();
  for (const b of FOLDABLE) if (shown > FOLD_ABOVE && sizes[b]! > 0) { folds.add(b); shown -= sizes[b]!; }
  const behind = new Set<string>();
  for (const e of queue.entries) if (e.pill === "you") for (const k of chainOf(e.key, open)) behind.add(k);
  const entries = new Map<string, BandedEntry>();
  for (const e of queue.entries) {
    entries.set(e.key, {
      key: e.key, number: e.number, title: e.title, priority: e.priority, band: Math.min(depthOf(e.key), 3), depth: depthOf(e.key),
      waitsOn: (holders.get(e.key) ?? []).filter((k) => k !== e.key).sort((a, b) => order.get(a)! - order.get(b)!), waiters: [...(waiters.get(e.key) ?? [])].sort((a, b) => order.get(a)! - order.get(b)!),
      holds: e.holds, pill: e.pill, yellow: e.pill === "you", behindHuman: behind.has(e.key), loop: loops.has(e.key),
    });
  }
  const bands: Band[] = [0, 1, 2, 3].map((index) => ({ index, kind: BAND_KINDS[index]!, keys: keysOf(index), count: sizes[index]!, folded: folds.has(index) && !unfolded.has(index) }));
  return { bands, entries, loops: [...loops].sort((a, b) => order.get(a)! - order.get(b)!), empty: queue.empty };
}

/** The neighbours a hover or a click lights: what the ticket waits for and what waits for it, directly (never further), none for a key that is not in the model. */
export function neighboursOf(model: BandsModel, key: string): { waitsOn: string[]; waiters: string[] } {
  const entry = model.entries.get(key);
  return entry === undefined ? { waitsOn: [], waiters: [] } : { waitsOn: entry.waitsOn, waiters: entry.waiters };
}

/** Opening or closing a folded band is the page's state: a new set, the old one is left as it was. */
export function toggleUnfolded(unfolded: ReadonlySet<number>, band: number): Set<number> {
  const next = new Set(unfolded);
  if (!next.delete(band)) next.add(band);
  return next;
}
