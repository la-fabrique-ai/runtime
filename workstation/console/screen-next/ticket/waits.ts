// What the ticket waits for from other tickets, as the host does it. One line per awaited ticket (which one, its step and the count of its sub-tasks, as the
// list gives them), how far it is awaited (its merge, or its QA when the host decided to start from its branch: `startsFrom`), the cross to stop waiting
// and « Attendre un autre ticket » only when the host accepts them, and a sentence that says which is the furthest only when the order of the steps
// decides it (the order of `shared/src/ticket/stage-state.ts`, kept in `stages.ts`; no time threshold, no « green CI »: the host does not give a CI).
// Nothing an agent wrote reaches a word here: a title is carried apart as data. What the host cannot do (a threshold per line, a branch lent to one line
// among several, a change of the waits of a launched ticket) is not drawn.
import { stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import { ageMs, ageWords } from "../state/since.ts";
import { WORDS } from "../words.ts";
import { canWait } from "./plus.ts";
import { stageOf, STAGE_ORDER } from "./stages.ts";

export type WaitRow = {
  key: string;
  /** The title the list gives the awaited ticket (data); null when the list does not hold it. */
  title: string | null;
  /** « en développement · 2 sous-tâches sur 3 »: the host's step and the list's count; only what the list says. */
  where: string;
  satisfied: boolean;
  cancelled: boolean;
  /** « sa fusion » or « sa QA réussie, et partir de sa branche »: what the host does, not a choice. */
  until: "merge" | "qa";
  /** The ticket that lends its branch: the one the host starts this ticket from. */
  lends: boolean;
  /** The awaited ticket asks something of the human itself (its state `you`). */
  asksYou: boolean;
  /** « Le plus loin » / « Encore loin »: only when the order of the steps decides. */
  rank: "furthest" | "far" | null;
  /** The cross: only when the host accepts to stop this wait. */
  canStop: boolean;
  /** The sentence under the line that lends its branch. */
  implication: string | null;
};
export type ChainView = {
  state: "on" | "off" | "unknown";
  by: string | null;
  /** The option acts only on a ticket that waits for one ticket: said when it is on or off. */
  line: string;
  /** What the host offers now (`ticket.chain`): the screen offers it; else the command that sets it is said. */
  offer: { on: boolean } | null;
  command: string;
};
export type WaitsModel = {
  rows: WaitRow[];
  unsatisfied: number;
  /** The pill: the host's state word (« Attend 2 tickets »); null when the host does not say the ticket waits. */
  pill: string | null;
  /** « prêt depuis hier »: only when the host dates the state. */
  since: string | null;
  /** What the host does: « part de la branche de T-41 dès sa QA » or « attend la fusion de tous ». */
  does: string;
  /** « Le plus loin aujourd’hui : T-41. », or null when the order does not decide. */
  furthest: string | null;
  chain: ChainView | null;
  /** « Attendre un autre ticket »: only when the host accepts a new wait. */
  canAdd: boolean;
};

const CLOSED = new Set(["done", "cancelled"]);

/** The host accepts to stop or to add a wait on a ticket that is not launched (its wait is read before its start), and, whatever the step, on a wait for a cancelled ticket (the human's exception). */
function accepts(summary: IssueSummary, detail: IssueDetail | undefined, cancelledAny: boolean): { add: boolean; stop: (cancelled: boolean) => boolean } {
  const open = !CLOSED.has(stageOf(summary) ?? "");
  const offered = detail?.mission?.gestures;
  const free = canWait(summary);
  // « Attendre un autre ticket »: the list of the gestures names the cancel only for an open ticket; a ticket not launched, or one that waits for a cancelled ticket.
  const add = open && offered?.cancel === true && (free || cancelledAny);
  return { add, stop: (cancelled) => open && (free || cancelled) };
}

function chainOf(summary: IssueSummary, detail: IssueDetail | undefined): ChainView | null {
  const g = detail?.mission?.gestures?.chain;
  const set = detail?.mission?.chain;
  const state = g !== undefined ? (g.on ? "off" : "on") : set !== undefined ? "on" : "unknown";
  const command = WORDS.follow.waits.chainCommand(summary.key);
  return { state, by: set?.by ?? null, offer: g === undefined ? null : { on: g.on }, command, line: WORDS.follow.waits.chain[state] };
}

export function waitsOf(summary: IssueSummary | undefined, detail: IssueDetail | undefined, list: readonly IssueSummary[], now: number): WaitsModel | null {
  const waits = summary?.dependsOn ?? [];
  if (summary === undefined || waits.length === 0 || CLOSED.has(stageOf(summary) ?? "")) return null;
  const byKey = new Map(list.map((t) => [t.key, t]));
  const w = WORDS.follow.waits;
  const lent = summary.startsFrom;
  const chain = chainOf(summary, detail);
  const cancelledOf = (key: string): boolean => (((s) => (s === undefined ? null : stageOf(s)))(byKey.get(key))) === "cancelled" || waits.find((d) => d.key === key)?.status === WORDS.stage.cancelled;
  const ok = accepts(summary, detail, waits.some((d) => !d.satisfied && cancelledOf(d.key)));
  const order = (key: string): number => { const s = byKey.get(key); const at = s === undefined ? null : stageOf(s); return at === null ? -1 : STAGE_ORDER.indexOf(at); };
  const pending = waits.filter((d) => !d.satisfied && !cancelledOf(d.key));
  // The furthest is told only when two or more are awaited and one step is strictly ahead of all the others.
  const ranks = pending.map((d) => order(d.key));
  const best = Math.max(...ranks, -1);
  const decides = pending.length >= 2 && ranks.every((r) => r >= 0) && ranks.filter((r) => r === best).length === 1;
  const furthestKey = decides ? pending[ranks.indexOf(best)]!.key : null;
  const rows: WaitRow[] = waits.map((d) => {
    const listed = byKey.get(d.key);
    const stage = listed === undefined ? null : stageOf(listed);
    const counts = listed?.subtasks;
    const total = counts === undefined ? 0 : counts.ready + counts.inDev + counts.done;
    const parts = [stage === null ? d.status : w.stageOf(WORDS.stage[stage] ?? stage, stage), ...(total > 0 ? [w.subtasksOf(counts!.done, total)] : [])];
    const lends = lent === d.key;
    const cancelled = cancelledOf(d.key);
    return {
      key: d.key, title: listed?.title ?? null, where: parts.join(" · "), satisfied: d.satisfied, cancelled, until: lends ? "qa" : "merge", lends,
      asksYou: (listed !== undefined && stateOf(listed).state === "you"), canStop: !d.satisfied && ok.stop(cancelled),
      rank: furthestKey === null || d.satisfied || cancelled ? null : d.key === furthestKey ? "furthest" : "far",
      implication: lends ? (chain?.state === "on" ? w.lendsOn(d.key) : chain?.state === "off" ? w.lendsOff(d.key) : w.lendsUnknown(d.key)) : null,
    };
  });
  const open = pending.length + waits.filter((d) => !d.satisfied && cancelledOf(d.key)).length;
  const first = pending[0]?.key;
  const does = open === 0 ? w.allMerged
    : lent !== undefined ? (chain?.state === "on" ? w.startsFromQa(lent) : chain?.state === "off" ? w.startsFromDelivery(lent) : w.startsFromUnknown(lent))
      : waits.length === 1 && first !== undefined ? w.waitsMergeOne(first) : w.waitsMergeAll;
  const state = stateOf(summary).state;
  const word = state === "waiting" ? WORDS.ticket.state.waiting : undefined;
  const age = ageMs(stateOf(summary).since, now);
  return {
    rows, unsatisfied: open, pill: typeof word === "function" ? word(open) : null,
    since: state === "waiting" && age !== null ? WORDS.follow.head.since(ageWords(age)) : null,
    does, furthest: furthestKey === null ? null : w.furthest(furthestKey), chain, canAdd: ok.add,
  };
}
