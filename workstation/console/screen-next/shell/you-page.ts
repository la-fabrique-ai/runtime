// « À vous »: the list of what waits for the human, in two groups, and « Pendant ce temps » beside it (or below it when the page is narrow).
// Every state keeps the shape of the page: reading shows grey rows of the size of a row; nothing waiting says so in the place of the list.
import { div } from "gpui-kit";
import { Input, type InputState } from "gpui-base";
import { h_flex, v_flex } from "gpui-base";
import type { WhileModel } from "../model/while-model.ts";
import type { PageModel } from "../model/page-model.ts";
import type { BriefState } from "../store/brief-deposit.ts";
import type { ShellWidths } from "../state/widths.ts";
import type { YouRow } from "../you/rows.ts";
import { COLORS } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { shape } from "./skeleton.ts";
import { CONTEXT_PX, youRow, type RowHandlers } from "./you-row.ts";
import { whileColumn, type WhileHandlers } from "./while-column.ts";

export type YouView = {
  page: Extract<PageModel, { state: "you" }>;
  whileModel: WhileModel;
  widths: ShellWidths;
  rows: RowHandlers;
  column: WhileHandlers;
  brief: { state: BriefState; field: InputState | null; onName(): void; onCancel(): void };
};

const SKELETON_ROWS = 3;
const heading = (text: string, count: number) => div().flex_none().h(34).px(20).pt(14).text_size(11).font_semibold().text_color(COLORS.faint).child(`${text} · ${count}`);
const note = (text: string, color: `#${string}`) => div().flex_none().mx(20).mt(12).px(12).py(8).rounded(8).border_1().border_color(COLORS.line).bg(COLORS.menu).text_size(12.5).text_color(color).child(text);

function skeletonRow(below: boolean) {
  return v_flex().flex_none().px(20).py(14).gap(10).border_b_1().border_color(COLORS.lineSoft)
    .child(h_flex().gap(14).items_start().child(shape(36, 36))
      .child(v_flex().flex_1().gap(4).child(shape(160, 12)).child(shape(300, 16)).child(v_flex().h(CONTEXT_PX).gap(6).pt(3).child(shape(380, 10)).child(shape(260, 10))).child(shape(90, 10)))
      .children(below ? [] : [shape(150, 30)]))
    .children(below ? [h_flex().pl(50).child(shape(150, 30))] : []);
}

function naming(view: YouView) {
  const s = view.brief.state;
  if (s.phase !== "naming" || view.brief.field === null) return [];
  return [v_flex().id("brief-naming").flex_none().mx(20).mt(12).p(14).gap(8).rounded(12).border_1().border_color(COLORS.accent).bg(COLORS.card)
    .child(div().text_size(13).text_color(COLORS.text).child(s.reason))
    .child(h_flex().gap(8).items_center().child(div().flex_1().min_w_0().child(Input.new(view.brief.field)))
      .child(button("brief-name-send", WORDS.brief.nameSend, { primary: true }, view.brief.onName)).child(button("brief-name-cancel", WORDS.brief.nameCancel, {}, view.brief.onCancel)))];
}

function list(view: YouView) {
  const { page } = view;
  const notes = [
    ...(page.unreadable !== null ? [note(`${WORDS.hostUnreadable} ${page.unreadable}`, COLORS.warning)] : []),
    ...(page.stale !== null ? [note(`${WORDS.listStale} ${page.stale}`, COLORS.warning)] : []),
  ];
  const group = (key: "asked" | "held", rows: YouRow[]) => rows.length === 0 ? [] : [heading(WORDS.groups[key], rows.length), ...rows.map((row) => youRow(row, view.widths.gesturesBelow, view.rows))];
  const body = page.reading ? Array.from({ length: SKELETON_ROWS }, () => skeletonRow(view.widths.gesturesBelow))
    : page.empty && page.unreadable === null && page.unknown > 0 ? [v_flex().flex_none().px(20).pt(28).gap(6).child(div().text_size(15).font_semibold().text_color(COLORS.text).child(WORDS.unknownState(page.unknown))).child(div().text_size(13).text_color(COLORS.muted).child(WORDS.unknownStateHint))]
    : page.empty && page.unreadable === null ? [v_flex().flex_none().px(20).pt(28).gap(6).child(div().text_size(15).font_semibold().text_color(COLORS.text).child(WORDS.empty)).child(div().text_size(13).text_color(COLORS.muted).child(WORDS.emptyHint))]
    : [...group("asked", page.rows.asked), ...group("held", page.rows.held)];
  return v_flex().flex_1().min_w_0().children([...notes, ...naming(view), ...body]);
}

export function youPage(view: YouView) {
  const column = v_flex().flex_none().p(20).child(whileColumn(view.whileModel, view.column));
  if (view.widths.sideBeside) {
    return h_flex().id("you-page").flex_1().min_h_0()
      .child(v_flex().id("you-list").flex_1().min_w_0().h_full().overflow_y_scrollbar().child(list(view)))
      .child(v_flex().id("you-while").flex_none().w(340).h_full().overflow_y_scrollbar().border_l_1().border_color(COLORS.lineSoft).child(column));
  }
  return v_flex().id("you-page").flex_1().min_h_0().overflow_y_scrollbar().child(list(view)).child(v_flex().flex_none().border_t_1().border_color(COLORS.lineSoft).child(column));
}
