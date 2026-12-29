// The card of a host (T-210.3): its head (name, kind and alias, pastille, « Supprimer › » when this machine installed it) and its rows. The frame of a host that does not answer is orange. What
// opens inside (the output of the last update, the note of a closed connection) sits under its own row and pushes the rows below down; the head and the rows above never move.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { HostCardModel, HostGesture } from "../hosts/types.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { hostAsk } from "./hosts-ask.ts";
import { hostsPicker, type HostsPickerHandlers } from "./hosts-picker.ts";
import { hostGesture, hostRow } from "./hosts-row.ts";
import { hostOutput } from "./hosts-output.ts";
import { pill } from "./project-pill.ts";

export type HostCardHandlers = {
  onGesture(host: string, gesture: HostGesture): void;
  onDetachCancel(host: string): void; onDetachConfirm(host: string): void;
  picker: { onSelect(host: string, name: string): void; onOpen(host: string, name: string): void; onParent(host: string): void; onChoose(host: string): void };
};

const PILL = { answering: "ok", silent: "missing", closed: "alert" } as const;

export function hostCard(card: HostCardModel, handlers: HostCardHandlers) {
  const on = { onGesture: (g: HostGesture) => handlers.onGesture(card.host, g) };
  const scope = `host-${card.host}`;
  const head = h_flex().flex_none().min_h(48).px(16).py(10).gap(12).items_center().border_b_1().border_color(COLORS.lineSoft)
    .child(h_flex().flex_1().min_w_0().gap(8).items_center().flex_wrap()
      .child(div().flex_none().text_size(14).font_semibold().text_color(COLORS.text).child(card.name))
      .children(card.kindText === "" ? [] : [div().text_size(12).text_color(COLORS.muted).child(card.alias === null ? card.kindText : `${card.kindText} · ${WORDS.hostsPage.alias}`)])
      .children(card.alias === null ? [] : [div().text_size(12).font_family(MONO).text_color(COLORS.muted).child(card.alias)]))
    .child(h_flex().flex_none().gap(12).items_center().child(pill(card.pill, PILL[card.state])).children(card.gestures.map((g) => hostGesture(scope, g, on))));
  const picker: HostsPickerHandlers = { onSelect: (n) => handlers.picker.onSelect(card.host, n), onOpen: (n) => handlers.picker.onOpen(card.host, n), onParent: () => handlers.picker.onParent(card.host), onChoose: () => handlers.picker.onChoose(card.host) };
  const ask = card.ask === null ? [] : [hostAsk(card.host, card.ask, { onCancel: () => handlers.onDetachCancel(card.host), onConfirm: () => handlers.onDetachConfirm(card.host) })];
  const body = card.rows.flatMap((row, i) => {
    const last = i === card.rows.length - 1;
    const after = [
      ...(row.gestures.some((g) => g.id === "output") && card.output !== null ? [hostOutput(card.host, card.output)] : []),
      ...(row.id === "connection" && card.note !== null ? [note(card.host, card.note)] : []),
      ...(row.id === "briefs" && card.picker !== null ? [hostsPicker(card.host, card.picker, picker)] : []),
    ];
    return [hostRow(scope, row, on, last && after.length === 0), ...after];
  });
  return v_flex().id(scope).flex_none().rounded(12).border_1().border_color(card.frame === "warning" ? "#5A4521" : COLORS.line).bg(COLORS.card).overflow_hidden().child(head).children(ask).children(body);
}

/** The note under a closed connection: what to do, and what the last « Rouvrir » answered when it was refused (text to read; the page asks nothing by itself). */
function note(host: string, n: { title: string; text: string; refused: string | null }) {
  return v_flex().id(`host-${host}-note`).flex_none().mx(16).mb(12).px(14).py(10).gap(4).rounded(8).border_1().border_color("#6B2A30").bg("#2A1519")
    .child(div().text_size(13).font_semibold().text_color(COLORS.text).child(n.title))
    .child(div().text_size(12).text_color(COLORS.muted).child(n.text))
    .children(n.refused === null ? [] : [div().id(`host-${host}-refused`).text_size(12).text_color("#FF8A80").child(n.refused)]);
}
