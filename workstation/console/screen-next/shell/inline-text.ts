// A line of text cut by its marks (ticket/document.ts `Span`): plain words, code in a small box, strong and emphasised words. Words of an agent, drawn as text: nothing here
// opens a link, loads an image or reads a mark again. A line with no mark is one text (it wraps by itself); a marked one is a row of words that wraps.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { Span } from "../ticket/document.ts";
import { COLORS, MONO } from "../theme.ts";

type Look = { size: number; color: `#${string}`; semibold?: boolean };

export function inlineText(spans: Span[], look: Look) {
  const base = () => { const d = div().text_size(look.size).text_color(look.color); return look.semibold === true ? d.font_semibold() : d; };
  // A `ticket` span is drawn as its words here (the opening of its ticket is the Pilot's bubble, in a later sub-task).
  if (spans.every((s) => s.mark === "plain" || s.mark === "ticket")) return base().child(spans.map((s) => s.text).join(""));
  const parts = spans.flatMap((s) => {
    if (s.mark === "code") return [div().flex_none().px(5).rounded(4).bg(COLORS.page).border_1().border_color(COLORS.lineSoft).text_size(look.size - 1).font_family(MONO).text_color(COLORS.text).child(s.text)];
    const words = s.text.split(/(?<= )/).filter((w) => w !== "");
    return words.map((w) => {
      const d = base().flex_none().whitespace_nowrap();
      return (s.mark === "strong" ? d.font_semibold().text_color(COLORS.text) : s.mark === "em" ? d.italic() : d).child(w);
    });
  });
  return h_flex().flex_wrap().items_center().gap_y(2).children(parts);
}

/** The words of a title on one line: never a mark of the Markdown (the title is the host's text, a ticket's or a brief's). */
export { plain as titleText } from "../ticket/document.ts";
