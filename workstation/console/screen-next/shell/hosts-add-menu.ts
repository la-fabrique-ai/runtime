// « Ajouter un hôte »: the two ways, each opening the terminal on its command (attaching confirms the host's fingerprint there, never on this page). Drawn in the flow, at the right, under the header.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";

const W = WORDS.hostsPage.addMenu;

export type AddMenuHandlers = { onAdd(kind: "attach" | "install-new"): void };

const entry = (id: string, e: { label: string; command: string; detail: string }, ready: boolean, onPress: () => void) => {
  const el = v_flex().id(id).flex_none().px(10).py(8).gap(4).rounded(6)
    .child(h_flex().gap(12).justify_between().child(div().text_size(13).font_semibold().text_color(COLORS.text).child(`${e.label} ›`)).child(div().text_size(11.5).font_family(MONO).text_color(COLORS.faint).child(e.command)))
    .child(div().text_size(12).font_family(MONO).text_color(COLORS.muted).child(e.detail));
  return ready ? el.cursor_pointer().hover((style) => style.bg(COLORS.accentSoft)).on_click(onPress) : el.opacity(0.5);
};

export function hostsAddMenu(ready: boolean, handlers: AddMenuHandlers) {
  return h_flex().id("hosts-add-menu").flex_none().justify_end()
    .child(v_flex().w(420).flex_none().p(6).gap(4).rounded(10).border_1().border_color(COLORS.line).bg(COLORS.menu)
      .child(entry("hosts-add-attach", W.attach, ready, () => handlers.onAdd("attach")))
      .child(entry("hosts-add-install", W.install, ready, () => handlers.onAdd("install-new"))));
}
