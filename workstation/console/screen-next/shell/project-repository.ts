// A repository's card: its head (name, GitHub name, base when folded, pills, « Retirer › »), then its rows. From four repositories a card is its head alone, which a click opens or folds.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { RepositoryCard } from "../project/types.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { card, gestureLink, type RowHandlers } from "./project-card.ts";
import { removeAsk, type RemoveHandlers } from "./project-asks.ts";
import { pickerPanel, type PickerHandlers } from "./project-picker.ts";
import { pill } from "./project-pill.ts";

const W = WORDS.projectPage;
export type RepositoryHandlers = RowHandlers & { onToggle(name: string): void; picker: PickerHandlers; remove: RemoveHandlers };

function head(c: RepositoryCard, foldable: boolean, handlers: RepositoryHandlers) {
  const readable = c.readable === null ? [] : [pill(c.readable.ok ? W.repository.readable : W.repository.unreadable, c.readable.ok ? "ok" : "missing")];
  // A folded card says what it lacks in pills (the unreadable one is already in the first pill); an open one says it in its rows.
  const lacks = c.folded ? c.missing.filter((m) => m !== "unreadable").map((m) => pill(W.pills[m]!, "missing")) : [];
  const toggle = foldable ? [gestureLink({ kind: "here", id: `fold:${c.name}`, label: c.folded ? W.expand : W.collapse }, { onGesture: () => handlers.onToggle(c.name) })] : [];
  const bar = h_flex().id(`head-${c.id}`).flex_none().h(46).px(16).gap(10).items_center()
    .child(div().flex_none().text_size(14).font_semibold().text_color(COLORS.text).child(c.name))
    .child(div().min_w_0().truncate().text_size(12).text_color(COLORS.faint).child(c.repo))
    .child(div().flex_1().min_w_0().truncate().text_size(12).text_color(COLORS.muted).child(c.folded && c.base !== null ? c.base : ""))
    .children(lacks).children(readable).children(toggle)
    .children(c.gestures.map((g) => gestureLink(g, handlers)));
  // The line under the head is for the rows under it: a folded card is its head alone.
  return c.rows.length === 0 ? bar : bar.border_b_1().border_color(COLORS.lineSoft);
}

export function repositoryCard(c: RepositoryCard, foldable: boolean, handlers: RepositoryHandlers) {
  // The clone row is the fourth: the picker opens right under it, the question of « Retirer » under the head; both push what is below.
  const at = c.rows.findIndex((r) => r.id === `${c.id}:clone`);
  const under = c.picker === null || at < 0 ? [] : [{ after: at, el: pickerPanel(c.picker, handlers.picker) }];
  const asking = c.removing ? [removeAsk(c.name, handlers.remove)] : [];
  return card(c.id, head(c, foldable, handlers), c.rows, handlers, under, asking);
}
