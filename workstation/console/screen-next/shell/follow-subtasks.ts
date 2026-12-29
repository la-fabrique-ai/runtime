// The sub-tasks, one line each: number and title, repository, executor, duration, state; « Compte rendu » when the forge filed one (it opens under the
// line, as a quote); « Annuler la sous-tâche » when the host offers it. At 960 px the gestures go under the text. No count of commits.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { SubtaskRow } from "../ticket/subtasks.ts";
import type { ShellWidths } from "../state/widths.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { button } from "./button.ts";
import { quote } from "./follow-head.ts";
import { shape } from "./skeleton.ts";

export type SubtaskHandlers = { onReport(id: string): void; onCancel(id: string): void; reportOpen(id: string): boolean };

const SKELETON = 2;

function line(row: SubtaskRow, widths: ShellWidths, busy: string | null, handlers: SubtaskHandlers) {
  const tone = TONES[row.tone];
  const meta = [row.repository, row.executor, row.duration, row.kind, row.resolves, row.pr].filter((x): x is string => x !== null && x !== "").join(" · ");
  const gestures = h_flex().gap(8).items_center()
    .children(row.report === null ? [] : [button(`subtask-report-${row.id}`, handlers.reportOpen(row.id) ? WORDS.follow.subtasks.reportHide : WORDS.follow.subtasks.report, {}, () => handlers.onReport(row.id))])
    .children(row.cancel === null ? [] : [button(`subtask-cancel-${row.id}`, WORDS.follow.subtasks.cancel, { disabled: busy !== null }, () => handlers.onCancel(row.id))]);
  const text = v_flex().flex_1().min_w_0().gap(3)
    .child(h_flex().gap(8).items_start().child(div().flex_none().text_size(12).font_semibold().text_color(COLORS.faint).child(row.id)).child(div().flex_1().min_w_0().text_size(14).text_color(COLORS.text).child(row.title)))
    .child(div().w_full().min_w_0().text_size(12).text_color(COLORS.faint).child(meta));
  const state = h_flex().flex_none().h(22).px(8).rounded(6).items_center().text_size(12).font_semibold().text_color(tone.fg).bg(tone.bg).child(row.state);
  const top = widths.gesturesBelow
    ? v_flex().gap(8).child(h_flex().gap(10).items_start().child(text).child(state)).child(gestures)
    : h_flex().gap(10).items_start().child(text).child(state).child(gestures);
  return v_flex().id(`subtask-${row.id}`).flex_none().py(12).gap(8).border_b_1().border_color(COLORS.lineSoft).child(top)
    .children(row.report !== null && handlers.reportOpen(row.id) ? [quote(row.report.text === "" ? WORDS.follow.subtasks.noReport : row.report.text)] : []);
}

export function followSubtasks(rows: SubtaskRow[] | null, widths: ShellWidths, busy: string | null, handlers: SubtaskHandlers) {
  const head = div().flex_none().text_size(11).font_semibold().text_color(COLORS.faint).child(`${WORDS.follow.subtasks.title.toUpperCase()}${rows === null ? "" : ` · ${rows.length}`}`);
  const body = rows === null
    ? Array.from({ length: SKELETON }, () => v_flex().flex_none().py(12).gap(6).child(shape(300, 14)).child(shape(200, 10)))
    : rows.length === 0 ? [div().py(12).text_size(13).text_color(COLORS.faint).child(WORDS.follow.subtasks.none)] : rows.map((r) => line(r, widths, busy, handlers));
  return v_flex().id("follow-subtasks").flex_none().gap(4).child(head).children(body);
}
