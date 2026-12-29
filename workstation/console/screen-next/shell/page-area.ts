// The page under the header. « À vous » is the only page of the new console for now; around it, the page says that the forge is being read,
// that the engine could not be read, or that no host is known (the first launch is still made in the old console).
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import type { PageModel } from "../model/page-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { shape } from "./skeleton.ts";
import { pilotPage, type PilotPageView } from "./pilot-page.ts";
import { ticketPage, type TicketView } from "./ticket-page.ts";
import { briefPage, type BriefPageView } from "./brief-page.ts";
import { briefsPage, type BriefsView } from "./briefs-page.ts";
import { notebookPage, type NotebookView } from "./notebook-page.ts";
import { teamPage, type TeamView } from "./team-page.ts";
import { ticketsPage, type TicketsView } from "./tickets-page.ts";
import { projectPage, type ProjectView } from "./project-page.ts";
import { hostsPage, type HostsView } from "./hosts-page.ts";
import { youPage, type YouView } from "./you-page.ts";

const line = (text: string, color: `#${string}`) => div().max_w(560).text_size(14).text_color(color).child(text);

export function pageArea(model: PageModel, you: Omit<YouView, "page">, ticket: TicketView | null, tickets: TicketsView | null, briefs: BriefsView | null = null, pilot: PilotPageView | null = null, brief: BriefPageView | null = null, project: ProjectView | null = null, team: TeamView | null = null, notebook: NotebookView | null = null, hosts: HostsView | null = null) {
  if (model.state === "ticket" && ticket !== null) return ticketPage(ticket);
  if (model.state === "tickets" && tickets !== null) return ticketsPage(tickets);
  if (model.state === "brief" && brief !== null) return briefPage(brief);
  if (model.state === "briefs" && briefs !== null) return briefsPage(briefs);
  if (model.state === "team" && team !== null) return teamPage(team);
  if (model.state === "notebook" && notebook !== null) return notebookPage(notebook);
  if (model.state === "pilot" && pilot !== null) return pilotPage(pilot);
  if (model.state === "project" && project !== null) return projectPage(project);
  if (model.state === "hosts" && hosts !== null) return hostsPage(hosts);
  if (model.state === "you") return youPage({ ...you, page: model });
  const body = (() => {
    switch (model.state) {
      case "ticket": case "tickets": case "briefs": case "team": case "notebook": case "pilot": case "brief": case "project": case "hosts": return [];
      case "reading": return [shape(480, 14), shape(320, 14)];
      case "no-host": return [line(WORDS.noHost, COLORS.muted)];
      case "engine-unreadable": return [line(WORDS.engineUnreadable, COLORS.warning), line(model.error, COLORS.faint)];
    }
  })();
  return v_flex().id("page-area").flex_1().min_h_0().overflow_y_scrollbar().p(24).gap(12).children(body);
}
