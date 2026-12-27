// A text as a readable document: headings, paragraphs, lists, tables, code, quotes, rules. Written here and not given to `TextView.markdown`: that view
// opens a link it finds and may load an image, and the text is an agent's (a datum: no link of it is clickable, no image of it is loaded). Inline marks are
// removed (`**`, `` ` ``, links become their words, images their alt text), so what the human reads is plain text. No Herdr in it.
import { WORDS } from "../words.ts";

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: { text: string; depth: number; mark: string }[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "code"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "rule" }
  /** The last block of a document the screen did not draw to the end: what is missing and where to read it (never a cut left unsaid). */
  | { kind: "cut"; text: string };

/** The most a document draws: the engine bounds the text, this is the screen's own bound for what it builds. */
export const MAX_BLOCKS = 600;

/**
 * The most the inline patterns read at once. The link and image patterns are quadratic on a long run of `[` with no `]` (and others on a run of `<http://`, of `**`):
 * a text is read in pieces of this size, cut at a space where there is one, so the cost is linear in the text and nothing of it is dropped. A mark cut between two
 * pieces stays as plain text (a link is never made of two pieces, so no address of it is ever hidden or opened: it is shown).
 */
const PIECE = 500;

/** The text in pieces of at most `PIECE` characters, cut at the last space of a piece when there is one in its second half; the pieces joined are the text. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  while (text.length - from > PIECE) {
    // Searched in the second half of the piece only: the cost of a piece is its size, whatever came before it.
    let cut = from + PIECE - 1;
    while (cut >= from + PIECE / 2 && text[cut] !== " ") cut--;
    if (cut < from + PIECE / 2) {
      cut = from + PIECE;
      // Never between the two halves of a character outside the basic plane.
      const last = text.charCodeAt(cut - 1);
      if (last >= 0xd800 && last <= 0xdbff) cut--;
    } else cut++;
    out.push(text.slice(from, cut));
    from = cut;
  }
  out.push(text.slice(from));
  return out;
}

function inline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]*)>/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=$|[\s).,;:!?])/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1");
}

/** Plain words of a line: no emphasis marks, a link is its words (the address is dropped), an image its alt text, a code span its text. All of the text is kept. */
export function plain(text: string): string {
  return pieces(text).map(inline).join("").trim();
}

const cells = (line: string): string[] => {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((c) => plain(c.replace(/\\\|/g, "|")));
};
// The line patterns below are written so that no run of spaces or of a mark makes them quadratic (a manual cut, a test on the cells, not a nested repeat).
const isSeparator = (line: string) => {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return line.includes("-") && inner.split("|").every((c) => /^:?-{2,}:?$/.test(c.trim()));
};
const isRule = (line: string) => /^([-*_])\1{2,}$/.test(line.replace(/\s/g, ""));
/** A heading line: its marks and its words, the closing `#`s removed. */
function headingOf(line: string): { level: number; text: string } | null {
  const m = line.match(/^(#{1,6})\s+/);
  if (m === null) return null;
  // The closing `#`s are scanned from the end: an unanchored /#+$/ is quadratic on a run of `#`.
  let end = line.trimEnd().length;
  const start = m[0].length;
  while (end > start && line[end - 1] === "#") end--;
  return { level: m[1]!.length, text: line.slice(start, end).trimEnd() };
}
const isRow = (line: string) => line.includes("|");

export function parseDocument(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => { if (paragraph.length > 0) { out.push({ kind: "paragraph", text: plain(paragraph.join(" ")) }); paragraph = []; } };
  let left = 0;
  for (let i = 0; i < lines.length; i++) {
    if (out.length >= MAX_BLOCKS) { left = lines.length - i; break; }
    const line = lines[i]!;
    const fence = line.match(/^\s*(```|~~~)/);
    if (fence !== null) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!); i++) body.push(lines[i]!);
      out.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    if (line.trim() === "") { flush(); continue; }
    const heading = headingOf(line);
    if (heading !== null) { flush(); out.push({ kind: "heading", level: Math.min(3, heading.level) as 1 | 2 | 3, text: plain(heading.text) }); continue; }
    if (isRule(line)) { flush(); out.push({ kind: "rule" }); continue; }
    if (isRow(line) && i + 1 < lines.length && isSeparator(lines[i + 1]!)) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.trim() !== "" && isRow(lines[i]!); i++) rows.push(cells(lines[i]!));
      i--;
      out.push({ kind: "table", head, rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]!); i++) body.push(lines[i]!.replace(/^\s*>\s?/, ""));
      i--;
      out.push({ kind: "quote", text: plain(body.join(" ")) });
      continue;
    }
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (item !== null) {
      flush();
      const items: { text: string; depth: number; mark: string }[] = [];
      for (; i < lines.length; i++) {
        const m = lines[i]!.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m === null) {
          // A line continuing the item above (indented, not blank): its words join it.
          if (lines[i]!.trim() !== "" && /^\s{2,}\S/.test(lines[i]!) && items.length > 0) { items.at(-1)!.text += ` ${plain(lines[i]!)}`; continue; }
          break;
        }
        const ordered = /\d/.test(m[2]!);
        items.push({ text: plain(m[3]!), depth: Math.min(3, Math.floor(m[1]!.replace(/\t/g, "  ").length / 2)), mark: ordered ? m[2]! : "•" });
      }
      i--;
      out.push({ kind: "list", items });
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  // The one bound left: the blocks drawn. Said at the cut, with what is missing and where the whole text is read.
  if (left > 0) out.push({ kind: "cut", text: WORDS.docs.cut(left) });
  return out;
}
