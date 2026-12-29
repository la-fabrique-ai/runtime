// The header of a ticket's page: the pills above the title, the title, its line, and the buttons on the right (« Pilote », « Plus », and a third
// for the gesture of the stage). Under 1200 px the buttons stay in their place and the line folds under the title; nothing moves when the data arrive,
// since the pills, the title and the line have a height of their own and a grey shape holds each one while the list is read.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { HeaderView } from "../ticket/header.ts";
import type { ShellWidths } from "../state/widths.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { icon } from "./icon.ts";
import { mainButton, type MainBinding } from "./main-button.ts";
import { shape } from "./skeleton.ts";
import { inlineText } from "./inline-text.ts";

export type TicketHeaderHandlers = {
  onPriority(): void; onPilot(): void; onPlus(): void; onWatch(): void; onFixes(): void; onOldConsole(): void; onBack(): void;
  /** The main button: its menu and its gestures. */
  main: MainBinding;
};
export type TicketHeaderState = { pilotOpen: boolean; plusOpen: boolean; priorityOpen: boolean; busy: string | null; plusReading: boolean; back: string };

const pill = (text: string, fg: `#${string}`, bg: `#${string}`) => h_flex().flex_none().h(22).px(8).rounded(6).items_center().text_size(12).font_semibold().text_color(fg).bg(bg).child(text);

function pills(view: HeaderView, state: TicketHeaderState, handlers: TicketHeaderHandlers) {
  const out = [];
  if (view.stage !== null) out.push(pill(view.stage.text, COLORS.text, COLORS.shape));
  if (view.state !== null) out.push(pill(view.state.text, TONES[view.state.tone].fg, TONES[view.state.tone].bg));
  if (view.priorityWord !== null) {
    out.push(h_flex().id("ticket-priority").flex_none().h(22).px(8).gap(4).rounded(6).items_center().cursor_pointer().border_1().border_color(COLORS.line)
      .text_size(12).text_color(COLORS.text).hover((style) => style.bg(COLORS.card)).tooltip(WORDS.ticket.priorityTitle).on_click(() => handlers.onPriority())
      .child(div().child(state.busy === "priority" ? WORDS.ticket.priorityBusy : view.priorityWord)).child(icon("chevron-down", 10, COLORS.muted)));
  }
  return out;
}

/** The line under the title: the number, the brief it comes from, the sensitivity (the host's word), who waits for this ticket, and the way to the old console. */
function line(view: HeaderView, handlers: TicketHeaderHandlers) {
  const parts: string[] = [view.key];
  if (view.brief !== null) parts.push(WORDS.ticket.brief(view.brief));
  if (view.sensitivity !== null) parts.push(WORDS.ticket.sensitivity(view.sensitivity));
  if (view.waiters.length > 0) parts.push(WORDS.ticket.waitsForThis(view.waiters));
  return h_flex().flex_wrap().gap_x(10).items_center().text_size(12.5).text_color(COLORS.muted)
    .child(div().child(parts.join(" · ")))
    .children(view.changeBrief ? [div().text_color(COLORS.accentText).child(WORDS.ticket.changeBrief)] : [])
    // The way to what this page does not take over, kept out of the « Plus » menu: a quiet link at the end of the line.
    .child(h_flex().id("ticket-old").gap(4).items_center().cursor_pointer().text_color(COLORS.faint).hover((style) => style.text_color(COLORS.muted)).tooltip(WORDS.ticket.openInOldTitle).on_click(() => handlers.onOldConsole())
      .child(div().child(WORDS.ticket.openInOld)).child(icon("external", 11, COLORS.faint)));
}

export function ticketHeader(view: HeaderView | null, key: string, state: TicketHeaderState, widths: ShellWidths, handlers: TicketHeaderHandlers) {
  const buttons = h_flex().flex_none().gap(8).items_start()
    .children(view === null || view.main === null ? [] : [mainButton(view.main, state.busy !== null, handlers.main)])
    .children(view === null ? [] : view.buttons.map((b) => b === "watch"
      ? button("ticket-watch", WORDS.ticket.watch, { title: WORDS.ticket.watchTitle }, handlers.onWatch)
      : button("ticket-fixes", WORDS.ticket.fixes, { title: WORDS.ticket.fixesTitle }, handlers.onFixes)))
    .child(button("ticket-pilot", WORDS.ticket.pilot, { primary: state.pilotOpen }, handlers.onPilot))
    .child(button("ticket-plus", WORDS.ticket.more, { primary: state.plusOpen }, handlers.onPlus));
  const text = v_flex().flex_1().min_w_0().gap(6)
    .child(h_flex().h(22).gap(6).items_center()
      .child(h_flex().id("ticket-back").flex_none().h(22).gap(4).items_center().cursor_pointer().text_size(12).text_color(COLORS.faint).hover((style) => style.text_color(COLORS.muted)).on_click(() => handlers.onBack()).child(div().child(`‹ ${state.back}`)))
      .children(view === null ? [shape(86, 22), shape(70, 22), shape(110, 22)] : pills(view, state, handlers)))
    .child(view === null ? shape(320, 22) : v_flex().min_h(26).child(inlineText(view.titleSpans, { size: 20, color: COLORS.text, semibold: true })))
    .child(view === null ? shape(420, 14) : line(view, handlers));
  return h_flex().flex_none().px(24).py(16).gap(16).items_start().justify_between().border_b_1().border_color(COLORS.lineSoft).child(text).child(buttons);
}
