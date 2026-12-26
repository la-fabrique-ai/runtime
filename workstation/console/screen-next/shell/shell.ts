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
  /** « Déposer un brief »: pressed, and whether a deposit is under way. */
  onBrief(): void;
  briefBusy: boolean;
  message: ShownMessage;
  onChoose(host: string): void;
  onHosts(): void;
  onMenu(entry: MenuEntry): void;
  onResize(size: { width: number; height: number }): void;
};

export function shell(view: ShellView) {
  const { widths } = view;
  return h_flex().id("next-shell").size_full().overflow_hidden().bg(COLORS.page).text_color(COLORS.text)
    .on_size_change((size) => view.onResize(size))
    .child(rail(view.rail, widths.railPx, { onChoose: view.onChoose, onHosts: view.onHosts }))
    .child(menu(view.menu, widths.menuPx, widths.menuIcons, { onOpen: view.onMenu }))
    .child(v_flex().flex_1().min_w_0().h_full()
      .children(view.page.state === "ticket" ? [] : [pageHeader(view.header, [button("brief-deposit", view.briefBusy ? WORDS.brief.picking : WORDS.brief.button, { disabled: view.briefBusy }, view.onBrief)], !widths.sideBeside)])
      .child(pageArea(view.page, view.you, view.ticket))
      .child(messageSlot(view.message)));
}
