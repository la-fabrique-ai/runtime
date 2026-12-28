// What the page area holds. The first launch (no host) sends the human to the old console for now; a host that cannot be read is told on its
// page without emptying the rest (the rail keeps the other hosts, the column keeps what it read).
import { noRows, type YouRows } from "../you/rows.ts";
import { summarize, type ShellStore } from "../store/shell-store.ts";
import type { TicketStore } from "../store/ticket-store.ts";
import type { YouStore } from "../store/you-store.ts";
import type { TicketsStore } from "../store/tickets-store.ts";
import type { TicketsModel } from "../tickets/list-model.ts";
import type { BriefsStore } from "../store/briefs-store.ts";
import type { BriefsModel } from "../briefs/page-model.ts";
import type { BriefPageModel } from "../briefs/brief-page-model.ts";
import type { ProjectStore } from "../store/project-store.ts";
import type { ProjectModel } from "../project/types.ts";
import type { TeamPageStore } from "../store/team-page-store.ts";
import type { NotebookStore } from "../store/notebook-store.ts";
import type { NotebookModel } from "../notebook/page-model.ts";
import { teamPageModel, type TeamPageModel } from "../team/page-model.ts";
import type { HostsStore } from "../store/hosts-store.ts";
import type { HostsPageModel } from "../hosts/types.ts";

export type PageModel =
  | { state: "reading" }
  | { state: "no-host" }
  | { state: "engine-unreadable"; error: string }
  | { state: "ticket" }
  | { state: "tickets"; model: TicketsModel }
  | { state: "briefs"; model: BriefsModel }
  | { state: "team"; model: TeamPageModel }
  | { state: "notebook"; model: NotebookModel }
  | { state: "pilot" }
  | { state: "brief"; model: BriefPageModel }
  | { state: "project"; model: ProjectModel }
  | { state: "hosts"; model: HostsPageModel }
  | { state: "you"; reading: boolean; unreadable: string | null; stale: string | null; rows: YouRows; empty: boolean; unknown: number };

export function pageModel(store: ShellStore, you: YouStore, ticket?: TicketStore, tickets?: TicketsStore, now: number = Date.now(), briefs?: BriefsStore, pilotActive = false, brief?: BriefPageModel | null, project?: ProjectStore, team?: TeamPageStore, notebook?: NotebookStore, hosts?: HostsStore): PageModel {
  const { projects } = store;
  if (projects.phase === "loading") return { state: "reading" };
  if (projects.phase === "failed") return { state: "engine-unreadable", error: projects.error };
  // The page « Hôtes » comes before « no host »: with no host, it is the page the console opens (a sentence and two gestures), and the shell draws no menu then.
  if (hosts !== undefined && (hosts.active || projects.value.length === 0)) return { state: "hosts", model: hosts.model(now) };
  if (projects.value.length === 0) return { state: "no-host" };
  if (ticket !== undefined && ticket.open !== null) return { state: "ticket" };
  // The page of a deposited brief sits over the list of briefs it was opened from (« Retour » goes back to it).
  if (brief !== undefined && brief !== null) return { state: "brief", model: brief };
  if (tickets !== undefined && tickets.active) return { state: "tickets", model: tickets.model(now) };
  if (briefs !== undefined && briefs.active) return { state: "briefs", model: briefs.model() };
  if (pilotActive) return { state: "pilot" };
  if (project !== undefined && project.active) return { state: "project", model: project.model() };
  if (notebook !== undefined && notebook.active) return { state: "notebook", model: notebook.model() };
  if (team !== undefined && team.active) return { state: "team", model: teamPageModel(store, you, team) };
  const host = store.host;
  const issues = host === null ? undefined : store.issues.get(host);
  if (issues === undefined || issues.phase === "loading") return { state: "you", reading: true, unreadable: null, stale: null, rows: noRows, empty: false, unknown: 0 };
  if (issues.phase === "failed") return { state: "you", reading: false, unreadable: issues.error, stale: null, rows: noRows, empty: false, unknown: 0 };
  const rows = you.rows();
  return { state: "you", reading: false, unreadable: null, stale: issues.stale ? issues.error ?? "" : null, rows, empty: rows.asked.length + rows.held.length === 0, unknown: summarize(issues.value).unknown };
}
