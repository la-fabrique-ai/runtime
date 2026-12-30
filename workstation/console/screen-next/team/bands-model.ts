// The view « Dépendances » of the page « Équipe » as data, with no Herdr: each ticket of the queue (`queue-model.ts`, reused as it is) in a band, the bands from top to bottom
// (0 « À vous », 1 running, 2 leaving next, 3 waiting for a ticket, 4 further), the order inside a band, the fold of the far bands past ten waiting tickets, the neighbours of a
// ticket, and the tickets a gesture of the human holds. Everything comes from the host's numbers and closed words (`dependsOn`, `priority`, `ticketState`), never from a title.
// « À vous »: every ticket whose closed state, given by the host, is « you » (review, pull request, a question, an approval, a launch, a pause, a problem): the forge has done its part. It stays there
// even when it waits for a ticket. For the depth of those that wait for it, it counts as it did in « leaving next » (band 2), so they stay in « waiting for a ticket ».
// « Running »: only a ticket an agent works on (the host's state running or replacement). The host gives « running » to any ticket that nothing else holds, so a ticket that is still
// being prepared (stage request to plan) with no executor on it (`working` empty) is not running: it is « further ». A ticket that waits for another ticket is never running.
// A ticket is one band lower than the lowest of those it waits for (among the tickets of the queue: a dependency done and satisfied is not one of them). A loop of
// dependencies (the forge refuses it when it is made) never stops the calculation: its tickets are said « further » and marked `loop`.
import type { IssueSummary } from "../../engine/contract.ts";
import { categoryOf, isOpen } from "../../../../shared/src/console-engine/ticket-category.ts";
import { stageOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import { urgency } from "../../../../shared/src/ticket/effective-priority.ts";
import { chainOf, queueOf, type Hold, type Pill } from "./queue-model.ts";

export const FOLD_ABOVE = 10;
export const BAND_KINDS = ["you", "running", "next", "waiting", "far"] as const;
export type BandKind = (typeof BAND_KINDS)[number];
/** The bands that fold, the lowest first. « À vous », running and « leaving next » always show. */
const FOLDABLE = [4, 3];
const LAST = BAND_KINDS.length - 1;
/** The stages before the first mission: an agent is on a ticket there only when `working` says so. */
const PREPARING = new Set(["request", "need", "spec", "plan", "ready"]);

export type BandedEntry = {
  key: string;
  number: number;
  title: string;
  priority: number;
  /** The band it is drawn in (0 to 4). */
  band: number;
  /** How many bands below the top it truly is (a chain of five goes to 6; `band` stops at 4). A ticket « À vous » is 0. */
  depth: number;
  /** The queue's group: « running » says its stage and who is on it, « waiting » what holds it. */
  group: "running" | "waiting";
  /** How many tickets wait behind it, directly or not (`chainOf`). */
  retains: number;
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
  const issueOf = new Map(all.map((i) => [i.key, i]));
  const pillOf = new Map(queue.entries.map((e) => [e.key, e.pill]));
  const pending = (key: string): boolean => (holders.get(key) ?? []).some((k) => k !== key);
  // Without an executor on it, a ticket still in preparation is not at work: the host's « running » is only what nothing else says.
  const idle = (key: string): boolean => {
    const issue = issueOf.get(key);
    const stage = issue === undefined ? null : stageOf(issue);
    return stage !== null && PREPARING.has(stage) && (issue?.working ?? []).length === 0 && issue?.pilot?.state !== "working" && pillOf.get(key) === "running";
  };
  const depths = new Map<string, number>();
  /** The depth the tickets that wait for `key` count from: « À vous » counts as « leaving next ». */
  const depthOf = (key: string): number => {
    const known = depths.get(key);
    if (known !== undefined) return known;
    let depth: number;
    if (loops.has(key)) depth = LAST;
    else if (pillOf.get(key) === "you") depth = 2;
    else if (group.get(key) === "running" && !pending(key)) depth = idle(key) ? LAST : 1;
    else {
      // A cycle ticket answers LAST without recursing, so this walk is over a DAG and ends.
      const held = holders.get(key) ?? [];
      depth = held.length === 0 ? (pillOf.get(key) === "unknown" ? LAST : 2) : Math.max(3, 1 + Math.max(...held.map(depthOf)));
    }
    depths.set(key, depth);
    return depth;
  };
  /** The band a ticket is drawn in: « À vous » is its own, whatever it waits for. */
  const bandOf = (key: string): number => (pillOf.get(key) === "you" ? 0 : depthOf(key));
  const retains = new Map(queue.entries.map((e) => [e.key, chainOf(e.key, open).length]));
  const order = new Map(queue.entries.map((e, i) => [e.key, i]));
  const byKey = new Map(queue.entries.map((e) => [e.key, e]));
  const rawBands = new Map<number, string[]>();
  for (const e of queue.entries) rawBands.set(bandOf(e.key), [...(rawBands.get(bandOf(e.key)) ?? []), e.key]);
  // Inside a band: priority, then the place of the first ticket it waits for in the band above, then number. The queue's order is already priority then number.
  const place = new Map<string, number>();
  const sorted = new Map<number, string[]>();
  for (const depth of [...rawBands.keys()].sort((a, b) => a - b)) {
    const keys = [...rawBands.get(depth)!].sort((a, b) => {
      // « À vous »: the one that holds the most first, then priority, then number.
      if (depth === 0) return retains.get(b)! - retains.get(a)! || urgency(byKey.get(a)!.priority) - urgency(byKey.get(b)!.priority) || order.get(a)! - order.get(b)!;
      const ea = byKey.get(a)!, eb = byKey.get(b)!;
      const above = (k: string): number => Math.min(...(holders.get(k) ?? []).filter((h) => bandOf(h) === depth - 1).map((h) => place.get(h)!), 1e9);
      return urgency(ea.priority) - urgency(eb.priority) || above(a) - above(b) || order.get(a)! - order.get(b)!;
    });
    keys.forEach((k, i) => place.set(k, i));
    sorted.set(depth, keys);
  }
  const keysOf = (band: number): string[] => (band < LAST ? sorted.get(band) ?? [] : [...sorted.keys()].filter((d) => d >= LAST).sort((a, b) => a - b).flatMap((d) => sorted.get(d)!));
  const sizes = BAND_KINDS.map((_, b) => b).map((b) => keysOf(b).length);
  let shown = sizes[2]! + sizes[3]! + sizes[4]!;
  const folds = new Set<number>();
  for (const b of FOLDABLE) if (shown > FOLD_ABOVE && sizes[b]! > 0) { folds.add(b); shown -= sizes[b]!; }
  const behind = new Set<string>();
  for (const e of queue.entries) if (e.pill === "you") for (const k of chainOf(e.key, open)) behind.add(k);
  const entries = new Map<string, BandedEntry>();
  for (const e of queue.entries) {
    entries.set(e.key, {
      key: e.key, number: e.number, title: e.title, priority: e.priority, band: Math.min(bandOf(e.key), LAST), depth: bandOf(e.key), retains: retains.get(e.key)!, group: e.group,
      waitsOn: (holders.get(e.key) ?? []).filter((k) => k !== e.key).sort((a, b) => order.get(a)! - order.get(b)!), waiters: [...(waiters.get(e.key) ?? [])].sort((a, b) => order.get(a)! - order.get(b)!),
      holds: e.holds, pill: e.pill, yellow: e.pill === "you", behindHuman: behind.has(e.key), loop: loops.has(e.key),
    });
  }
  const bands: Band[] = BAND_KINDS.map((_, i) => i).map((index) => ({ index, kind: BAND_KINDS[index]!, keys: keysOf(index), count: sizes[index]!, folded: folds.has(index) && !unfolded.has(index) }));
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
