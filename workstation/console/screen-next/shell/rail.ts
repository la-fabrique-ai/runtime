// The rail of the hosts, on the left: the console's mark, one item per host (initials, a pastille with what waits, the name; the one shown
// is lit) and, at the bottom, the « Hôtes » button.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import type { CountView, RailItem, RailModel } from "../model/rail-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";

export type RailHandlers = { onChoose(host: string): void; onHosts(): void };

/** The pastille: always the same size, so a count arriving (or going) moves nothing. A grey one while the count is read. */
export function pastille(count: CountView, size = 18) {
  const base = div().flex_none().min_w(size).h(size).px(5).rounded_full().flex().items_center().justify_center().text_size(11).font_semibold();
  if (count.kind === "loading") return base.bg(COLORS.shape).text_color(COLORS.faint).child("…");
  if (count.kind === "unreadable") return base.bg(COLORS.shape).text_color(COLORS.warning).child("!");
  // Tickets of unknown state are not zero: « n+ » (at least n wait) on the alert colour, a grey « ? » when none is known to wait.
  if (count.n > 0) return base.bg(COLORS.alert).text_color("#FFFFFF").child(count.unknown > 0 ? `${count.n}+` : String(count.n));
  return count.unknown > 0 ? base.bg(COLORS.shape).text_color(COLORS.faint).child("?") : base.bg("#00000000").text_color("#00000000").child("");
}

function hostItem(item: RailItem, handlers: RailHandlers, narrow: boolean) {
  const bubble = div().relative().flex_none().w(34).h(34).rounded_full().flex().items_center().justify_center().text_size(13).font_semibold()
    .bg(item.chosen ? COLORS.accent : COLORS.card).text_color(item.chosen ? "#FFFFFF" : COLORS.muted).opacity(item.unreadable ? 0.6 : 1)
    .border_1().border_color(item.chosen ? COLORS.accentText : COLORS.line)
    .child(item.initials)
    .child(div().absolute().top(-6).right(-8).child(pastille(item.count, 16)));
  return v_flex().id(`rail-${item.host}`).flex_none().items_center().gap(4).py(6).w_full().cursor_pointer().on_click(() => handlers.onChoose(item.host))
    .child(bubble)
    .child(div().max_w(narrow ? 46 : 54).truncate().text_size(10).text_color(item.chosen ? COLORS.text : COLORS.faint).child(item.name));
}

export function rail(model: RailModel, widthPx: number, handlers: RailHandlers) {
  const narrow = widthPx < 56;
  const hosts = model.state === "hosts" ? model.items.map((item) => hostItem(item, handlers, narrow)) : [];
  return v_flex().flex_none().w(widthPx).h_full().bg(COLORS.rail).border_r_1().border_color(COLORS.lineSoft).items_center().py(12).gap(6)
    .child(div().flex_none().w(28).h(28).rounded(8).bg(COLORS.accent).flex().items_center().justify_center().text_size(11).font_semibold().text_color("#FFFFFF").child(WORDS.mark))
    .child(v_flex().flex_1().min_h_0().w_full().items_center().gap(2).pt(10).children(hosts))
    .child(v_flex().id("rail-hosts").flex_none().items_center().gap(3).cursor_pointer().on_click(() => handlers.onHosts())
      .child(div().w(34).h(34).rounded(10).border_1().border_color(COLORS.line).flex().items_center().justify_center().child(icon("servers", 18, COLORS.muted)))
      .child(div().text_size(10).text_color(COLORS.faint).child(WORDS.hosts)));
}
