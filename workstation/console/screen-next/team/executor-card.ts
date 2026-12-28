// The card of an executor, as data with no Herdr: its badge, what it is busy with (always what it does, never what it does not do), since when
// when the member carries a date, and the ticket a click opens. Every field comes from what the host says of the member (`team.list`); a date or
// a title the host does not give is left out, never made up. A state of a newer host that this table does not know reads as no state at all.
import type { IssueSummary, TeamMember } from "../../engine/contract.ts";
import { branchTicket, cutTitle, ticketKey } from "./branch-ticket.ts";

/** The badge: working, free, set aside, redone (and absent: the member is not there at all). */
export type Badge = "working" | "free" | "aside" | "redone" | "absent";

export type Doing =
  | { kind: "subtask"; mission: string; subtask: string; ticket: string; ticketTitle: string | null }
  | { kind: "ci"; repository: string; branch: string; ticket: string | null; subtask: string | null; ticketTitle: string | null }
  | { kind: "preparing" }
  | { kind: "prepare-failed" }
  | { kind: "rebuilding"; step: string | null }
  | { kind: "queued"; behind: string | null }
  | { kind: "aside"; state: "redo" | "redone" | "human"; reason: "lost-twice" | "lost-after-redo" }
  | { kind: "free"; prepared: { version: string | null; at: string } | null }
  | { kind: "absent" };

export type ExecutorCard = {
  name: string;
  badge: Badge;
  doing: Doing;
  /** The date the member carries for what it does, as the host wrote it; null when it carries none. */
  since: string | null;
  /** The ticket a click opens, null when there is none to open. */
  opens: string | null;
  pause?: NonNullable<TeamMember["pause"]>;
  stopping?: NonNullable<TeamMember["stopping"]>;
};

export const TITLE_MAX = 90;
/** The version a free executor was prepared with: the fingerprint, cut to its first seven characters. */
export const versionOf = (fingerprint: string | null): string | null => (fingerprint === null ? null : fingerprint.slice(0, 7));

type Titles = ReadonlyMap<string, string> | ((key: string) => string | undefined);
const titleOf = (titles: Titles, key: string | null): string | null => {
  if (key === null) return null;
  const title = typeof titles === "function" ? titles(key) : titles.get(key);
  return title === undefined ? null : cutTitle(title, TITLE_MAX);
};

/** The titles of the tickets of a list, by key. */
export const titlesOf = (issues: readonly Pick<IssueSummary, "key" | "title">[]): Map<string, string> => new Map(issues.map((i) => [i.key, i.title]));

export function cardOf(member: TeamMember, titles: Titles): ExecutorCard {
  const base = { name: member.name, ...(member.pause ? { pause: member.pause } : {}), ...(member.stopping ? { stopping: member.stopping } : {}) };
  const { aside, ci, rebuild, prepare, mission } = member;
  // An executor set aside may still hold a mission, a CI pass or a rebuild (a redo or redone one): it says what it does, under the aside badge.
  if (aside) {
    const badge = aside.state === "redone" ? "redone" : "aside";
    if (ci || rebuild || mission) {
      const busy = cardOf({ ...member, aside: undefined }, titles);
      return { ...busy, badge, since: busy.since ?? aside.since };
    }
    return { ...base, badge, doing: { kind: "aside", state: aside.state, reason: aside.reason }, since: aside.since, opens: null };
  }
  if (ci) {
    const from = branchTicket(ci.branch);
    return { ...base, badge: "working", doing: { kind: "ci", repository: ci.repository, branch: ci.branch, ticket: from?.ticket ?? null, subtask: from?.subtask ?? null, ticketTitle: titleOf(titles, from?.ticket ?? null) }, since: null, opens: from?.ticket ?? null };
  }
  if (rebuild) {
    return { ...base, badge: "working", doing: rebuild.state === "rebuilding" ? { kind: "rebuilding", step: rebuild.step } : { kind: "queued", behind: rebuild.behind }, since: rebuild.since, opens: null };
  }
  if (mission) {
    const ticket = ticketKey(mission.ticket);
    return { ...base, badge: "working", doing: { kind: "subtask", mission: mission.kind, subtask: mission.subtask, ticket: mission.ticket, ticketTitle: titleOf(titles, ticket) }, since: null, opens: ticket };
  }
  if (prepare?.state === "redo") return { ...base, badge: "working", doing: { kind: "preparing" }, since: prepare.at, opens: null };
  if (prepare?.state === "failed") return { ...base, badge: "aside", doing: { kind: "prepare-failed" }, since: prepare.at, opens: null };
  if (!member.present) return { ...base, badge: "absent", doing: { kind: "absent" }, since: null, opens: null };
  return { ...base, badge: "free", doing: { kind: "free", prepared: prepare?.state === "prepared" ? { version: versionOf(prepare.fingerprint), at: prepare.at } : null }, since: null, opens: null };
}

/** The executors of a team (the control is the Pilot's, not an executor), in the order the host gave them. */
export const cardsOf = (team: readonly TeamMember[], titles: Titles): ExecutorCard[] => team.filter((m) => m.kind !== "control").map((m) => cardOf(m, titles));
