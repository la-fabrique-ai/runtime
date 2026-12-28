// What the page of a deposited brief decides from the tickets that cite it (T-197): the options a card can tick, the ticket « Ouvrir la préparation du suivant » opens, the
// preparation that still waits for its spec, and the versions the tickets come from. The engine hands the screen the result and the screen uses the same functions on a
// refreshed list, so the two agree. Pure: values in, values out; nothing is read.
import { stageOf, type Stated } from "./ticket-state.ts";

/** The three options of a ticket, as the host names them (`OPTION_NAMES`, shared/src/ticket/model.ts). */
export const PAGE_OPTIONS = ["approve-spec", "approve-plan", "launch"] as const;
export type PageOption = (typeof PAGE_OPTIONS)[number];

/** What of a ticket of the brief these rules read. `options`: null when the host does not say them (an older host). */
export type PageTicket = Stated & {
  key: string;
  status: string;
  options: readonly string[] | null;
  /** The phase of the preparation of a ticket prepared on a screen (`preparing` of the list), null when never opened or launched. */
  preparing: string | null;
  /** Whether the host offers `ticket.prepare` on it now (its `actions`); null when the ticket was not read. */
  canPrepare: boolean | null;
  /** The version of the brief the ticket was made from, null when the host does not say it. */
  version: number | null;
  /** The ticket has an open change of its brief. */
  changingBrief: boolean;
};

/** A ticket takes an option only before its launch: status `todo` or `spec` (the host refuses `ticket.option` otherwise). */
export const takesOptions = (t: Pick<PageTicket, "status" | "preparing">): boolean => (t.status === "todo" || t.status === "spec") && t.preparing !== "launched";

const numberOf = (key: string): number => {
  const found = /(\d{1,9})$/.exec(key);
  return found === null ? Number.POSITIVE_INFINITY : Number(found[1]);
};
const byNumber = <T extends { key: string }>(list: readonly T[]): T[] => [...list].sort((a, b) => numberOf(a.key) - numberOf(b.key) || (a.key < b.key ? -1 : 1));

export type OptionState = "all" | "some" | "none";
export type OptionsCard =
  /** `unknown`: the host does not say the options of the tickets (an older host): nothing is ticked on a guess. */
  | { state: "unknown" }
  /** `none`: the brief has no ticket. `launched`: it has some, none can take an option any more. */
  | { state: "empty"; why: "none" | "launched" }
  | { state: "ready"; tickets: string[]; apart: string[]; options: Record<PageOption, { state: OptionState; on: string[]; off: string[] }> };

/**
 * The options card: the tickets that can still take an option (`tickets`), the others said apart, and for each option which of them have it (`on`) and which do not
 * (`off`). A box is « all » when every one of them has it, « some » when only some do, « none » otherwise. A ticket whose options are not known makes the whole card unknown.
 */
export function optionsCard(tickets: readonly PageTicket[]): OptionsCard {
  if (tickets.length === 0) return { state: "empty", why: "none" };
  if (tickets.some((t) => t.options === null && takesOptions(t))) return { state: "unknown" };
  const open = byNumber(tickets.filter(takesOptions));
  if (open.length === 0) return { state: "empty", why: "launched" };
  const options = {} as Record<PageOption, { state: OptionState; on: string[]; off: string[] }>;
  for (const option of PAGE_OPTIONS) {
    const on = open.filter((t) => t.options!.includes(option)).map((t) => t.key);
    const off = open.filter((t) => !t.options!.includes(option)).map((t) => t.key);
    options[option] = { state: off.length === 0 ? "all" : on.length === 0 ? "none" : "some", on, off };
  }
  return { state: "ready", tickets: open.map((t) => t.key), apart: byNumber(tickets.filter((t) => !takesOptions(t))).map((t) => t.key), options };
}

/** The phases of a preparation that has not given its spec yet. */
export const NO_SPEC_YET = ["interview", "spec-writing"] as const;

/** The tickets of the brief whose preparation has not given its spec (`interview`, `spec-writing`), whoever opened it: the host does not say who did. */
export const waitingForSpec = (tickets: readonly PageTicket[]): string[] => byNumber(tickets.filter((t) => t.preparing !== null && (NO_SPEC_YET as readonly string[]).includes(t.preparing))).map((t) => t.key);

export type NextToPrepare =
  /** The ticket the button opens. */
  | { state: "ready"; key: string }
  /** The button stays, off, because this ticket's preparation has not given its spec. */
  | { state: "waiting"; key: string }
  /** No ticket of the brief is at « demande » with an offer: the button is not shown. */
  | { state: "none" };

/**
 * « Ouvrir la préparation du suivant »: the lowest number at the stage « demande » that the host offers to prepare; off while any ticket of the brief waits for its spec.
 * A ticket the host did not say it offers (`canPrepare` null) is not chosen.
 */
export function nextToPrepare(tickets: readonly PageTicket[]): NextToPrepare {
  const candidate = byNumber(tickets.filter((t) => stageOf(t) === "request" && t.canPrepare === true))[0];
  if (candidate === undefined) return { state: "none" };
  const waiting = waitingForSpec(tickets)[0];
  return waiting === undefined ? { state: "ready", key: candidate.key } : { state: "waiting", key: waiting };
}

export type VersionsCard = {
  /** The brief's current version on the host; null when the host does not give it. */
  current: number | null;
  /** The tickets made from another version than the current one, by version (the lowest first); a ticket with no version said is `unknown`. */
  older: { version: number; tickets: { key: string; changingBrief: boolean }[] }[];
  unknown: string[];
};

/** The versions the tickets come from, when they differ from the current one. Nothing is guessed: a ticket whose version the host does not say is listed as unknown. */
export function versionsCard(current: number | null, tickets: readonly PageTicket[]): VersionsCard {
  const byVersion = new Map<number, { key: string; changingBrief: boolean }[]>();
  const unknown: string[] = [];
  for (const t of byNumber(tickets)) {
    if (t.version === null) { unknown.push(t.key); continue; }
    if (current !== null && t.version === current) continue;
    byVersion.set(t.version, [...(byVersion.get(t.version) ?? []), { key: t.key, changingBrief: t.changingBrief }]);
  }
  return { current, older: [...byVersion].sort(([a], [b]) => a - b).map(([version, list]) => ({ version, tickets: list })), unknown };
}

/**
 * The version of an entry a ticket comes from: the highest version among its links to the entry's files (a link is `<set>/<path>`, the path the entry's name or inside it).
 * A link without a version (laid before the numbers) says nothing; no link with one: null.
 */
export function entryVersion(set: string, entry: string, links: readonly { path: string; version?: number }[]): number | null {
  let found: number | null = null;
  for (const link of links) {
    if (link.path !== `${set}/${entry}` && !link.path.startsWith(`${set}/${entry}/`)) continue;
    if (typeof link.version === "number" && Number.isSafeInteger(link.version) && link.version >= 0 && (found === null || link.version > found)) found = link.version;
  }
  return found;
}
