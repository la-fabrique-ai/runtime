// The Pilot's panel, at the right of the page: it opens and closes by the « Pilote » button and keeps its state from one page to the next. It says
// on which ticket it is open (« Ouvert sur T-36 », never that the Pilot reads it: nothing says so). Its conversation comes with a later piece.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";

export const PILOT_PANEL_PX = 340;

export function pilotPanel(ticket: string | null, onClose: () => void) {
  return v_flex().id("pilot-panel").flex_none().w(PILOT_PANEL_PX).h_full().p(20).gap(12).border_l_1().border_color(COLORS.lineSoft).bg(COLORS.menu)
    .child(h_flex().items_center().justify_between()
      .child(div().text_size(15).font_semibold().text_color(COLORS.text).child(WORDS.ticket.pilotPanel.title))
      .child(h_flex().id("pilot-panel-close").cursor_pointer().text_size(12).text_color(COLORS.faint).hover((style) => style.text_color(COLORS.muted)).on_click(() => onClose()).child(div().child(WORDS.ticket.pilotPanel.closed))))
    .children(ticket === null ? [] : [div().text_size(12).text_color(COLORS.muted).child(WORDS.ticket.pilotPanel.openOn(ticket))])
    .child(div().text_size(12.5).text_color(COLORS.faint).child(WORDS.ticket.pilotPanel.conversationLater));
}
