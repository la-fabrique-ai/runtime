// The list « Par priorité » of the page « Équipe » as data, with no Herdr: the rows of the queue model (`queue-model.ts`, the order is its own), each with the line that says
// what holds it, its pills and whether it is dashed (held) or yellow (waits for the human), and the one banner. Everything said comes from the host's closed words and numbers;
// a title or a status of a dependency is data, only cut. Nothing here presents « prochain » as an order of departure: it is where the line stands.
import type { IssueSummary } from "../../engine/contract.ts";
import { stageOf, stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import type { ShellStore } from "../store/shell-store.ts";
import type { TeamPageStore } from "../store/team-page-store.ts";
import { valueOf } from "../state/loadable.ts";
import { ageMs, ageWords } from "../state/since.ts";
import type { Tone } from "../theme.ts";
import { WORDS } from "../words.ts";
import { cutTitle } from "./branch-ticket.ts";
import { queueOf, type Hold, type QueueEntry } from "./queue-model.ts";

const q = WORDS.team.queue;
const STATUS_MAX = 24;
const PILL_TONES: Record<string, Tone> = { running: "validate", you: "held", held: "neutral", next: "merge", waiting: "neutral" };
const PRIORITY_TONES: Record<number, Tone> = { 1: "alert", 2: "held", 4: "neutral" };

export type QueueRow = {
  key: string;
  rank: number;
  number: number;
  group: "running" | "waiting";
  title: string;
  priority: { word: string; tone: Tone } | null;
  /** What holds it or where it stands, in words (empty when the host gives nothing). */
  line: string;
  pill: { text: string; tone: Tone } | null;
  /** Held by another ticket (or retained): the row is dashed. */
  dashed: boolean;
  /** Waits for the human: the row is yellow. */
  yellow: boolean;
};

export type QueueBanner = { key: string; verb: string; count: number; text: string };

export type QueueListModel =
  | { phase: "reading" }
  | { phase: "failed"; error: string }
  | { phase: "ready"; stale: string | null; rows: QueueRow[]; banner: QueueBanner | null; empty: boolean };

/** The word of the ticket's stage, as the list of tickets says it; null when the stage is unknown to the console or the ticket is finished (as in the list). */
export function stageWord(issue: IssueSummary | undefined): string | null {
  const stage = issue === undefined ? null : stageOf(issue);
  return stage === null || stage === "done" || stage === "cancelled" ? null : WORDS.stage[stage] ?? null;
}

export function lineOf(entry: Pick<QueueEntry, "group" | "holds">, issue: IssueSummary | undefined, now: number): string {
  if (entry.group === "running") {
    const counts = issue?.subtasks;
    const total = counts ? counts.ready + counts.inDev + counts.done : 0;
    const names = [...new Set((issue?.working ?? []).map((w) => w.executor).filter((x): x is string => typeof x === "string" && x !== ""))];
    // No executor on it is a fact of the read (`working` empty or absent), said without a cause: the host gives none.
    // An entry of `working` without a known name means someone works on it: nothing is said, nothing guessed.
    const working = (issue?.working ?? []).length > 0;
    const who = issue === undefined ? null : names.length > 0 ? q.on(names.map((n) => cutTitle(n, 24)).join(", ")) : working ? null : q.noExecutor;
    return [stageWord(issue), total > 0 ? WORDS.context.subtasks(counts!.done, total) : null, who].filter((x) => x !== null).join(" · ");
  }
  const reason = issue === undefined ? undefined : stateOf(issue).reason;
  const part = (hold: Hold): string => {
    switch (hold.kind) {
      case "ticket": return q.heldBy(hold.key, cutTitle(hold.status, STATUS_MAX));
      case "human": {
        const age = ageMs(issue === undefined ? undefined : stateOf(issue).since, now);
        const said = entry.holds.some((h) => h.kind === "ticket") ? q.askedYou(hold.verb) : q.byYou(hold.verb);
        return age === null ? said : `${said} · ${WORDS.since(ageWords(age))}`;
      }
      case "executor":
        if (reason?.code === "mirror") return q.mirror;
        if (reason?.code === "executor-paused" && reason.id !== undefined) return q.paused(cutTitle(reason.id, 24));
        return q.free;
    }
  };
  // A ticket that waits for the human says its stage once, first.
  return [entry.holds.some((h) => h.kind === "human") ? stageWord(issue) : null, ...entry.holds.map(part)].filter((x) => x !== null).join(" · ");
}

export function queueListModel(store: ShellStore, team: TeamPageStore, now: number): QueueListModel {
  const host = store.host;
  const read = host === null ? undefined : store.issues.get(host);
  if (host === null || read === undefined || read.phase === "loading") return { phase: "reading" };
  if (read.phase === "failed") return { phase: "failed", error: read.error };
  const issues = valueOf(read) ?? [];
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const model = queueOf(issues);
  const keys = team.orderQueue(host, model.entries.map((e) => ({ key: e.key, priority: e.priority, group: e.group })));
  const entries = new Map(model.entries.map((e) => [e.key, e]));
  const rows: QueueRow[] = keys.map((key, index) => {
    const entry = entries.get(key)!;
    const word = q.priorityWord(entry.priority);
    const pill = entry.pill === "unknown" ? null : { text: q.pills[entry.pill]!, tone: PILL_TONES[entry.pill]! };
    return {
      key, rank: index + 1, number: entry.number, group: entry.group, title: entry.title,
      priority: word === undefined ? null : { word, tone: PRIORITY_TONES[entry.priority]! },
      line: lineOf(entry, byKey.get(key), now), pill, dashed: entry.pill === "held", yellow: entry.pill === "you",
    };
  });
  const b = model.banner;
  const banner = b === null ? null : { key: b.key, verb: b.verb, count: b.count, text: q.banner(b.key, b.verb, b.count) };
  return { phase: "ready", stale: read.stale ? read.error ?? "" : null, rows, banner, empty: rows.length === 0 };
}
