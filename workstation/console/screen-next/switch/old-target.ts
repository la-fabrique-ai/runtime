// What the new console may ask the old one to open, written to the shared key `OPEN_OLD` just before the switch. A closed list: a page of
// the old console, or a ticket by its host alias and key. Never a text an agent wrote: the old console ignores any other value.
export const OLD_PAGES = ["pilot", "issues", "team", "notebook", "briefs", "project"] as const;
export type OldPage = (typeof OLD_PAGES)[number];
export type OldTarget = { page: OldPage } | { host: string; ticket: string };

const ALIAS = /^[A-Za-z0-9._-]{1,64}$/;
const TICKET = /^T-\d{1,6}$/;

export function parseOldTarget(value: unknown): OldTarget | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  if (keys.length === 1 && typeof v.page === "string") return OLD_PAGES.find((page) => page === v.page) === undefined ? null : { page: v.page as OldPage };
  if (keys.length === 2 && typeof v.host === "string" && typeof v.ticket === "string") return ALIAS.test(v.host) && TICKET.test(v.ticket) ? { host: v.host, ticket: v.ticket } : null;
  return null;
}
