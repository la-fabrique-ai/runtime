// The rows of « À vous »: one per ticket whose computed state is « à vous », in two groups (what the forge asks, what the human holds),
// the oldest first the first time they are shown, and in the order already shown afterwards (a new row is added after the others of its group).
// What a row says comes from the reason code and from numbers; a title or a context sentence is shown as data and decides nothing.
import type { IssueDetail, IssueSummary } from "../../engine/contract.ts";
import { stageOf, stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import { type Loadable } from "../state/loadable.ts";
import { ageMs, ageWords } from "../state/since.ts";
import { keepOrder } from "../state/stable-order.ts";
import type { Tone } from "../theme.ts";
import { WORDS } from "../words.ts";
import { gesturesFor, versionOf, type Gesture } from "./gestures.ts";
import { reasonInfo, type Group } from "./reasons.ts";
import type { IconName } from "../icon-names.ts";

export const LONG_WAIT_MS = 3 * 24 * 3_600_000;
const CONTEXT_MAX = 220;

export type ContextState = { kind: "reading" } | { kind: "empty" } | { kind: "text"; text: string };
export type YouRow = {
  id: string;
  host: string;
  key: string;
  title: string;
  verb: string;
  tone: Tone;
  icon: IconName;
  known: boolean;
  group: Group;
  stage: string | null;
  /** « depuis 3 h », or « depuis : inconnu » when the host gave no date. */
  since: string;
  long: boolean;
  context: ContextState;
  gestures: Gesture[];
  /** The plan version the gestures done here name; null when the detail does not say. */
  version: number | null;
  /** The host's mark « screen not looked at » (T-232); false without it, and on a host that does not give it. */
  screenUnseen: boolean;
};
export type YouRows = { asked: YouRow[]; held: YouRow[]; order: { asked: string[]; held: string[] } };

export const rowId = (host: string, key: string): string => `${host}/${key}`;
export const isYou = (issue: IssueSummary): boolean => stateOf(issue).state === "you";

/** One line of data, short: whitespace folded, cut at a fixed length (the engine already cleaned it). */
function short(text: string): string {
  const folded = text.replace(/\s+/g, " ").trim();
  return folded.length > CONTEXT_MAX ? `${folded.slice(0, CONTEXT_MAX - 1)}…` : folded;
}

/** The sentence under a title: the engine's own text for a question or a version note, else numbers. Never decides anything. */
export function contextOf(code: string | undefined, issue: IssueSummary, detail: IssueDetail): string | null {
  const mission = detail.mission;
  const question = mission?.questions.find((q) => q.answer === undefined)?.text;
  if ((code === "question" || code === "answer") && question) return short(question);
  if (code === "answer") {
    const request = mission?.development?.requests.find((r) => r.answer === undefined)?.text;
    if (request) return short(request);
  }
  if (code === "spec-approval" && mission?.spec) return [WORDS.context.version(mission.spec.version), mission.spec.note ? short(mission.spec.note) : ""].filter(Boolean).join(" · ");
  if ((code === "split-approval" || code === "launch" || code === "change") && mission?.plan) {
    const parts: string[] = [];
    if (typeof mission.plan.version === "number") parts.push(WORDS.context.version(mission.plan.version));
    if (mission.plan.tickets.length > 0) parts.push(WORDS.context.items(mission.plan.tickets.length));
    return parts.length > 0 ? parts.join(" · ") : null;
  }
  if (code === "merge") {
    const open = (mission?.pullRequests ?? []).filter((pr) => pr.state === "open").length;
    if (open > 0) return WORDS.context.openPulls(open);
  }
  const counts = issue.subtasks;
  const total = counts ? counts.ready + counts.inDev + counts.done : 0;
  if (total > 0) return WORDS.context.subtasks(counts!.done, total);
  return null;
}

function contextState(code: string | undefined, issue: IssueSummary, detail: Loadable<IssueDetail> | undefined): ContextState {
  if (detail === undefined) return { kind: "empty" };
  if (detail.phase === "loading") return { kind: "reading" };
  if (detail.phase === "failed") return { kind: "empty" };
  const text = contextOf(code, issue, detail.value);
  return text === null ? { kind: "empty" } : { kind: "text", text };
}

function rowOf(issue: IssueSummary, detail: Loadable<IssueDetail> | undefined, now: number): YouRow {
  const host = issue.host ?? "";
  const view = stateOf(issue);
  const { info, known } = reasonInfo(view.reason);
  const read = detail?.phase === "ready" ? detail.value : undefined;
  const age = ageMs(view.since, now);
  return {
    id: rowId(host, issue.key), host, key: issue.key, title: issue.title, verb: info.verb, tone: info.tone, icon: info.icon, known, group: info.group,
    stage: stageOf(issue),
    since: age === null ? WORDS.sinceUnknown : WORDS.since(ageWords(age)),
    long: age !== null && age >= LONG_WAIT_MS,
    context: contextState(view.reason?.code, issue, detail),
    gestures: gesturesFor(info, read, view.reason?.code),
    version: versionOf(read),
    screenUnseen: issue.screenUnseen === true,
  };
}

/** The oldest first; a ticket with no date after the dated ones, in the order the host gave them. */
function byAge(issues: IssueSummary[]): IssueSummary[] {
  const dated = (issue: IssueSummary): number => { const since = stateOf(issue).since; const at = since ? Date.parse(since) : NaN; return Number.isNaN(at) ? Infinity : at; };
  return issues.map((issue, index) => ({ issue, index })).sort((a, b) => dated(a.issue) - dated(b.issue) || a.index - b.index).map(({ issue }) => issue);
}

export function buildRows(issues: IssueSummary[], details: ReadonlyMap<string, Loadable<IssueDetail>>, now: number, shown: { asked: string[]; held: string[] }): YouRows {
  const rows = byAge(issues.filter(isYou)).map((issue) => rowOf(issue, details.get(rowId(issue.host ?? "", issue.key)), now));
  const order = (group: Group): { rows: YouRow[]; ids: string[] } => {
    const mine = rows.filter((row) => row.group === group);
    const ids = keepOrder(shown[group], mine.map((row) => row.id));
    const byId = new Map(mine.map((row) => [row.id, row]));
    return { rows: ids.map((id) => byId.get(id)!), ids };
  };
  const asked = order("asked"), held = order("held");
  return { asked: asked.rows, held: held.rows, order: { asked: asked.ids, held: held.ids } };
}

export const noRows: YouRows = { asked: [], held: [], order: { asked: [], held: [] } };
