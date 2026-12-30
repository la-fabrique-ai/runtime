// The view « Dépendances » of the page « Équipe » as data, with no Herdr (no banner: the band « À vous » says the gesture and the count on each card): the bands of `bands-model.ts` (their order kept from one read to the next), a card per ticket with what it says
// and what it lights. There is no line drawn between cards: a held card carries the key of the ticket it waits for, and the neighbours of the hovered card are lit, so a line never
// seems to join two tickets it does not join. A title is data, only cut; a key the host gave that is not a plain key (`ticketKey`) is never said and never opens anything.
import type { ShellStore } from "../store/shell-store.ts";
import type { TeamPageStore } from "../store/team-page-store.ts";
import { valueOf } from "../state/loadable.ts";
import type { Tone } from "../theme.ts";
import { WORDS } from "../words.ts";
import { bandsOf, neighboursOf, type BandedEntry } from "./bands-model.ts";
import { cutTitle, ticketKey } from "./branch-ticket.ts";
import { lineOf } from "./queue-list.ts";

const q = WORDS.team.queue;
const d = WORDS.team.deps;
export const CARD_TITLE_MAX = 60;
/** At most this many small bars for the sub-tasks of a card: more are scaled down. */
export const SEGMENTS_MAX = 14;
const PRIORITY_TONES: Record<number, Tone> = { 1: "alert", 2: "held", 4: "neutral" };

export type Segment = "done" | "dev" | "todo";
export type Role = "self" | "waitsOn" | "waiter";

export type DepsCard = {
  key: string;
  /** The key that opens its page; null when the key is not a plain one. */
  openKey: string | null;
  title: string;
  priority: { word: string; tone: Tone } | null;
  segments: Segment[];
  /** Where it stands, or what holds it, in words. */
  line: string;
  /** The first ticket it waits for (a plain key only), and how many others come after. */
  waitsFor: { key: string; more: number } | null;
  /** Held by another ticket or retained: its edge is dashed. */
  dashed: boolean;
  /** It waits for a gesture of the human. */
  yellow: boolean;
  /** « À vous » only: the gesture asked (the closed word of the page « À vous ») and how many tickets wait behind it; null on the other bands. */
  ask: { verb: string; retains: number; text: string } | null;
  /** It is behind a ticket that waits for the human. */
  behindHuman: boolean;
  loop: boolean;
  /** The plain keys of the tickets it waits for and of those that wait for it. */
  neighbours: string[];
  /** What the hovered card makes of this one. */
  role: Role | null;
};

export type DepsBand = { index: number; name: string; count: number; folded: boolean; foldLine: string; cards: DepsCard[] };

export type DepsViewModel =
  | { phase: "reading" }
  | { phase: "failed"; error: string }
  | { phase: "ready"; stale: string | null; bands: DepsBand[]; empty: boolean };

/** The sub-tasks as small bars: done, in progress, to come (a cancelled one is not shown), at most `SEGMENTS_MAX`, each state keeping at least one bar when it has any. */
export function segmentsOf(counts: { ready: number; inDev: number; done: number } | undefined): Segment[] {
  if (counts === undefined) return [];
  const parts: [Segment, number][] = [["done", counts.done], ["dev", counts.inDev], ["todo", counts.ready]];
  const total = parts.reduce((sum, [, n]) => sum + Math.max(0, n), 0);
  if (total <= 0) return [];
  const scale = total > SEGMENTS_MAX ? SEGMENTS_MAX / total : 1;
  const out: Segment[] = [];
  for (const [kind, n] of parts) for (let i = 0; i < (n > 0 ? Math.max(1, Math.floor(n * scale)) : 0); i++) out.push(kind);
  return out.slice(0, SEGMENTS_MAX);
}

export function depsViewModel(store: ShellStore, team: TeamPageStore, now: number): DepsViewModel {
  const host = store.host;
  const read = host === null ? undefined : store.issues.get(host);
  if (host === null || read === undefined || read.phase === "loading") return { phase: "reading" };
  if (read.phase === "failed") return { phase: "failed", error: read.error };
  const issues = valueOf(read) ?? [];
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const model = bandsOf(issues, team.unfolded);
  const shown = team.orderBands(host, model.bands.map((b) => b.keys));
  const plain = (keys: readonly string[]): string[] => keys.flatMap((k) => (ticketKey(k) === null ? [] : [k]));
  const lit = team.hovered === null ? null : neighboursOf(model, team.hovered);
  const askOf = (entry: BandedEntry): DepsCard["ask"] => {
    const human = entry.band === 0 ? entry.holds.find((h) => h.kind === "human") : undefined;
    return human === undefined || human.kind !== "human" ? null : { verb: human.verb, retains: entry.retains, text: d.ask(human.verb, entry.retains) };
  };
  const card = (entry: BandedEntry): DepsCard => {
    const issue = byKey.get(entry.key);
    // A hold on a ticket whose key is not a plain key is not said: the line is made of the others.
    const holds = entry.holds.filter((h) => h.kind !== "ticket" || ticketKey(h.key) !== null);
    const waits = plain(entry.waitsOn);
    const word = q.priorityWord(entry.priority);
    return {
      key: entry.key, openKey: ticketKey(entry.key), title: cutTitle(entry.title, CARD_TITLE_MAX),
      priority: word === undefined ? null : { word, tone: PRIORITY_TONES[entry.priority]! },
      segments: segmentsOf(issue?.subtasks),
      line: lineOf({ group: entry.group, holds }, issue, now),
      waitsFor: waits.length === 0 ? null : { key: waits[0]!, more: waits.length - 1 },
      dashed: entry.pill === "held", yellow: entry.yellow, ask: askOf(entry), behindHuman: entry.behindHuman, loop: entry.loop,
      neighbours: plain([...entry.waitsOn, ...entry.waiters]),
      role: lit === null || team.hovered === null ? null : entry.key === team.hovered ? "self" : lit.waitsOn.includes(entry.key) ? "waitsOn" : lit.waiters.includes(entry.key) ? "waiter" : null,
    };
  };
  const bands: DepsBand[] = model.bands.map((band, i) => {
    const keys = shown[i]!.filter((k) => model.entries.has(k));
    return {
      index: band.index, name: d.bands[band.index]!, count: band.count, folded: band.folded, foldLine: d.fold[band.index]?.(band.count) ?? "",
      cards: band.folded ? [] : keys.map((k) => card(model.entries.get(k)!)),
    };
  });
  return { phase: "ready", stale: read.stale ? read.error ?? "" : null, bands, empty: model.empty };
}
