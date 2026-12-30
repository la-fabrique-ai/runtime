// The folder picker of a host's briefs folder (T-211.2), open under the briefs row: the folder shown, its folders with what each holds, « Choisir ce dossier » at the bottom. It opens below the row and
// pushes what is under it; the list is a box of a fixed height that scrolls, so reading another folder moves nothing. « Fermer » (the row's gesture) changes nothing.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { PickerEntry, PickerModel } from "../hosts/types.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { wheelBox } from "./wheel.ts";

const W = WORDS.hostsPage.picker;
export const HOSTS_PICKER_LIST_PX = 150;
export type HostsPickerHandlers = { onSelect(name: string): void; onOpen(name: string): void; onParent(): void; onChoose(): void };

const link = (id: string, label: string, onPress: () => void) =>
  div().id(id).flex_none().text_size(12).text_color(COLORS.accentText).cursor_pointer().hover((style) => style.text_color(COLORS.text)).on_click(() => onPress()).child(label);

function entry(scope: string, e: PickerEntry, handlers: HostsPickerHandlers) {
  return h_flex().id(`${scope}-row-${e.name}`).flex_none().h(30).px(8).gap(12).items_center().rounded(6).bg(e.selected ? COLORS.accentSoft : "#00000000")
    .child(div().id(`${scope}-name-${e.name}`).flex_1().min_w_0().truncate().text_size(13).text_color(COLORS.text).cursor_pointer().on_click(() => handlers.onSelect(e.name)).child(e.name))
    .child(div().flex_none().text_size(12).text_color(COLORS.muted).child(e.detail))
    .child(link(`${scope}-open-${e.name}`, W.open, () => handlers.onOpen(e.name)));
}

export function hostsPicker(host: string, model: PickerModel, handlers: HostsPickerHandlers) {
  const scope = `host-${host}-picker`;
  const b = model.body;
  const list = b.kind === "reading" ? div().h(HOSTS_PICKER_LIST_PX).text_size(12.5).text_color(COLORS.muted).child(W.reading)
    : b.kind === "failed" ? div().h(HOSTS_PICKER_LIST_PX).text_size(12.5).text_color(COLORS.warning).child(`${W.readFailed} ${b.error}`)
    : wheelBox(v_flex().id(`${scope}-list`).flex_none().h(HOSTS_PICKER_LIST_PX).overflow_y_scrollbar().gap(2)
      .children(b.entries.map((e) => entry(scope, e, handlers))).children(model.truncated ? [div().flex_none().text_size(11.5).text_color(COLORS.faint).child(W.truncated)] : []),
      { axis: "vertical", boxPx: HOSTS_PICKER_LIST_PX, contentPx: (b.entries.length + (model.truncated ? 1 : 0)) * 32 - 2 });
  const head = h_flex().flex_none().h(22).gap(12).items_center()
    .child(div().flex_1().min_w_0().truncate().text_size(12).font_family(MONO).text_color(COLORS.muted).child(model.shown))
    .children(model.hasParent ? [link(`${scope}-parent`, W.parent, handlers.onParent)] : []);
  const foot = h_flex().flex_none().h(34).gap(12).items_center()
    .child(div().flex_1().min_w_0().text_size(12).text_color(model.error === null ? COLORS.muted : COLORS.warning).child(model.error ?? W.note))
    .child(button(`${scope}-choose`, model.choosing ? W.choosing : W.choose, { primary: true, disabled: !model.canChoose, minWidth: 130 }, handlers.onChoose));
  return v_flex().id(scope).flex_none().mx(16).mb(12).p(10).gap(6).rounded(10).border_1().border_color(COLORS.lineSoft).bg(COLORS.page).child(head).child(list).child(foot);
}
