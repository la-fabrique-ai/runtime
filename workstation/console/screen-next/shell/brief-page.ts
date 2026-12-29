// The page of a deposited brief (T-197): the header (« Retour », the title, « Pilote » and « Plus ») and its line, the confirmation of a gesture under the header (in the page's
// flow, over nothing), then the text with its three cards: beside the text from 1200 px, and under it a band of three folded menus above the text (one open at a time, in the flow
// under the band, so no button passes under another). Everything keeps its place while it is read (grey shapes), and nothing moves when a datum arrives. The Pilot's panel is
// over the page as on the other pages. Nothing here is drawn from the text of a brief or a ticket but the text itself, as data.
import { div } from "gpui-kit";
import type { FocusHandle } from "gpui-kit";
import type { InputState, TextareaState } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import type { BriefPageModel, ReadyModel } from "../briefs/brief-page-model.ts";
import type { Change } from "../store/briefs-store.ts";
import type { Loadable } from "../state/loadable.ts";
import type { ShellWidths } from "../state/widths.ts";
import type { PilotPanelModel } from "../ticket/pilot-model.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { placeCards, type CardHandlers } from "./brief-cards.ts";
import { textCard, type TextHandlers } from "./brief-text.ts";
import { briefCited } from "./brief-cited.ts";
import { button } from "./button.ts";
import { gesturePanel, type PanelHandlers } from "./gesture-panel.ts";
import { listMenu } from "./list-menu.ts";
import { pageWithPanel } from "./page-with-panel.ts";
import { pilotPanel, type PilotPanelHandlers } from "./pilot-panel.ts";
import { shape } from "./skeleton.ts";

const W = WORDS.briefs.page;
export type BriefPageHandlers = CardHandlers & TextHandlers & PanelHandlers & {
  onOpenCiting(set: string, name: string): void; onBack(): void; onPilot(): void; onPlus(): void; onPlusChoose(id: string): void; onPlusClose(): void; onPlusKey(keystroke: string): void;
};
export type BriefPageView = {
  model: BriefPageModel;
  widths: ShellWidths;
  handlers: BriefPageHandlers;
  change: { name: string; read: Loadable<Change> } | null;
  menu: { file: boolean; plus: boolean; index: number; focus: FocusHandle | null };
  /** The one-line field of the word for the Pilote (« Créer les tickets »). */
  noteField: InputState | null;
  pilotOpen: boolean;
  pilot: { model: PilotPanelModel; field: TextareaState | null; handlers: PilotPanelHandlers } | null;
};

const note = (text: string, color: `#${string}` = COLORS.warning) => div().flex_none().px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(color).child(text);

function header(view: BriefPageView) {
  const m = view.model;
  const h = view.handlers;
  const ready = m.state === "ready" ? m : null;
  const back = h_flex().id("brief-back").flex_none().gap(4).items_center().cursor_pointer().hover((s) => s.text_color(COLORS.muted)).on_click(() => h.onBack()).child(div().child(`‹ ${W.back}`));
  const line = h_flex().h(18).gap(6).items_center().text_size(12.5).text_color(COLORS.faint).child(back)
    .children(ready === null ? [shape(260, 12)] : [div().flex_1().min_w_0().truncate().child(`· ${ready.line.join(" · ")}`)]);
  const title = m.state === "ready" ? div().min_h(26).text_size(20).font_semibold().text_color(COLORS.text).child(m.title)
    : m.state === "failed" ? div().min_h(26).text_size(20).font_semibold().text_color(COLORS.muted).child(W.failed) : shape(360, 22);
  const buttons = h_flex().flex_none().gap(8).items_start()
    .child(button("brief-pilot", W.pilot, { primary: view.pilotOpen, title: W.pilotTitle }, h.onPilot))
    .child(button("brief-plus", W.more, { primary: view.menu.plus }, h.onPlus));
  return h_flex().flex_none().px(24).py(16).gap(16).items_start().justify_between().border_b_1().border_color(COLORS.lineSoft)
    .child(v_flex().flex_1().min_w_0().gap(6).child(title).child(line)).child(buttons);
}

function body(view: BriefPageView, m: ReadyModel | null) {
  const h = view.handlers;
  const narrow = !view.widths.sideBeside;
  const text = textCard(m, view.menu.focus, view.menu.index, view.menu.file, h);
  const cards = placeCards(m, view.change, h, view.noteField);
  const cited = briefCited(m, h.onOpenCiting);
  if (narrow) {
    return v_flex().id("brief-body").flex_1().min_h_0().overflow_y_scrollbar().p(24).gap(12)
      .child(h_flex().id("brief-band").flex_none().gap(8).items_center().flex_wrap().children(cards.chips))
      .children(cards.panel === null ? [] : [cards.panel])
      .children(cited)
      .child(text);
  }
  return h_flex().id("brief-body").flex_1().min_h_0().p(24).gap(20).items_start()
    .child(v_flex().id("brief-main").flex_1().min_w_0().h_full().overflow_y_scrollbar().gap(12).children(cited).child(text))
    .child(v_flex().id("brief-side").flex_none().w(320).h_full().overflow_y_scrollbar().gap(14).children(cards.full));
}

export function briefPage(view: BriefPageView) {
  const m = view.model;
  const ready = m.state === "ready" ? m : null;
  const h = view.handlers;
  const notes: ReturnType<typeof div>[] = [];
  if (m.state === "failed") notes.push(note(`${W.failed} ${m.error}`));
  if (ready?.stale != null) notes.push(note(`${W.stale} ${ready.stale}`));
  if (ready?.refusal != null) notes.push(note(ready.refusal));
  const panel = ready?.confirm == null ? [] : [gesturePanel({ kind: ready.confirm.kind, title: ready.confirm.title, lines: ready.confirm.lines, choices: [], chosen: null, text: false, yes: ready.confirm.yes, phase: ready.confirm.phase }, null,
    { onYes: h.onYes, onNo: h.onNo, onPick: h.onPick })];
  const plus = view.menu.plus
    ? [listMenu("brief-plus-menu", ready?.removable === true ? [{ id: "remove", label: W.remove, danger: true }] : [], view.menu.index, view.menu.focus, { top: 52, right: 24 }, { onChoose: h.onPlusChoose, onClose: h.onPlusClose, onKey: h.onPlusKey }, WORDS.ticket.noEntries)]
    : [];
  const main = v_flex().id("brief-main-page").flex_1().min_w_0().h_full().relative()
    .child(header(view)).children(panel).children(notes.length === 0 ? [] : [v_flex().flex_none().px(24).pt(12).gap(6).children(notes)])
    .child(body(view, ready)).children(plus);
  return pageWithPanel("brief-page", main, view.pilot === null ? null : pilotPanel(view.pilot.model, view.pilot.field, view.pilot.handlers), view.widths.panelOver);
}
