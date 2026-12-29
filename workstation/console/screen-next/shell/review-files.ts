// « Fichiers »: every file the ticket changes, by repository then by sub-task, each with the numbers of the steps that name it; a filter by name above (a field of plain text); a click on a file
// opens its diff below, in the same code view as the steps' (review-code.ts). A file too big or binary is named in its card, never cut in silence; a list too long says how many are not listed.
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, type InputState } from "gpui-base";
import type { FileRow, FilesModel } from "../ticket/review-model.ts";
import { COLORS, MONO, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { titleText } from "./inline-text.ts";

const r = WORDS.review;
export type FilesHandlers = { onPickFile(subtask: string, path: string): void };

function row(f: FileRow, h: FilesHandlers) {
  const counts = f.added === null ? [] : [div().flex_none().text_size(12).font_family(MONO).text_color(TONES.merge.fg).child(`+${f.added}`), div().flex_none().text_size(12).font_family(MONO).text_color(TONES.alert.fg).child(`-${f.removed}`)];
  return h_flex().id(`files-row-${f.subtask}-${f.path}`).w_full().px(12).py(6).gap(10).items_center().cursor_pointer().bg(f.selected ? COLORS.card : "#00000000")
    .hover((s) => s.bg(COLORS.card)).on_click(() => h.onPickFile(f.subtask, f.path))
    .child(div().flex_1().min_w_0().text_size(12.5).font_family(MONO).text_color(COLORS.text).child(f.path))
    .child(div().flex_none().text_size(11.5).text_color(COLORS.faint).child(r.inStep(f.steps)))
    .children(counts);
}

export function filesList(m: FilesModel, field: InputState | null, h: FilesHandlers) {
  const groups = m.groups.map((g) => v_flex().id(`files-repo-${g.repository}`).w_full().gap(6)
    .child(div().text_size(12).font_semibold().text_color(COLORS.muted).child(r.repo(g.repository)))
    .children(g.subtasks.map((s) => v_flex().id(`files-sub-${s.id}`).w_full().rounded(10).border_1().border_color(COLORS.line).bg("#0F1218").overflow_hidden()
      .child(h_flex().w_full().px(12).py(7).gap(8).border_b_1().border_color(COLORS.lineSoft)
        .child(div().flex_1().min_w_0().text_size(12.5).font_semibold().text_color(COLORS.text).child(`${s.id} · ${titleText(s.title)}`))
        .children(s.state === "ready" ? [] : [div().flex_none().text_size(11.5).text_color(COLORS.faint).child(s.state === "loading" ? r.subtaskLoading : r.subtaskBlocked)]))
      .children(s.rows.map((f) => row(f, h)))
      .children(s.more > 0 ? [div().px(12).py(6).text_size(12).text_color(COLORS.warning).child(r.rowsMore(s.more))] : []))));
  const said = m.total === 0 ? r.filesEmpty : m.matching === 0 ? r.filesNone : m.selected === null ? r.pick : "";
  return v_flex().id("review-files").flex_none().w_full().gap(10)
    .child(h_flex().w_full().gap(10).items_center()
      .child(div().flex_1().min_w_0().max_w(420).child(field === null ? div() : Input.new(field)))
      .child(div().id("files-count").text_size(12.5).text_color(COLORS.muted).child(r.filesShown(m.matching, m.total))))
    .children(groups)
    .children(said === "" ? [] : [div().text_size(12.5).text_color(COLORS.muted).child(said)]);
}
