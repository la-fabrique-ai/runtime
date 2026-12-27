// The header every page shares: the page's title, one line (the project and what the page counts), and the gestures of the page.
import { ageMs, ageWords } from "../state/since.ts";
import type { ShellStore } from "../store/shell-store.ts";
import type { TicketsModel } from "../tickets/list-model.ts";

export type HeaderTitle = "you" | "tickets";
export type HeaderModel = { title: HeaderTitle; summary: { kind: "reading"; project: string | null } | { kind: "none" } | { kind: "count"; project: string | null; count: number; held: number; unknown: number; oldestAge: string | null } | { kind: "tickets"; project: string | null; open: number; done: number; cancelled: number } | { kind: "unreadable"; project: string | null } };

export function headerModel(store: ShellStore, now: number, tickets?: TicketsModel): HeaderModel {
  const host = store.host;
  const project = store.projects.phase === "ready" ? store.projects.value.find((p) => p.host === host)?.name ?? null : null;
  if (host === null) return { title: tickets === undefined ? "you" : "tickets", summary: { kind: "none" } };
  // The page « Tickets » counts the whole project's list, which it reads itself.
  if (tickets !== undefined) {
    if (tickets.phase === "failed") return { title: "tickets", summary: { kind: "unreadable", project } };
    return { title: "tickets", summary: tickets.summary === null ? { kind: "reading", project } : { kind: "tickets", project, ...tickets.summary } };
  }
  const you = store.you.get(host);
  if (you?.phase === "ready") {
    const age = ageMs(you.value.oldest, now);
    return { title: "you", summary: { kind: "count", project, count: you.value.count, held: you.value.held, unknown: you.value.unknown, oldestAge: age === null ? null : ageWords(age) } };
  }
  if (you?.phase === "failed") return { title: "you", summary: { kind: "unreadable", project } };
  return { title: "you", summary: { kind: "reading", project } };
}
