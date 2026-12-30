// The Pilot's panel, at the right of the page: it opens and closes by the « Pilote » button and keeps its state from one page to the next. It says on which
// ticket it is open (« Ouvert sur T-36 », never that the Pilot reads it: nothing says so), the Pilot's state, the conversation and a zone to write. « Terminal »
// opens the Pilot in the old console (this console has no terminal) and says so. A message of the Pilot is drawn by the documents' blocks (compact); only a known ticket's key in it acts.
import { div } from "gpui-kit";
import { Textarea, type TextareaState } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import type { PilotPanelModel } from "../ticket/pilot-model.ts";
import { PILOT_PANEL_PX } from "../state/widths.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { bubbleView } from "./document-view.ts";
import { shape } from "./skeleton.ts";
import { wheelBox } from "./wheel.ts";

export type PilotPanelHandlers = { onClose(): void; onSend(): void; onConsent(): void; onKeep(): void; onTerminal(): void;
  /** A known ticket named in a message of the Pilot: open it (the only thing in a message that acts). */
  onTicket(key: string): void };

const BUBBLE_PX = 280, TEXT_PX = BUBBLE_PX - 20, CUT = 30;

// A message of the Pilot is drawn by the documents' blocks, in their compact form (never a second drawing); the others are their text, as typed.
function message(m: PilotPanelModel["messages"][number], i: number, h: PilotPanelHandlers) {
  const mine = m.who === "human";
  const text = m.blocks === null ? div().child(m.shown) : bubbleView(m.blocks, { scope: `pilot-msg-${i}-doc`, onTicket: h.onTicket, cut: CUT, width: TEXT_PX });
  return v_flex().id(`pilot-msg-${i}`).flex_none().gap(2).items_start()
    .child(div().text_size(11).text_color(COLORS.faint).child(`${WORDS.ticket.pilotPanel.who[m.who] ?? m.who} · ${m.at}`))
    .child(div().max_w(BUBBLE_PX).min_w_0().overflow_hidden().px(10).py(7).rounded(10).bg(mine ? COLORS.accentSoft : COLORS.card).text_size(13).text_color(COLORS.text).child(text));
}

export function pilotPanel(model: PilotPanelModel, field: TextareaState | null, h: PilotPanelHandlers) {
  const w = WORDS.ticket.pilotPanel;
  const toggle = h_flex().gap(0).rounded(8).border_1().border_color(COLORS.line)
    .child(h_flex().id("pilot-chat").px(10).py(4).bg(COLORS.accentSoft).child(div().text_size(12).font_semibold().text_color(COLORS.accentText).child(w.chat)))
    .child(h_flex().id("pilot-terminal").px(10).py(4).cursor_pointer().hover((s) => s.bg(COLORS.card)).on_click(() => h.onTerminal()).child(div().text_size(12).text_color(COLORS.muted).child(w.terminal)));
  const list = model.status === "reading" ? [shape(240, 40), shape(280, 40)]
    : model.messages.length === 0 ? [div().text_size(12.5).text_color(COLORS.faint).child(w.none)] : model.messages.map((m, i) => message(m, i, h));
  return v_flex().id("pilot-panel").flex_none().w(PILOT_PANEL_PX).h_full().min_h_0().p(20).gap(12).border_l_1().border_color(COLORS.lineSoft).bg(COLORS.menu)
    .child(h_flex().items_center().gap(8)
      .child(div().text_size(15).font_semibold().text_color(COLORS.text).child(w.title))
      .children(model.state === null ? [] : [div().px(8).py(2).rounded(6).border_1().border_color(model.state.free ? TONES.review.fg : COLORS.line).text_size(11.5).text_color(model.state.free ? TONES.review.fg : COLORS.muted).child(model.state.word)])
      .child(div().flex_1())
      .child(h_flex().id("pilot-panel-close").cursor_pointer().text_size(12).text_color(COLORS.faint).hover((s) => s.text_color(COLORS.muted)).on_click(() => h.onClose()).child(div().child(w.closed))))
    .child(h_flex().items_center().gap(8).child(toggle).children(model.ticket === null ? [] : [div().text_size(12).text_color(COLORS.muted).child(w.openOn(model.ticket))]))
    .child(div().text_size(11.5).text_color(COLORS.faint).child(w.terminalNote))
    .children(model.status === "failed" ? [div().text_size(12).text_color(COLORS.warning).child(w.failed)] : [])
    .child(wheelBox(v_flex().id("pilot-messages").flex_1().min_h_0().overflow_y_scrollbar().gap(8).children(model.more ? [div().text_size(11.5).text_color(COLORS.faint).child(w.more)] : []).children(list), { axis: "vertical", boxPx: null, rows: model.messages.length }))
    .children(model.consent ? [v_flex().gap(6).child(div().text_size(12).text_color(COLORS.warning).child(WORDS.pilotBox.consent))
      .child(h_flex().gap(8).child(button("pilot-consent-send", w.consentSend, { primary: true, disabled: model.sending }, h.onConsent)).child(button("pilot-consent-keep", w.consentKeep, {}, h.onKeep)))] : [])
    .children(field === null ? [] : [div().w_full().min_h(64).child(Textarea.new(field))])
    .child(h_flex().child(button("pilot-send", model.sending ? w.sending : w.send, { primary: true, disabled: model.sending }, h.onSend)));
}
