// The tabs of the page. Herdr's `Tabs` has no style, so they are drawn here: the label, a note (a version, « 1 à répondre »), a yellow dot when
// something there waits for the human, and a line under the one that is open.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { Tab, TabView } from "../ticket/tabs.ts";
import { COLORS, TONES } from "../theme.ts";

export function ticketTabs(tabs: TabView[], current: Tab, onTab: (tab: Tab) => void) {
  return h_flex().id("ticket-tabs").flex_none().px(24).gap(22).border_b_1().border_color(COLORS.lineSoft).children(tabs.map((t) => {
    const here = t.id === current;
    const color: `#${string}` = t.yellow ? TONES.held.fg : here ? COLORS.text : COLORS.muted;
    return h_flex().id(`tab-${t.id}`).flex_none().h(40).gap(6).items_center().cursor_pointer().border_b_2().border_color(here ? COLORS.accent : "#00000000").on_click(() => onTab(t.id))
      .children(t.yellow ? [div().flex_none().w(7).h(7).rounded(4).bg(TONES.held.fg)] : [])
      .child(div().text_size(13).font_semibold().text_color(color).child(t.label))
      .children(t.note === null ? [] : [div().text_size(12).text_color(t.yellow ? TONES.held.fg : COLORS.faint).child(t.note)]);
  }));
}
