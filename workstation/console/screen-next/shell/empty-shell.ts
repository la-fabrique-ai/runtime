import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { WORDS } from "../words.ts";

export type ShellView = { codeOlder: boolean; onOld(): void };

/** The empty shell: it says its name, says when its code is older than the clone's, and holds the way back to the old console. */
export function emptyShell(view: ShellView) {
  return v_flex().size_full().bg("#0F1115").text_color("#E6E9EE").p(32).gap(16)
    .child(div().text_size(22).child(WORDS.name))
    .child(div().text_size(14).text_color("#9AA3B0").child(WORDS.shellEmpty))
    .children(view.codeOlder ? [div().text_size(13).text_color("#E0A458").child(WORDS.codeOlder)] : [])
    .child(h_flex().id("to-old").flex_none().w(190).h(34).px(12).gap(8).items_center().rounded(8).border_1().border_color("#3A4049")
      .cursor_pointer().hover((style) => style.bg("#1B1F27")).on_click(() => view.onOld())
      .child(svg("mods/console-next/icons/back.svg").w(16).h(16).flex_none().text_color("#C0C6CF"))
      .child(WORDS.toOld));
}
