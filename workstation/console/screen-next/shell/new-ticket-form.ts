// The small form of « Nouveau ticket »: a title and two lines of need, « Créer le ticket » and « Annuler ». It sits under the controls of the page « Tickets », in the
// page's own flow (like the panel of a gesture): it hides nothing and moves nothing under the cursor while it is open. The host's refusal is shown under the fields.
import { div } from "gpui-kit";
import { Input, Textarea, h_flex, v_flex, type InputState, type TextareaState } from "gpui-base";
import type { NewTicketState } from "../store/new-ticket-store.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

export type NewTicketView = { state: NewTicketState; titleField: InputState | null; needField: TextareaState | null; onCreate(): void; onCancel(): void };

export function newTicketForm(view: NewTicketView) {
  if (!view.state.open) return [];
  const { sending, error } = view.state;
  const w = WORDS.newTicket;
  return [v_flex().id("new-ticket-form").flex_none().mx(24).mt(4).mb(8).p(16).gap(10).rounded(12).border_1().border_color(TONES.held.fg).bg(TONES.held.bg)
    .child(div().text_size(14).font_semibold().text_color(COLORS.text).child(w.heading))
    .child(div().text_size(13).text_color(COLORS.muted).child(w.hint))
    .children(view.titleField === null ? [] : [div().w_full().child(Input.new(view.titleField))])
    .children(view.needField === null ? [] : [div().w_full().min_h(64).child(Textarea.new(view.needField))])
    .children(error === null ? [] : [div().text_size(13).text_color(TONES.alert.fg).child(error)])
    .child(h_flex().gap(8).items_center()
      .child(button("new-ticket-create", sending ? w.creating : w.create, { primary: true, disabled: sending }, view.onCreate))
      .child(button("new-ticket-cancel", w.cancel, { disabled: sending }, view.onCancel)))];
}
