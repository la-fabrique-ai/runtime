// The banner of the step in hand: its title, its sensitivity (the host's word), the sub-tasks and the number of files; what the step does; why this sensitivity. Folded it keeps its first line only,
// and the choice is kept from one step to the next. The texts are the QA's (cleaned by the engine), drawn as data: nothing in them is a link, a colour or a gesture.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { Banner } from "../ticket/review-model.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";

const r = WORDS.review;
const tone = (s: Banner["sensitivity"]) => (s === "high" ? TONES.alert : s === "normal" ? TONES.held : TONES.neutral);

export function reviewBanner(b: Banner, wide: boolean, onToggle: () => void) {
  const title = b.generated ? r.misc : b.title;
  const word = b.sensitivity === null ? null : r.sensitivity[b.sensitivity]!;
  const toggle = h_flex().id("review-banner-toggle").flex_none().w(28).h(28).rounded(8).border_1().border_color(COLORS.line).items_center().justify_center().cursor_pointer()
    .tooltip(b.open ? r.fold : r.unfold).on_click(() => onToggle()).child(icon(b.open ? "chevron-up" : "chevron-down", 14, COLORS.muted));
  const head = h_flex().w_full().gap(10).items_center()
    .child(div().min_w_0().text_size(15).font_semibold().text_color(COLORS.text).child(`${r.step(b.n)} · ${title}`))
    .children(word === null ? [] : [div().flex_none().px(8).py(2).rounded(6).border_1().border_color(tone(b.sensitivity).fg).bg(tone(b.sensitivity).bg).text_size(11.5).font_semibold().text_color(tone(b.sensitivity).fg).child(word)])
    .child(div().flex_1().min_w_0().text_size(12.5).text_color(COLORS.muted).child([...b.subtasks.slice(0, 3), r.fileCount(b.files)].join(" · ")))
    .child(toggle);
  const section = (label: string, text: string, id: string) => v_flex().id(id).flex_1().min_w_0().gap(4)
    .child(div().text_size(11).font_semibold().text_color(COLORS.faint).child(label)).child(div().text_size(13.5).text_color(COLORS.text).child(text));
  const body = [section(r.whatItDoes, b.text, "review-what"), section(r.whySensitivity, b.reason, "review-why")].filter((_, i) => (i === 0 ? b.text !== "" : b.reason !== ""));
  return v_flex().id("review-banner").flex_none().w_full().p(16).gap(12).rounded(12).border_1().border_color(COLORS.line).bg(COLORS.card)
    .child(head)
    .children(b.open && body.length > 0 ? [wide ? h_flex().w_full().gap(24).items_start().children(body) : v_flex().w_full().gap(12).children(body)] : []);
}
