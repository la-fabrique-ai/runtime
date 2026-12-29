// The briefs that cite a reference (T-215.3), on the page of that brief: a card above the text, one line per citing brief (its title, its file name, and « Ouvrir » that opens its page).
// The page keeps « Créer les tickets » (the tickets card). Nothing is drawn for a brief nobody cites. The names are data, drawn as given; a line opens only the page of that brief.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { ReadyModel } from "../briefs/brief-page-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";

const W = WORDS.briefs.page.cited;
const ROW_PX = 40;

export function briefCited(m: ReadyModel | null, onOpen: (set: string, name: string) => void) {
  if (m === null || m.citedBy.length === 0) return [];
  const rows = m.citedBy.map((c) => h_flex().id(`brief-cited-${c.set}-${c.name}`).flex_none().h(ROW_PX).gap(10).items_center().border_b_1().border_color(COLORS.lineSoft)
    .cursor_pointer().hover((s) => s.bg(COLORS.menu)).tooltip(W.openTitle).on_click(() => onOpen(c.set, c.name))
    .child(div().flex_1().min_w_0().truncate().text_size(13).font_semibold().text_color(COLORS.text).child(c.title))
    .child(div().flex_none().max_w(260).truncate().text_size(12).font_family("monospace").text_color(COLORS.faint).child(c.shown))
    .child(h_flex().flex_none().gap(3).items_center().text_size(12).text_color(COLORS.accentText).child(div().child(W.open)).child(icon("chevron-right", 10, COLORS.accentText))));
  return [v_flex().id("brief-cited").flex_none().w_full().p(16).gap(6).rounded(12).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(div().text_size(11.5).font_semibold().text_color(COLORS.faint).child(W.title(m.citedBy.length)))
    .child(div().text_size(12.5).text_color(COLORS.muted).child(W.note))
    .children(rows)];
}
