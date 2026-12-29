// The shell: rail, menu, then the page column (header, page, the band of messages). One block of the layout; the window's width decides.
import { h_flex, v_flex } from "gpui-base";
import type { HeaderModel } from "../model/header-model.ts";
import type { MenuEntry, MenuModel } from "../model/menu-model.ts";
import type { PageModel } from "../model/page-model.ts";
import type { RailModel } from "../model/rail-model.ts";
import type { ShellWidths } from "../state/widths.ts";
import { COLORS } from "../theme.ts";
import { menu } from "./menu.ts";
import { messageSlot, type ShownMessage } from "./message-slot.ts";
import { button } from "./button.ts";
import { pageArea } from "./page-area.ts";
import type { TicketView } from "./ticket-page.ts";
import type { PilotPageView } from "./pilot-page.ts";
import type { ProjectView } from "./project-page.ts";
import type { HostsView } from "./hosts-page.ts";
import type { TeamView } from "./team-page.ts";
import type { TicketsView } from "./tickets-page.ts";
import type { BriefsView } from "./briefs-page.ts";
import { consolidateGesture, type NotebookView } from "./notebook-page.ts";
import type { BriefPageView } from "./brief-page.ts";
import type { YouView } from "./you-page.ts";
import { WORDS } from "../words.ts";
import { pageHeader } from "./page-header.ts";
import { rail } from "./rail.ts";

export type ShellView = {
  widths: ShellWidths;
  rail: RailModel;
  menu: MenuModel;
  header: HeaderModel;
  page: PageModel;
  /** What « À vous » draws besides its page model (the column, the gestures, the naming of a brief). */
  you: Omit<YouView, "page">;
  /** The page of a ticket, when one is open (its own header replaces the shell's). */
  ticket: TicketView | null;
  /** The page « Tickets », when it is the page shown. */
  tickets: TicketsView | null;
  /** The page « Briefs », when it is the page shown. */
  briefs?: BriefsView | null;
  /** The page « Pilote », when it is the page shown (its own header replaces the shell's). */
  pilot?: PilotPageView | null;
  /** The page of a deposited brief, when one is open (its own header replaces the shell's). */
  brief?: BriefPageView | null;
  /** The Project page, when it is the page shown. */
  project: ProjectView | null;
  /** The Hosts page, when it is the page shown (T-210.3). */
  hosts?: HostsView | null;
  /** « Ouvrir forge project dans un terminal »: the button at the head of the Project page. */
  onProjectTerminal(): void;
  /** The page « Équipe », when it is the page shown. */
  team?: TeamView | null;
  /** The page « Carnet », when it is the page shown. */
  notebook?: NotebookView | null;
  /** « Déposer un brief »: pressed, and whether a deposit is under way. */
  onBrief(): void;
  briefBusy: boolean;
  message: ShownMessage;
  onChoose(host: string): void;
  onHosts(): void;
  onMenu(entry: MenuEntry): void;
  onResize(size: { width: number; height: number }): void;
};

/** The buttons at the right of the header: « Pilote » and « Nouveau ticket » on the page « Tickets », « Consolider maintenant » on « Carnet », « Déposer un brief » on « À vous ». */
function headerGestures(view: ShellView) {
  const t = view.tickets;
  if (view.page.state === "tickets" && t !== null) {
    return [
      button("tickets-pilot", WORDS.tickets.pilot, { primary: t.pilot !== null, title: WORDS.tickets.pilotTitle }, t.handlers.onPilot),
      button("tickets-new", WORDS.tickets.newTicket, { primary: true, title: WORDS.tickets.newTicketTitle }, t.handlers.onNew),
    ];
  }
  // « Briefs » has its own deposit (the list's block « Sur ce poste »): « Déposer un brief » is not offered on it, only the Pilot's panel is.
  if (view.page.state === "briefs") {
    const b = view.briefs ?? null;
    return b === null ? [] : [button("briefs-pilot", WORDS.briefs.pilot, { primary: b.pilot !== null, title: WORDS.briefs.pilotTitle }, b.handlers.onPilot)];
  }
  if (view.page.state === "project") return [button("project-terminal", WORDS.projectPage.openTerminal, { title: WORDS.projectPage.openTerminalTitle, disabled: view.project?.model.command == null }, view.onProjectTerminal)];
  if (view.page.state === "hosts") return view.hosts == null || view.page.model.none ? [] : [button("hosts-add", WORDS.hostsPage.add, { primary: true, title: WORDS.hostsPage.addTitle }, view.hosts.handlers.onAddToggle)];
  // « Équipe » only reads: it has no gesture.
  if (view.page.state === "notebook") return [consolidateGesture(view.notebook ?? null)];
  if (view.page.state === "team") return [];
  return [button("brief-deposit", view.briefBusy ? WORDS.brief.picking : WORDS.brief.button, { disabled: view.briefBusy }, view.onBrief)];
}

export function shell(view: ShellView) {
  const { widths } = view;
  const withoutHost = view.page.state === "hosts" && view.page.model.none;
  return h_flex().id("next-shell").size_full().overflow_hidden().bg(COLORS.page).text_color(COLORS.text)
    .on_size_change((size) => view.onResize(size))
    .child(rail(view.rail, widths.railPx, { onChoose: view.onChoose, onHosts: view.onHosts }))
    // With no host there is no project: the page with no host has no menu and no header (the first launch).
    .children(withoutHost ? [] : [menu(view.menu, widths.menuPx, widths.menuIcons, { onOpen: view.onMenu })])
    .child(v_flex().flex_1().min_w_0().h_full()
      .children(view.page.state === "ticket" || view.page.state === "pilot" || view.page.state === "brief" || withoutHost ? [] : [pageHeader(view.header, headerGestures(view), !widths.sideBeside)])
      .child(pageArea(view.page, view.you, view.ticket, view.tickets, view.briefs ?? null, view.pilot ?? null, view.brief ?? null, view.project, view.team ?? null, view.notebook ?? null, view.hosts ?? null))
      .child(messageSlot(view.message)));
}
