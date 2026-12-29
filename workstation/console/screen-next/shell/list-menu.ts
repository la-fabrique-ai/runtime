// An open list drawn under its button (the « Plus » menu, the priority list): lines, a cursor, a line between the groups, a danger colour for the
// last one. Herdr has no menu component: it opens and closes by the page's state, takes the keyboard (`track_focus`, the keys of
// `state/list-keys.ts`) and closes on a press outside. It is placed absolutely under the header's right edge, so it moves nothing.
import { div } from "gpui-kit";
import type { FocusHandle } from "gpui-kit";
import { v_flex } from "gpui-base";
import { COLORS, TONES } from "../theme.ts";

export type ListLine = { id: string; label: string; group?: number; danger?: boolean; selected?: boolean };
export type ListHandlers = { onChoose(id: string): void; onClose(): void; onKey(keystroke: string): void };

export type ListPlace = { top: number; left?: number; right?: number; width?: number };

export function listMenu(id: string, lines: ListLine[], index: number, focus: FocusHandle | null, place: ListPlace, handlers: ListHandlers, empty: string) {
  const children = lines.flatMap((line, i) => {
    const sep = i > 0 && (lines[i - 1]!.group ?? 0) !== (line.group ?? 0) ? [div().h(1).my(4).bg(COLORS.lineSoft)] : [];
    const row = div().id(`${id}-${line.id}`).h(32).px(12).flex().items_center().rounded(6).cursor_pointer().text_size(13).font_semibold()
      .text_color(line.danger ? TONES.alert.fg : line.selected ? COLORS.accentText : COLORS.text).bg(i === index ? COLORS.card : "#00000000")
      .hover((style) => style.bg(COLORS.card)).on_click(() => handlers.onChoose(line.id)).child(line.label);
    return [...sep, row];
  });
  const body = v_flex().id(id).absolute().top(place.top).w(place.width ?? 240).p(6).rounded(10).bg(COLORS.menu).border_1().border_color(COLORS.line).shadow_lg()
    .on_mouse_down_out(() => handlers.onClose()).on_key_down((event) => handlers.onKey(event.keystroke))
    .children(children.length > 0 ? children : [div().h(32).px(12).flex().items_center().text_size(12.5).text_color(COLORS.faint).child(empty)]);
  const placed = place.right !== undefined ? body.right(place.right) : body.left(place.left ?? 0);
  return focus === null ? placed : placed.track_focus(focus);
}
