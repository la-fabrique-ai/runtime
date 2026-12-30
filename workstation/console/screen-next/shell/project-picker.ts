// The folder picker of a clone (T-206.3), open under the clone row: the folder shown, its folders with what each is to the repository, and « Choisir ce dossier » for a clone of the right
// repository only. It opens below the row and pushes what is under it; a list is a box of a fixed height that scrolls, so reading another folder moves nothing.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { PickerModel } from "../project/types.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { wheelBox } from "./wheel.ts";

const W = WORDS.projectPage.clone;
export const PICKER_LIST_PX = 176;
const contentPx = (rows: number) => rows * 32 - 2; // a row is 30 high, 2 between rows (the note under a truncated list is counted as a row)
export type PickerHandlers = { onSelect(name: string): void; onOpen(name: string): void; onParent(): void; onChoose(): void };

const link = (id: string, label: string, onPress: () => void) =>
  div().id(id).flex_none().text_size(12).text_color(COLORS.accentText).cursor_pointer().hover((style) => style.text_color(COLORS.text)).on_click(() => onPress()).child(label);

function entry(e: Extract<PickerModel["body"], { kind: "list" }>["entries"][number], handlers: PickerHandlers) {
  const state = W.states[e.state] ?? "";
  const name = div().id(`folder-${e.name}`).flex_1().min_w_0().truncate().text_size(13).text_color(COLORS.text).cursor_pointer().on_click(() => handlers.onSelect(e.name)).child(e.name);
  return h_flex().id(`folder-row-${e.name}`).flex_none().h(30).px(8).gap(12).items_center().rounded(6).bg(e.selected ? COLORS.accentSoft : "#00000000")
    .child(name).child(div().flex_none().text_size(12).text_color(e.choosable ? COLORS.ok : COLORS.faint).child(state))
    .child(link(`folder-open-${e.name}`, W.open, () => handlers.onOpen(e.name)));
}

function list(model: PickerModel, handlers: PickerHandlers) {
  const b = model.body;
  if (b.kind === "reading") return div().h(PICKER_LIST_PX).text_size(12.5).text_color(COLORS.muted).child(W.reading);
  if (b.kind === "failed") return div().h(PICKER_LIST_PX).text_size(12.5).text_color(COLORS.warning).child(`${W.readFailed} ${b.error}`);
  const box = v_flex().id("picker-list").flex_none().h(PICKER_LIST_PX).overflow_y_scrollbar().gap(2)
    .children(b.entries.map((e) => entry(e, handlers))).children(b.truncated ? [div().flex_none().text_size(11.5).text_color(COLORS.faint).child(W.truncated)] : []);
  return wheelBox(box, { axis: "vertical", boxPx: PICKER_LIST_PX, contentPx: contentPx(b.entries.length + (b.truncated ? 1 : 0)) });
}

export function pickerPanel(model: PickerModel, handlers: PickerHandlers) {
  const head = h_flex().flex_none().h(22).gap(12).items_center()
    .child(div().flex_1().min_w_0().truncate().text_size(12).font_family(MONO).text_color(COLORS.muted).child(model.shown ?? ""))
    .children(model.hasParent ? [link("picker-parent", W.parent, handlers.onParent)] : []);
  const foot = h_flex().flex_none().h(34).gap(12).items_center()
    .child(div().flex_1().min_w_0().text_size(12).text_color(model.error === null ? COLORS.muted : COLORS.warning).child(model.error ?? W.onlyClone(model.repo)))
    .child(button("picker-choose", model.choosing ? W.choosing : W.choose, { primary: true, disabled: !model.canChoose }, handlers.onChoose));
  return v_flex().id("project-picker").flex_none().mx(16).mb(12).p(10).gap(6).rounded(10).border_1().border_color(COLORS.lineSoft).bg(COLORS.page).child(head).child(list(model, handlers)).child(foot);
}
