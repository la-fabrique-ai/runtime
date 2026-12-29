// A document drawn from its blocks (ticket/document.ts): headings, paragraphs, lists, tables, code, quotes. Plain text only: no element here opens a link
// or loads an image, whatever the text says. Sober, in one column.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { outline, type Block, type Span } from "../ticket/document.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { inlineText } from "./inline-text.ts";
import { shape } from "./skeleton.ts";

const HEADING = { 1: 20, 2: 16, 3: 14 } as const;
export const DOC_WIDTH = 760;
const OUTLINE_WIDTH = 220;

export function block(b: Block, i: number) {
  switch (b.kind) {
    case "heading": {
      const head = v_flex().id(`doc-${i}`).pt(b.level === 1 ? 6 : 14).pb(b.level === 2 ? 6 : 0).gap(6).child(inlineText(b.spans, { size: HEADING[b.level], color: COLORS.text, semibold: true }));
      return b.level === 2 ? head.border_b_1().border_color(COLORS.lineSoft) : head;
    }
    case "paragraph": return v_flex().id(`doc-${i}`).child(inlineText(b.spans, { size: 13.5, color: COLORS.text }));
    case "rule": return div().id(`doc-${i}`).h(1).w_full().bg(COLORS.line);
    case "cut": return div().id(`doc-${i}`).p(8).rounded(6).bg(COLORS.page).border_1().border_color(COLORS.line).text_size(12.5).text_color(COLORS.muted).child(b.text);
    case "quote": return v_flex().id(`doc-${i}`).px(12).py(8).rounded(6).border_l_2().border_color(COLORS.accent).bg(COLORS.accentSoft).child(inlineText(b.spans, { size: 13.5, color: COLORS.text }));
    case "code": return div().id(`doc-${i}`).p(10).rounded(8).bg(COLORS.page).border_1().border_color(COLORS.lineSoft).text_size(12).font_family(MONO).text_color(COLORS.text).child(b.text);
    case "list": return v_flex().id(`doc-${i}`).gap(3).children(b.items.map((item, j) =>
      h_flex().id(`doc-${i}-${j}`).gap(8).items_start().pl(item.depth * 16)
        .child(div().flex_none().w(item.mark === "•" ? 10 : 22).text_size(13.5).text_color(COLORS.faint).child(item.mark))
        .child(v_flex().flex_1().min_w_0().child(inlineText(item.spans, { size: 13.5, color: COLORS.text })))));
    case "table": {
      const row = (cells: Span[][], head: boolean, j: number) => h_flex().id(`doc-${i}-r${j}`).w_full().border_b_1().border_color(COLORS.lineSoft)
        .children(cells.map((c, k) => v_flex().id(`doc-${i}-r${j}c${k}`).flex_1().min_w_0().px(8).py(5).child(inlineText(c, { size: 12.5, color: head ? COLORS.faint : COLORS.text }))));
      return v_flex().id(`doc-${i}`).w_full().rounded(8).border_1().border_color(COLORS.line).bg(COLORS.card).child(row(b.headSpans, true, -1)).children(b.rowsSpans.map((r, j) => row(r, false, j)));
    }
  }
}

/** `beside`: the outline is on its right, so the text takes the room that is left, up to the reading width. */
export const documentView = (blocks: Block[], beside = false) => (beside ? v_flex().id("document").flex_1().min_w_0() : v_flex().id("document").flex_none().w_full())
  .max_w(DOC_WIDTH).gap(10).children(blocks.map(block));
/** Grey shapes of a text's size while it is read. */
export const documentShape = () => v_flex().id("document-shape").flex_none().gap(10).child(shape(280, 20)).child(shape(640, 13)).child(shape(600, 13)).child(shape(560, 13)).child(shape(300, 16)).child(shape(620, 13));

/** The outline: the document's headings, one per line, on its right. Not a link (nothing scrolls to it): the reader sees the document's shape. Absent when the document has no heading. */
export function documentOutline(blocks: Block[]) {
  const heads = outline(blocks);
  if (heads.length === 0) return null;
  return v_flex().id("document-outline").flex_none().w(OUTLINE_WIDTH).gap(10).pl(14).border_l_2().border_color(COLORS.lineSoft)
    .child(div().text_size(11).font_semibold().text_color(COLORS.faint).child(WORDS.docs.outline))
    .children(heads.map((h, k) => div().id(`document-outline-${k}`).pl(h.level === 3 ? 10 : 0).text_size(12.5).text_color(k === 0 ? COLORS.text : COLORS.muted).child(h.text)));
}
