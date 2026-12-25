// The title bar of the window in which Console shows a terminal (Pilot's, or the one that delivers):
// what the terminal is, and the way back to the console. The window is dragged by this bar; the terminal
// below keeps its presses (text selection).
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, props } from "herdr";

export default class TerminalBar extends View {
  render() {
    const { title, overlay } = (props() ?? {}) as { title?: string; overlay?: string }; // no props while `herdr-app check` renders it once
    return h_flex().id("terminal-bar").size_full().items_center().gap(12).px(14).bg("#161920").border_b_1().border_color("#262A33")
      .text_size(13).text_color("#C0C6CF")
      .child(div().flex_none().w(7).h(7).rounded_full().bg("#4DD4AE"))
      .child(div().flex_1().min_w_0().truncate().font_family("JetBrains Mono").child(title ?? "Terminal"))
      // Closing the window leaves the terminal running: only the window goes.
      .child(h_flex().id("back-to-console").flex_none().h(28).px(12).items_center().rounded(8).border_1().border_color("#3A4049")
        .text_color("#ffffff").cursor_pointer().hover((style) => style.bg("#2A2B5E"))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click(() => { if (overlay) closeOverlay(overlay); })
        .child("Revenir à la console"));
  }
}
