// A document drawn from its blocks (ticket/document.ts): headings, paragraphs, lists, tables, code, quotes. Plain text only: no element here opens a link
// or loads an image, whatever the text says. Sober, in one column.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { outline, type Block, type Span } from "../ticket/document.ts";
import { COLORS, MONO } from "../theme.ts";
import { WORDS } from "../words.ts";
import { inlineText, type Compact } from "./inline-text.ts";
import { shape } from "./skeleton.ts";

const HEADING = { 1: 20, 2: 16, 3: 14 } as const;
export const DOC_WIDTH = 760;
const OUTLINE_WIDTH = 220;

/** The compact drawing of the same blocks (a Pilot's bubble): no reading width, no outline; `width` is the room of the bubble's text. */
export type Bubble = Compact & { width: number };
const CODE_PAD = 10;

export function block(b: Block, i: number, bubble?: Bubble) {
  const p = bubble === undefined ? "doc" : bubble.scope, size = bubble === undefined ? 13.5 : 13, compact: Compact | undefined = bubble;
  switch (b.kind) {
    case "heading": {
      const head = v_flex().id(`${p}-${i}`).pt(b.level === 1 ? 6 : 14).pb(b.level === 2 ? 6 : 0).gap(6).child(inlineText(b.spans, { size: bubble === undefined ? HEADING[b.level] : Math.min(HEADING[b.level], 14), color: COLORS.text, semibold: true }, compact));
      return b.level === 2 ? head.border_b_1().border_color(COLORS.lineSoft) : head;
    }
    case "paragraph": return v_flex().id(`${p}-${i}`).child(inlineText(b.spans, { size, color: COLORS.text }, compact));
    case "rule": return div().id(`${p}-${i}`).h(1).w_full().bg(COLORS.line);
    case "cut": return div().id(`${p}-${i}`).p(8).rounded(6).bg(COLORS.page).border_1().border_color(COLORS.line).text_size(12.5).text_color(COLORS.muted).child(b.text);
    case "quote": return v_flex().id(`${p}-${i}`).px(12).py(8).rounded(6).border_l_2().border_color(COLORS.accent).bg(COLORS.accentSoft).child(inlineText(b.spans, { size, color: COLORS.text }, compact));
    case "code":
      if (bubble !== undefined) return div().id(`${p}-${i}`).max_w(bubble.width).min_w_0().overflow_x_scroll().p(CODE_PAD).rounded(8).bg(COLORS.page).border_1().border_color(COLORS.lineSoft).text_size(12).font_family(MONO).text_color(COLORS.text)
        .child(div().flex_none().whitespace_nowrap().child(b.text));
      return div().id(`${p}-${i}`).p(10).rounded(8).bg(COLORS.page).border_1().border_color(COLORS.lineSoft).text_size(12).font_family(MONO).text_color(COLORS.text).child(b.text);
    case "list": return v_flex().id(`${p}-${i}`).gap(3).children(b.items.map((item, j) =>
      h_flex().id(`${p}-${i}-${j}`).gap(8).items_start().pl(item.depth * 16)
        .child(div().flex_none().w(item.mark === "•" ? 10 : 22).text_size(size).text_color(COLORS.faint).child(item.mark))
        .child(v_flex().flex_1().min_w_0().child(inlineText(item.spans, { size, color: COLORS.text }, compact)))));
    case "table": {
      const row = (cells: Span[][], head: boolean, j: number) => h_flex().id(`${p}-${i}-r${j}`).w_full().border_b_1().border_color(COLORS.lineSoft)
        .children(cells.map((c, k) => v_flex().id(`${p}-${i}-r${j}c${k}`).flex_1().min_w_0().px(8).py(5).child(inlineText(c, { size: 12.5, color: head ? COLORS.faint : COLORS.text }, compact))));
      return v_flex().id(`${p}-${i}`).w_full().rounded(8).border_1().border_color(COLORS.line).bg(COLORS.card).child(row(b.headSpans, true, -1)).children(b.rowsSpans.map((r, j) => row(r, false, j)));
    }
  }
}

/** A text of a bubble (the Pilot's message) drawn by the same blocks, in the room of `bubble.width`. */
export const bubbleView = (blocks: Block[], bubble: Bubble) => v_flex().id(`${bubble.scope}`).max_w(bubble.width).min_w_0().gap(6).children(blocks.map((b, i) => block(b, i, bubble)));

/** `beside`: the outline is on its right, so the text takes the room that is left, up to the reading width. */
export const documentView = (blocks: Block[], beside = false) => (beside ? v_flex().id("document").flex_1().min_w_0() : v_flex().id("document").flex_none().w_full())
  .max_w(DOC_WIDTH).gap(10).children(blocks.map((b, i) => block(b, i)));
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
