// A document drawn from its blocks (ticket/document.ts): headings, paragraphs, lists, tables, code, quotes. Plain text only: no element here opens a link
// or loads an image, whatever the text says. Sober, in one column.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import type { Block } from "../ticket/document.ts";
import { COLORS } from "../theme.ts";
import { shape } from "./skeleton.ts";

const HEADING = { 1: 20, 2: 16, 3: 14 } as const;
export const DOC_WIDTH = 760;

export function block(b: Block, i: number) {
  switch (b.kind) {
    case "heading": return div().id(`doc-${i}`).pt(b.level === 1 ? 6 : 4).text_size(HEADING[b.level]).font_semibold().text_color(COLORS.text).child(b.text);
    case "paragraph": return div().id(`doc-${i}`).text_size(13.5).text_color(COLORS.text).child(b.text);
    case "rule": return div().id(`doc-${i}`).h(1).w_full().bg(COLORS.line);
    case "cut": return div().id(`doc-${i}`).p(8).rounded(6).bg(COLORS.page).border_1().border_color(COLORS.line).text_size(12.5).text_color(COLORS.muted).child(b.text);
    case "quote": return div().id(`doc-${i}`).pl(10).border_l_2().border_color(COLORS.line).text_size(13).text_color(COLORS.muted).child(b.text);
    case "code": return div().id(`doc-${i}`).p(10).rounded(8).bg(COLORS.page).border_1().border_color(COLORS.lineSoft).text_size(12).font_family("monospace").text_color(COLORS.text).child(b.text);
    case "list": return v_flex().id(`doc-${i}`).gap(3).children(b.items.map((item, j) =>
      h_flex().id(`doc-${i}-${j}`).gap(8).items_start().pl(item.depth * 16)
        .child(div().flex_none().w(item.mark === "•" ? 10 : 22).text_size(13.5).text_color(COLORS.faint).child(item.mark))
        .child(div().flex_1().min_w_0().text_size(13.5).text_color(COLORS.text).child(item.text))));
    case "table": {
      const row = (cells: string[], head: boolean, j: number) => h_flex().id(`doc-${i}-r${j}`).w_full().border_b_1().border_color(COLORS.lineSoft)
        .children(cells.map((c, k) => div().id(`doc-${i}-r${j}c${k}`).flex_1().min_w_0().px(8).py(5).text_size(12.5).text_color(head ? COLORS.faint : COLORS.text).child(c)));
      return v_flex().id(`doc-${i}`).w_full().rounded(8).border_1().border_color(COLORS.line).bg(COLORS.card).child(row(b.head, true, -1)).children(b.rows.map((r, j) => row(r, false, j)));
    }
  }
}

export const documentView = (blocks: Block[]) => v_flex().id("document").flex_none().w_full().max_w(DOC_WIDTH).gap(10).children(blocks.map(block));
/** Grey shapes of a text's size while it is read. */
export const documentShape = () => v_flex().id("document-shape").flex_none().gap(10).child(shape(280, 20)).child(shape(640, 13)).child(shape(600, 13)).child(shape(560, 13)).child(shape(300, 16)).child(shape(620, 13));
