// The ticket and the sub-task a CI run's branch names. The branch is a text of the machine (an agent may have pushed any name): it is never
// interpreted, only matched against the one form forge gives its sub-task branches, `agent/T-<n>.<m>`. Any other name opens no ticket.
const FORM = /^agent\/(T-[1-9][0-9]{0,8})\.([1-9][0-9]{0,8})$/;

export type BranchTicket = { ticket: string; subtask: string };

export function branchTicket(branch: unknown): BranchTicket | null {
  if (typeof branch !== "string") return null;
  const found = branch.match(FORM);
  return found === null ? null : { ticket: found[1]!, subtask: `${found[1]}.${found[2]}` };
}

/** A ticket key the host gave for a mission (`T-12`, or a connector's `ABC-12`): only a plain key opens a ticket. */
const KEY = /^[A-Za-z][A-Za-z0-9]{0,15}-[0-9]{1,9}$/;
export const ticketKey = (value: unknown): string | null => (typeof value === "string" && KEY.test(value) ? value : null);

/** A title cut to `max` characters (a title is cleaned by the engine; the screen only cuts it, never in the middle of a character). */
export function cutTitle(title: string, max: number): string {
  const chars = Array.from(title);
  return chars.length <= max ? title : `${chars.slice(0, Math.max(0, max - 1)).join("").trimEnd()}…`;
}
