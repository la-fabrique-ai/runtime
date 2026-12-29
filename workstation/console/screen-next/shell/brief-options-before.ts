// The boxes of the options of a brief without ticket (T-214.4): ticked before the creation, written with the request, and laid on the tickets at their creation. Once the request has
// left, or while a gesture is under way, the boxes stay where they are, dimmed with no handler. Nothing is sent from a click on a box: the store keeps it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { OptionsCardView } from "../briefs/brief-page-model.ts";
import type { PageOption } from "../../../../shared/src/console-engine/brief-page.ts";
import { COLORS } from "../theme.ts";
import { checkbox } from "./checkbox.ts";

type Before = Extract<OptionsCardView, { kind: "before" }>;

export function optionsBefore(v: Before, said: { text: string; ok: boolean }[], onTick: (option: PageOption) => void) {
  return v_flex().gap(10)
    .children(v.boxes.map((b) => h_flex().id(`brief-option-${b.option}`).flex_none().gap(10).items_start()
      .child(checkbox(`brief-option-box-${b.option}`, b.checked, v.enabled, b.name, () => onTick(b.option)))
      .child(v_flex().flex_1().min_w_0().child(div().text_size(13.5).font_semibold().text_color(COLORS.text).child(b.name)).child(div().text_size(12).text_color(COLORS.muted).child(b.note)))))
    .child(div().text_size(12.5).text_color(COLORS.faint).child(v.hint))
    .children(said.map((x) => div().text_size(12.5).text_color(x.ok ? COLORS.ok : COLORS.warning).child(x.text)));
}
