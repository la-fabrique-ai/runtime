// The page with no host (the first launch): a sentence and two gestures, in the middle of the page, no menu. Both open the terminal (attaching confirms the host's fingerprint there).
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";

const W = WORDS.hostsPage.empty;

export type EmptyHandlers = { onAdd(kind: "attach" | "install-new"): void };

/** `ready`: the argv of the gestures is known (else the buttons wait, with the same size). */
export function hostsEmpty(ready: boolean, failed: boolean, unknown: boolean, handlers: EmptyHandlers) {
  return v_flex().id("hosts-empty").flex_1().min_h_0().items_center().justify_center().p(24).gap(14)
    .child(div().text_size(22).font_semibold().text_color(COLORS.text).child(W.title))
    .child(div().max_w(440).text_size(14).text_color(COLORS.muted).child(W.text))
    .child(button("hosts-install-new", `${W.install} ›`, { primary: true, disabled: !ready }, () => handlers.onAdd("install-new")))
    .child(button("hosts-attach", `${W.attach} ›`, { disabled: !ready }, () => handlers.onAdd("attach")))
    .child(div().max_w(440).text_size(12).text_color(failed || unknown ? COLORS.warning : COLORS.faint).child(failed ? WORDS.hostsPage.terminalFailed : unknown ? WORDS.hostsPage.terminalUnknown : W.note));
}
