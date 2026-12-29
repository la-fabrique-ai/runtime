// « Le sort de chaque sous-tâche, si vous approuvez »: one line per item of the changed plan. The fate and its colour come from the code the forge
// calculated; the sentence from the fate and from whether the mission runs; the title is a datum. It takes the place of the list of sub-tasks.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { FateRow } from "../ticket/plan-change.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { quote } from "./follow-head.ts";
import type { SubtaskHandlers } from "./follow-subtasks.ts";

function line(row: FateRow, handlers: SubtaskHandlers) {
  const tone = TONES[row.tone];
  const key = row.id ?? "new";
  const meta = row.line === null ? WORDS.follow.planChange.noSubtask : [row.line.repository, row.line.state, row.line.executor, row.line.duration].filter((x): x is string => x !== null && x !== "").join(" · ");
  const text = v_flex().flex_1().min_w_0().gap(3)
    .child(h_flex().gap(8).items_start().children(row.id === null ? [] : [div().flex_none().text_size(12).font_semibold().text_color(COLORS.faint).child(row.id)]).child(div().flex_1().min_w_0().text_size(14).text_color(COLORS.text).child(row.title)))
    .child(div().w_full().min_w_0().text_size(12).text_color(COLORS.faint).child(`${meta} · ${row.does}`));
  const report = row.line?.report ?? null;
  return v_flex().id(`fate-${key}`).flex_none().py(12).gap(8).border_b_1().border_color(COLORS.lineSoft)
    .child(h_flex().gap(10).items_center().child(text)
      .child(h_flex().flex_none().h(22).px(8).rounded(6).items_center().text_size(12).font_semibold().text_color(tone.fg).bg(tone.bg).child(row.fate))
      .children(report === null || row.id === null ? [] : [button(`fate-report-${row.id}`, handlers.reportOpen(row.id) ? WORDS.follow.subtasks.reportHide : WORDS.follow.subtasks.report, {}, () => handlers.onReport(row.id!))]))
    .children(report !== null && row.id !== null && handlers.reportOpen(row.id) ? [quote(report.text === "" ? WORDS.follow.subtasks.noReport : report.text)] : []);
}

export function followFates(rows: FateRow[], handlers: SubtaskHandlers) {
  return v_flex().id("follow-fates").flex_none().gap(4)
    .child(div().flex_none().text_size(11).font_semibold().text_color(COLORS.faint).child(WORDS.follow.planChange.listTitle.toUpperCase()))
    .children(rows.map((r) => line(r, handlers)));
}
