// A row of a host's card (T-210.3): a label column, the value (a dot before it, a marked end in its own tone), under it what it means and, in the font of code, a command to read; the gestures at
// the right. A row of what the console had read is drawn quiet. A row being read keeps the same shape in grey. The long texts wrap to the next line and nothing folds.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { HostGesture, HostRow, HostTone } from "../hosts/types.ts";
import { COLORS, MONO } from "../theme.ts";
import { button } from "./button.ts";
import { shape } from "./skeleton.ts";

export type HostRowHandlers = { onGesture(gesture: HostGesture): void };

const LABEL_PX = 150;
export const REOPEN_PX = 124;
const TONE: Record<HostTone, `#${string}`> = { normal: COLORS.text, warning: COLORS.warning, ok: COLORS.ok, alert: "#FF8A80", quiet: COLORS.muted };

/** A gesture: accent text, with « › » when it opens the terminal. */
export function hostGesture(id: string, gesture: HostGesture, handlers: HostRowHandlers) {
  const terminal = gesture.kind === "terminal";
  const here = gesture.kind === "here" ? gesture : null;
  // « Rouvrir » of a closed connection is a button, and keeps its width while its request is out; a gesture whose request is in flight takes no second click.
  if (here !== null && "look" in here && here.look === "primary") return button(`${id}-${gesture.id}`, gesture.label, { primary: true, disabled: here.busy === true, minWidth: REOPEN_PX }, () => handlers.onGesture(gesture));
  if (here !== null && "busy" in here && here.busy === true) return div().id(`${id}-${gesture.id}`).flex_none().text_size(12.5).text_color(COLORS.muted).child(gesture.label);
  return div().id(`${id}-${gesture.id}`).flex_none().text_size(12.5).text_color(COLORS.accentText).cursor_pointer().hover((style) => style.text_color(COLORS.text))
    .tooltip(terminal ? `forge ${gesture.argv.slice(1).join(" ")}` : gesture.label).on_click(() => handlers.onGesture(gesture)).child(terminal ? `${gesture.label} ›` : gesture.label);
}

const dot = (tone: HostTone) => div().flex_none().w(8).h(8).rounded_full().bg(TONE[tone]);

export function hostRow(scope: string, row: HostRow, handlers: HostRowHandlers, last: boolean) {
  const frame = () => {
    const el = h_flex().id(`${scope}-row-${row.id}`).flex_none().min_h(56).px(16).py(10).gap(16).items_center();
    return last ? el : el.border_b_1().border_color(COLORS.lineSoft);
  };
  const label = div().flex_none().w(LABEL_PX).text_size(12.5).text_color(COLORS.muted).child(row.label);
  if (row.reading) return frame().child(label).child(v_flex().flex_1().gap(6).child(shape(220, 14)).child(shape(320, 10)));
  const color = row.old && row.tone === "normal" ? COLORS.muted : TONE[row.tone];
  const text = div().min_w_0().text_size(row.mono ? 13 : 14).font_semibold().text_color(color).child(row.value);
  const value = h_flex().gap(8).items_center().flex_wrap()
    .children(row.dot === null ? [] : [dot(row.dot)])
    .child(row.mono ? text.font_family(MONO) : text)
    .children(row.mark === null ? [] : [div().text_size(14).font_semibold().text_color(TONE[row.mark.tone]).child(`· ${row.mark.text}`)]);
  return frame().child(label)
    .child(v_flex().flex_1().min_w_0().gap(2).child(value)
      .children(row.detail === null ? [] : [div().text_size(12).text_color(row.detailTone === "warning" ? COLORS.warning : COLORS.muted).child(row.detail)])
      .children(row.command === null ? [] : [div().text_size(12).font_family(MONO).text_color(COLORS.text).child(row.command)]))
    .child(h_flex().flex_none().gap(14).items_center().children(row.gestures.map((g) => hostGesture(`${scope}-${row.id}`, g, handlers))));
}
