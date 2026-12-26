// The code of a step, over the full width: the files one under the other, each foldable, with its path and its added and removed lines. « Unifié »: one column; « côte à côte »: two columns that
// are the two halves of the SAME row, so they scroll together and a long line makes both halves as tall (a long line folds, the page never scrolls sideways). The text of a diff is drawn as text:
// no link, no image, and the engine has already turned every control or invisible character into a visible mark. Only the files that are open are drawn, and 300 lines of each at a time: the rest
// is said (« N lignes cachées ») and drawn on a click, never cut in silence.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { DiffLine } from "../../../../shared/src/console-engine/code-diff.ts";
import type { Cell, SplitRow } from "../ticket/diff-columns.ts";
import type { CodeBlock, FileCard } from "../ticket/review-model.ts";
import { COLORS, TONES } from "../theme.ts";
import { WORDS } from "../words.ts";
import { icon } from "./icon.ts";

const r = WORDS.review;
export type CodeHandlers = { onFile(key: string, open: boolean): void; onMore(key: string): void };
const ADD_BG = "#12301F", DEL_BG = "#3A1B1E", CODE_BG = "#0F1218";
const MONO = "monospace";

const bgOf = (kind: Cell["kind"] | DiffLine["kind"]): `#${string}` => (kind === "add" ? ADD_BG : kind === "del" ? DEL_BG : "#00000000");
const markOf = (kind: Cell["kind"] | DiffLine["kind"]): string => (kind === "add" ? "+" : kind === "del" ? "−" : " ");
const markColor = (kind: Cell["kind"] | DiffLine["kind"]): `#${string}` => (kind === "add" ? TONES.merge.fg : kind === "del" ? TONES.alert.fg : COLORS.faint);

const number = (n: number | null) => div().flex_none().w(40).text_size(12).font_family(MONO).text_color(COLORS.faint).child(n === null ? "" : String(n));
const text = (t: string, tail: boolean) => v_flex().flex_1().min_w_0().child(div().text_size(12.5).font_family(MONO).text_color(COLORS.text).child(t === "" ? " " : t))
  .children(tail ? [div().text_size(11).text_color(COLORS.faint).child(r.noEol)] : []);

function unifiedRow(l: DiffLine, i: number) {
  if (l.kind === "hunk") return h_flex().id(`u${i}`).w_full().px(12).py(3).bg(COLORS.page).child(div().min_w_0().text_size(12).font_family(MONO).text_color(COLORS.faint).child(l.text));
  return h_flex().id(`u${i}`).w_full().px(12).py(1).gap(8).items_start().bg(bgOf(l.kind))
    .child(number(l.kind === "add" ? l.new : l.old ?? l.new))
    .child(div().flex_none().w(12).text_size(12.5).font_family(MONO).text_color(markColor(l.kind)).child(markOf(l.kind)))
    .child(text(l.text, l.noEol === true));
}

const half = (c: Cell, id: string) => h_flex().id(id).flex_1().min_w_0().px(10).py(1).gap(8).items_start().bg(bgOf(c.kind))
  .child(number(c.n)).child(div().flex_none().w(12).text_size(12.5).font_family(MONO).text_color(markColor(c.kind)).child(c.kind === "empty" ? "" : markOf(c.kind)))
  .child(text(c.text, c.noEol));

function splitRow(row: SplitRow, i: number) {
  if (row.kind === "hunk") return h_flex().id(`s${i}`).w_full().px(12).py(3).bg(COLORS.page).child(div().min_w_0().text_size(12).font_family(MONO).text_color(COLORS.faint).child(row.text));
  return h_flex().id(`s${i}`).w_full().items_stretch()
    .child(half(row.left, `s${i}l`))
    .child(div().flex_none().w(1).bg(COLORS.line))
    .child(half(row.right, `s${i}r`));
}

function fileCard(f: FileCard, h: CodeHandlers, split: boolean) {
  const named = f.state !== "shown";
  const label = f.oldPath !== null && f.oldPath !== f.path ? `${f.path}  ·  ${r.renamed(f.oldPath)}` : f.path;
  const status = r.status[f.status] ?? "";
  const counts = h_flex().flex_none().gap(8)
    .children(f.added === null ? [] : [div().text_size(12).font_family(MONO).text_color(TONES.merge.fg).child(`+${f.added}`), div().text_size(12).font_family(MONO).text_color(TONES.alert.fg).child(`-${f.removed}`)]);
  const head = h_flex().id(`file-head-${f.key}`).w_full().px(14).py(9).gap(10).items_center().cursor_pointer().on_click(() => h.onFile(f.key, f.open))
    .child(div().flex_1().min_w_0().text_size(12.5).font_family(MONO).text_color(COLORS.text).child(label))
    .children(status === "" ? [] : [div().flex_none().text_size(11.5).text_color(COLORS.faint).child(status)])
    .child(counts).child(icon(f.open && !named ? "chevron-up" : "chevron-down", 14, COLORS.muted));
  const notes = [
    ...(named ? [div().px(14).py(8).text_size(12.5).text_color(COLORS.muted).child(r.fileState[f.state] ?? "")] : []),
    ...(f.cut ? [div().px(14).py(4).text_size(11.5).text_color(COLORS.faint).child(r.cut)] : []),
  ];
  const labels = split && f.open && !named ? [h_flex().w_full().border_t_1().border_color(COLORS.lineSoft)
    .child(div().flex_1().px(14).py(6).text_size(11).font_semibold().text_color(COLORS.faint).child(r.before)).child(div().flex_none().w(1).bg(COLORS.line))
    .child(div().flex_1().px(14).py(6).text_size(11).font_semibold().text_color(COLORS.faint).child(r.after))] : [];
  const rows = f.rows.split !== null ? f.rows.split.map(splitRow) : f.rows.unified !== null ? f.rows.unified.map(unifiedRow) : [];
  const body = f.open && !named ? [v_flex().w_full().border_t_1().border_color(COLORS.lineSoft).bg(CODE_BG).py(4).children(rows)] : [];
  const more = f.more > 0 ? [h_flex().id(`more-${f.key}`).w_full().px(14).py(8).border_t_1().border_color(COLORS.lineSoft).cursor_pointer().on_click(() => h.onMore(f.key))
    .child(div().text_size(12.5).font_semibold().text_color(COLORS.accentText).child(r.more(f.more)))] : [];
  return v_flex().id(`file-${f.key}`).flex_none().w_full().rounded(10).border_1().border_color(COLORS.line).bg(CODE_BG).overflow_hidden()
    .child(head).children(notes).children(labels).children(body).children(more);
}

export function codeBlock(b: CodeBlock, h: CodeHandlers, split: boolean) {
  const title = b.title === null ? [] : [div().text_size(12.5).font_semibold().text_color(COLORS.muted).child(b.title)];
  const said = [
    ...(b.state === "failed" ? [div().text_size(12.5).text_color(COLORS.warning).child(r.unreadable(b.error ?? ""))] : []),
    ...(b.missing !== null ? [div().text_size(12.5).text_color(COLORS.warning).child(r.notFetched(b.missing))] : []),
    ...b.hit.map((k) => div().text_size(12.5).text_color(COLORS.warning).child(r.hit[k] ?? "")),
    ...(b.state === "ready" && b.missing === null && b.files.length === 0 ? [div().text_size(12.5).text_color(COLORS.faint).child(r.nothing)] : []),
  ];
  return v_flex().id(`code-${b.subtask}`).flex_none().w_full().gap(8).children(title).children(said).children(b.files.map((f) => fileCard(f, h, split)));
}
