// The project's menu: the project's name, then one entry per page. An entry whose page is not in the new console yet opens that page of the
// old one, and says so with a small sign. Under 960 px the menu keeps its icons only.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { MenuEntry, MenuModel } from "../model/menu-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";
import { pastille } from "./rail.ts";

export type MenuHandlers = { onOpen(entry: MenuEntry): void };

function entryRow(entry: MenuEntry, icons: boolean, handlers: MenuHandlers) {
  const label = entry.label ?? WORDS.menu[entry.key as keyof typeof WORDS.menu];
  const counted = entry.count !== null;
  const row = h_flex().id(`menu-${entry.key}`).flex_none().h(36).px(icons ? 0 : 10).gap(10).items_center().rounded(8).cursor_pointer()
    .bg(entry.selected ? COLORS.accentSoft : "#00000000").hover((style) => style.bg(entry.selected ? COLORS.accentSoft : COLORS.card))
    .on_click(() => handlers.onOpen(entry))
    .tooltip(entry.opens.kind === "old" ? `${label} · ${WORDS.inOld}` : label);
  if (icons) return row.justify_center().child(icon(entry.icon, 18, entry.selected ? COLORS.text : COLORS.muted));
  return row
    .child(icon(entry.icon, 18, entry.selected ? COLORS.text : COLORS.muted))
    .child(div().flex_1().min_w_0().truncate().text_size(14).text_color(entry.selected ? COLORS.text : COLORS.muted).child(label))
    // The sign of an entry that opens the old console, then the count: each has its own fixed place, so neither moves the other.
    .children(entry.opens.kind === "old" ? [icon("external", 12, COLORS.faint)] : [])
    .children(counted ? [entry.key === "you" ? pastille(entry.count!) : pastille(entry.count!).bg(COLORS.line).text_color(COLORS.text)] : []);
}

export function menu(model: MenuModel, widthPx: number, icons: boolean, handlers: MenuHandlers) {
  const head = icons ? [] : [
    div().flex_none().h(44).px(16).flex().items_center().text_size(16).font_semibold().text_color(COLORS.text).child(WORDS.appName),
    v_flex().flex_none().px(16).pt(12).pb(8).gap(2)
      .child(div().text_size(10).text_color(COLORS.faint).child(WORDS.project))
      .child(div().h(20).truncate().text_size(14).font_semibold().text_color(COLORS.text).child(model.project ?? "")),
  ];
  return v_flex().flex_none().w(widthPx).h_full().bg(COLORS.menu).border_r_1().border_color(COLORS.lineSoft)
    .children(head)
    .child(v_flex().flex_1().min_h_0().px(icons ? 4 : 8).pt(icons ? 56 : 0).gap(2).children(model.entries.map((entry) => entryRow(entry, icons, handlers))));
}
