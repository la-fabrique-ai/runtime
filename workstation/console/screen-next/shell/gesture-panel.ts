// The panel of a gesture that asks first (cancel, go now, wait, approve alone, ask a change, decide the brief, withdraw, replace): what the gesture does
// in words, what it lets choose, a text when it takes one, and « Oui » / « Non ». A « Non » sends nothing. Under the header, in the page's own flow: it
// is part of the page, not a layer over it, so it hides nothing and a button under the cursor does not move while it is open.
import { div } from "gpui-kit";
import { Textarea, type TextareaState } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import type { Panel } from "../store/ticket-store.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { wheelBox } from "./wheel.ts";

export type PanelHandlers = { onYes(): void; onNo(): void; onPick(id: string): void };
/** What the panel draws of a gesture: the ticket page's `Panel` is one, and the page of a brief (T-197) gives the same form from its own store. */
export type PanelView = Pick<Panel, "title" | "lines" | "choices" | "chosen" | "text" | "yes" | "phase"> & { kind: string };

export function gesturePanel(panel: PanelView, field: TextareaState | null, handlers: PanelHandlers) {
  const danger = panel.kind === "cancel" || panel.kind === "cancel-subtask";
  const sending = panel.phase !== "asking";
  const choices = panel.choices.map((c) => h_flex().id(`panel-choice-${c.id}`).h(30).px(10).gap(8).items_center().rounded(6).cursor_pointer()
    .bg(panel.chosen === c.id ? COLORS.accentSoft : "#00000000").hover((style) => style.bg(COLORS.card)).on_click(() => handlers.onPick(c.id))
    .child(div().text_size(13).text_color(panel.chosen === c.id ? COLORS.accentText : COLORS.text).child(c.label)));
  const unreadable = (panel.kind === "pass" || panel.kind === "chain") && panel.yes === WORDS.ticket.panel.close;
  return v_flex().id("gesture-panel").flex_none().mx(24).mt(14).p(16).gap(10).rounded(12).border_1().border_color(danger ? TONES.alert.fg : TONES.held.fg).bg(danger ? TONES.alert.bg : TONES.held.bg)
    .child(div().text_size(14).font_semibold().text_color(COLORS.text).child(panel.title))
    .children(panel.lines.map((line) => div().text_size(13).text_color(COLORS.muted).child(line)))
    .children(choices.length > 0 ? [wheelBox(v_flex().gap(2).max_h(180).overflow_y_scrollbar().children(choices), { axis: "vertical", boxPx: 180, contentPx: choices.length * 32 - 2 })] : [])
    .children(panel.text && field !== null ? [div().w_full().min_h(64).child(Textarea.new(field))] : [])
    .child(h_flex().gap(8).items_center()
      .child(unreadable ? button("panel-no", WORDS.ticket.panel.close, {}, handlers.onNo)
        : button("panel-yes", sending ? WORDS.ticket.panel.sending : panel.yes, { primary: true, disabled: sending }, handlers.onYes))
      .children(unreadable ? [] : [button("panel-no", WORDS.ticket.panel.no, { disabled: sending }, handlers.onNo)]));
}
