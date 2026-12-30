// A line of text cut by its marks (ticket/document.ts `Span`): plain words, code in a small box, strong and emphasised words. Words of an agent, drawn as text: nothing here
// opens a link, loads an image or reads a mark again. A line with no mark is one text (it wraps by itself); a marked one is a row of words that wraps.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { Span } from "../ticket/document.ts";
import { COLORS, MONO } from "../theme.ts";

type Look = { size: number; color: `#${string}`; semibold?: boolean };
/** The compact reading (a Pilot's bubble): a known ticket's key opens that ticket (`onTicket`), nothing else is a link; a word longer than `cut` characters is cut in pieces. `scope` makes the ids of the links. */
export type Compact = { scope: string; onTicket(key: string): void; cut: number };

const pieces = (word: string, cut: number): string[] => (word.length <= cut ? [word] : (word.match(new RegExp(`.{1,${cut}}`, "gsu")) ?? [word]));

export function inlineText(spans: Span[], look: Look, compact?: Compact) {
  const base = () => { const d = div().text_size(look.size).text_color(look.color); return look.semibold === true ? d.font_semibold() : d; };
  // A `ticket` span is its words, unless the reading is compact: then it is the one thing that acts, and opens its ticket. A compact reading is always a row of words (it cuts the long ones).
  if (compact === undefined && spans.every((s) => s.mark === "plain" || s.mark === "ticket")) return base().child(spans.map((s) => s.text).join(""));
  let links = 0;
  const parts = spans.flatMap((s) => {
    if (s.mark === "ticket" && compact !== undefined) {
      const key = s.key;
      return [base().id(`${compact.scope}-t${links++}`).flex_none().whitespace_nowrap().font_semibold().text_color(COLORS.accentText).cursor_pointer().hover((st) => st.text_color("#FFFFFF")).on_click(() => compact.onTicket(key)).child(s.text)];
    }
    if (s.mark === "code") return (compact === undefined ? [s.text] : pieces(s.text, compact.cut)).map((t) => div().flex_none().px(5).rounded(4).bg(COLORS.page).border_1().border_color(COLORS.lineSoft).text_size(look.size - 1).font_family(MONO).text_color(COLORS.text).child(t));
    const words = s.text.split(/(?<= )/).filter((w) => w !== "").flatMap((w) => (compact === undefined ? [w] : pieces(w, compact.cut)));
    return words.map((w) => {
      const d = base().flex_none().whitespace_nowrap();
      return (s.mark === "strong" ? d.font_semibold().text_color(COLORS.text) : s.mark === "em" ? d.italic() : d).child(w);
    });
  });
  return h_flex().flex_wrap().items_center().gap_y(2).children(parts);
}

/** The words of a title on one line: never a mark of the Markdown (the title is the host's text, a ticket's or a brief's). */
export { plain as titleText } from "../ticket/document.ts";
