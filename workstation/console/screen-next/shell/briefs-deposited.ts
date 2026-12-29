// The block « Déposés »: a line per brief the host holds, all its sets (the set's name only when there are several): the title, under it the file or folder, the version and what the
// brief became, a pill (« 3 attendent votre geste » in the warm tone, « terminé », « en cours », « référence », « sans ticket ») and the gesture of the line in « À traiter » (an arrow
// elsewhere). The text opens the page of the brief (T-197). Every line has the height of the others; at 960 px the pill goes under the title.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { categoryPill, depositedLine } from "../briefs/lines.ts";
import type { DepositedBlock, DepositedRow, TabId } from "../briefs/page-model.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";
import { button } from "./button.ts";
import { shape } from "./skeleton.ts";

const W = WORDS.briefs;
const PILL_PX = 170;
const height = (narrow: boolean): number => (narrow ? 80 : 62);
const note = (text: string) => div().flex_none().px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(COLORS.warning).child(text);
const pill = (text: string, tone: keyof typeof TONES) => h_flex().flex_none().w(PILL_PX).h(22).px(6).rounded(5).items_center().justify_center().border_1().border_color(`${TONES[tone].fg}66`).bg(TONES[tone].bg)
  .text_size(11.5).font_semibold().text_color(TONES[tone].fg).child(div().min_w_0().truncate().child(text));

const GESTURE_PX = 150;
/** The gesture of a line of « À traiter »: « Créer les tickets » (it opens the brief's page, where the word for the Pilot and the options are set before anything is sent) or « Ouvrir <le ticket qui attend> ». */
function gestureButton(r: DepositedRow, h: RowHandlers) {
  const g = r.gesture;
  if (g === null) return null;
  return g.kind === "create"
    ? button(`briefs-create-${r.key}`, W.deposited.gesture.create, { primary: true, title: W.deposited.gesture.createTitle }, () => h.onOpen(r))
    : button(`briefs-open-ticket-${r.key}`, W.deposited.gesture.open(g.ticket), { title: W.deposited.gesture.openTitle }, () => h.onOpenTicket(g.ticket));
}

export type RowHandlers = { onOpen(row: DepositedRow): void; onOpenTicket(key: string): void };

function row(r: DepositedRow, multiSets: boolean, narrow: boolean, h: RowHandlers) {
  const p = categoryPill(r);
  const title = div().min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(r.title);
  const line = div().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(depositedLine(r, multiSets));
  const text = narrow
    ? v_flex().flex_1().min_w_0().gap(4).child(title).child(h_flex().child(pill(p.text, p.tone))).child(line)
    : v_flex().flex_1().min_w_0().gap(2).child(title).child(line);
  // The text and the pill open the page of the brief; the gesture and the arrow stand beside them, so a click on the gesture never opens the page as well.
  const opens = h_flex().id(`briefs-deposited-${r.key}`).flex_1().min_w_0().h_full().gap(12).items_center().cursor_pointer().on_click(() => h.onOpen(r)).tooltip(W.deposited.rowTitle)
    .child(text).children(narrow ? [] : [pill(p.text, p.tone)]);
  const gesture = gestureButton(r, h);
  // A line without gesture keeps the place of one (the arrow in it), so the pills of the lines stay under each other.
  const side = gesture === null ? div().flex_none().w(narrow ? 14 : GESTURE_PX).flex().justify_end().child(icon("chevron-right", 14, COLORS.faint)) : div().flex_none().w(narrow ? 130 : GESTURE_PX).flex().justify_end().child(gesture);
  return h_flex().id(`briefs-deposited-row-${r.key}`).flex_none().h(height(narrow)).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .hover((st) => st.bg(COLORS.menu)).child(opens).child(side);
}

function skeleton(i: number, narrow: boolean) {
  return h_flex().id(`briefs-deposited-skeleton-${i}`).flex_none().h(height(narrow)).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(v_flex().flex_1().min_w_0().gap(8).child(shape(220 + (i % 3) * 60, 10)).child(shape(320 + (i % 4) * 50, 10)))
    .child(shape(PILL_PX, 22)).child(div().flex_none().w(narrow ? 14 : GESTURE_PX));
}

export type DepositedView = { block: DepositedBlock; tab: TabId; sort: string; searching: boolean; narrow: boolean; handlers: RowHandlers };

export function depositedBlock(view: DepositedView) {
  const b = view.block;
  const title = (count: number | null, right: string) => h_flex().flex_none().gap(12).items_center().justify_between().px(2)
    .child(div().flex_none().text_size(11.5).font_semibold().text_color(COLORS.faint).child(W.deposited.blockTitle[view.tab]!.concat(count === null ? "" : ` · ${count}`)))
    .child(div().min_w_0().truncate().text_size(12).text_color(COLORS.faint).child(right));
  const wrap = (count: number | null, right: string, body: ReturnType<typeof div>[]) => v_flex().id("briefs-block-deposited").flex_none().gap(8).child(title(count, right)).children(body);
  switch (b.kind) {
    case "reading": return wrap(null, "", Array.from({ length: 4 }, (_, i) => skeleton(i, view.narrow)));
    case "failed": return wrap(null, "", [note(`${W.deposited.failed} ${b.error}`)]);
    case "ready": {
      const notes = [
        ...(b.stale !== null ? [note(`${W.deposited.stale} ${b.stale}`)] : []),
        ...(b.failedSets > 0 ? [note(W.deposited.failedSets(b.failedSets))] : []),
      ];
      // « Références » says why it is empty or short when the host did not compute them (an older host, or a bound of the host).
      const refsOff = view.tab === "refs" && b.citations !== "computed" ? [note(W.deposited.noReferences[b.citations]!)] : [];
      const empty = b.rows.length > 0 ? [] : [div().flex_none().px(2).py(6).text_size(13).text_color(COLORS.muted).child(b.total === 0 ? W.deposited.empty : view.searching ? W.deposited.emptySearch : W.deposited.emptyTab)];
      const hint = W.deposited.hint[view.tab];
      const right = view.searching ? "" : hint !== undefined && !(view.tab === "refs" && b.citations !== "computed") ? hint : b.undated ? W.deposited.undated : W.deposited.order[view.sort]!;
      return wrap(b.rows.length, right, [...notes, ...refsOff, ...b.rows.map((r) => row(r, b.multiSets, view.narrow, view.handlers)), ...empty]);
    }
  }
}
