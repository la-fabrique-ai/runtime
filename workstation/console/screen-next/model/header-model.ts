// The header every page shares: the page's title, one line (the project and what the page counts), and the gestures of the page.
import { ageMs, ageWords } from "../state/since.ts";
import type { ShellStore } from "../store/shell-store.ts";
import type { BriefsModel } from "../briefs/page-model.ts";
import type { TicketsModel } from "../tickets/list-model.ts";
import type { NotebookModel } from "../notebook/page-model.ts";
import { WORDS } from "../words.ts";
import type { TeamPageModel } from "../team/page-model.ts";

export type HeaderTitle = "you" | "tickets" | "briefs" | "project" | "team" | "notebook" | "hosts";
export type HeaderModel = { title: HeaderTitle; summary: { kind: "reading"; project: string | null } | { kind: "none" } | { kind: "count"; project: string | null; count: number; held: number; unknown: number; oldestAge: string | null } | { kind: "tickets"; project: string | null; open: number; done: number; cancelled: number } | { kind: "briefs"; project: string | null; toSend: number | null; deposited: number | null } | { kind: "executors"; project: string | null; count: number } | { kind: "unreadable"; project: string | null } | { kind: "text"; text: string } };

/** `project`: the Project page is shown; `line` is the line it says under its title (null while it reads). */
export type ProjectHeader = { line: string | null; failed: boolean };

/** `hosts`: the Hosts page is shown; `line` is what it says under its title (null until the hosts are known). */
export type HostsHeader = { line: string | null };

export function headerModel(store: ShellStore, now: number, tickets?: TicketsModel, briefs?: BriefsModel, projectPage?: ProjectHeader, team?: TeamPageModel, notebook?: NotebookModel, hosts?: HostsHeader): HeaderModel {
  const host = store.host;
  if (hosts !== undefined) return { title: "hosts", summary: hosts.line === null ? { kind: "none" } : { kind: "text", text: hosts.line } };
  const project = store.projects.phase === "ready" ? store.projects.value.find((p) => p.host === host)?.name ?? null : null;
  if (projectPage !== undefined) {
    if (projectPage.failed) return { title: "project", summary: { kind: "unreadable", project } };
    return { title: "project", summary: projectPage.line === null ? { kind: "reading", project } : { kind: "text", text: projectPage.line } };
  }
  // The page « Carnet » says its open subjects, the observations that wait and the last consolidation (the latest date of the subjects it received).
  if (notebook !== undefined) {
    if (notebook.state === "reading") return { title: "notebook", summary: { kind: "reading", project } };
    if (notebook.state !== "ready") return { title: "notebook", summary: { kind: "unreadable", project } };
    const h = notebook.header;
    return { title: "notebook", summary: { kind: "text", text: WORDS.notebookPage.summary(h.subjects, h.pending, h.lastAge) } };
  }
  // The page « Équipe » counts the executors it shows (nothing is counted before the team is read).
  if (team !== undefined) {
    if (host === null) return { title: "team", summary: { kind: "none" } };
    return { title: "team", summary: team.phase === "ready" ? { kind: "executors", project, count: team.cards.length } : team.phase === "failed" ? { kind: "unreadable", project } : { kind: "reading", project } };
  }
  if (host === null) return { title: briefs !== undefined ? "briefs" : tickets === undefined ? "you" : "tickets", summary: { kind: "none" } };
  // The page « Briefs » counts what it read of this machine's folder and of the host (null while read: the line keeps its place).
  if (briefs !== undefined) return { title: "briefs", summary: { kind: "briefs", project, ...briefs.summary } };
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
