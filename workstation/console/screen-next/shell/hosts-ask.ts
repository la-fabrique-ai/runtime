// The question of « Détacher » (T-211.2), in the card under its head: what goes (the SSH alias, the pinned key, the Herdr machines of this machine) and what stays (the host, its tickets and work, the
// clones, the briefs folder). « Annuler » closes it and does nothing; « Détacher » asks the engine. While the engine works, both buttons keep their place and neither can be pressed.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { HostAsk } from "../hosts/types.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

const W = WORDS.hostsPage.detach;
export type AskHandlers = { onCancel(): void; onConfirm(): void };

export function hostAsk(host: string, ask: HostAsk, handlers: AskHandlers) {
  const text = v_flex().flex_1().min_w_0().gap(2)
    .child(div().text_size(14).font_semibold().text_color(COLORS.text).child(ask.title))
    .child(div().text_size(12).text_color(COLORS.muted).child(ask.text))
    .children(ask.error === null ? [] : [div().text_size(12).text_color("#FF8A80").child(ask.error)]);
  return h_flex().id(`host-${host}-ask`).flex_none().mx(16).my(12).px(14).py(10).gap(14).items_center().rounded(8).border_1().border_color("#5A4521").bg("#2B2110")
    .child(text)
    .child(h_flex().flex_none().gap(8)
      .child(button(`host-${host}-ask-cancel`, W.cancel, { disabled: ask.busy }, handlers.onCancel))
      .child(button(`host-${host}-ask-confirm`, ask.busy ? W.detaching : W.confirm, { primary: true, disabled: ask.busy, minWidth: 110 }, handlers.onConfirm)));
}
