// The block « Déposés »: a line per brief the host holds, all its sets (the set's name only when there are several): the title, under it the file or folder, the version and what the
// brief became, a pill (« 3 attendent votre geste » in the warm tone, « terminé », « en cours », « sans ticket ») and an arrow. A line opens the page of the brief (T-197). Every line has the height of the others; at 960 px the pill goes under the title.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { categoryPill, depositedLine } from "../briefs/lines.ts";
import type { DepositedBlock, DepositedRow } from "../briefs/page-model.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";
import { shape } from "./skeleton.ts";

const W = WORDS.briefs;
const PILL_PX = 170;
const height = (narrow: boolean): number => (narrow ? 80 : 62);
const note = (text: string) => div().flex_none().px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(COLORS.warning).child(text);
const pill = (text: string, tone: keyof typeof TONES) => h_flex().flex_none().w(PILL_PX).h(22).px(6).rounded(5).items_center().justify_center().border_1().border_color(`${TONES[tone].fg}66`).bg(TONES[tone].bg)
  .text_size(11.5).font_semibold().text_color(TONES[tone].fg).child(div().min_w_0().truncate().child(text));

function row(r: DepositedRow, multiSets: boolean, narrow: boolean, onOpen: (r: DepositedRow) => void) {
  const p = categoryPill(r);
  const title = div().min_w_0().truncate().text_size(13.5).font_semibold().text_color(COLORS.text).child(r.title);
  const line = div().min_w_0().truncate().text_size(12.5).text_color(COLORS.muted).child(depositedLine(r, multiSets));
  const text = narrow
    ? v_flex().flex_1().min_w_0().gap(4).child(title).child(h_flex().child(pill(p.text, p.tone))).child(line)
    : v_flex().flex_1().min_w_0().gap(2).child(title).child(line);
  return h_flex().id(`briefs-deposited-${r.key}`).flex_none().h(height(narrow)).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .cursor_pointer().hover((s) => s.bg(COLORS.menu)).on_click(() => onOpen(r)).tooltip(W.deposited.rowTitle).child(text).children(narrow ? [] : [pill(p.text, p.tone)]).child(icon("chevron-right", 14, COLORS.faint));
}

function skeleton(i: number, narrow: boolean) {
  return h_flex().id(`briefs-deposited-skeleton-${i}`).flex_none().h(height(narrow)).px(14).gap(12).items_center().rounded(8).border_1().border_color(COLORS.lineSoft).bg(COLORS.card)
    .child(v_flex().flex_1().min_w_0().gap(8).child(shape(220 + (i % 3) * 60, 10)).child(shape(320 + (i % 4) * 50, 10)))
    .child(shape(PILL_PX, 22)).child(div().flex_none().w(14));
}

export type DepositedView = { block: DepositedBlock; sort: string; searching: boolean; narrow: boolean; empty: "tab" | "search" | null; onOpen(row: DepositedRow): void };

export function depositedBlock(view: DepositedView) {
  const b = view.block;
  const title = (count: number | null, right: string) => h_flex().flex_none().gap(12).items_center().justify_between().px(2)
    .child(div().flex_none().text_size(11.5).font_semibold().text_color(COLORS.faint).child(W.deposited.title(count)))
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
      const empty = b.rows.length > 0 ? [] : [div().flex_none().px(2).py(6).text_size(13).text_color(COLORS.muted).child(b.total === 0 ? W.deposited.empty : view.searching ? W.deposited.emptySearch : W.deposited.emptyTab)];
      const right = view.searching ? "" : b.undated ? W.deposited.undated : W.deposited.order[view.sort]!;
      return wrap(b.rows.length, right, [...notes, ...b.rows.map((r) => row(r, b.multiSets, view.narrow, view.onOpen)), ...empty]);
    }
  }
}
