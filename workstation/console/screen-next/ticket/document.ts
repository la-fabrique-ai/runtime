// A text as a readable document: headings, paragraphs, lists, tables, code, quotes, rules. Written here and not given to `TextView.markdown`: that view
// opens a link it finds and may load an image, and the text is an agent's (a datum: no link of it is clickable, no image of it is loaded). Inline marks are
// removed (`**`, `` ` ``, links become their words, images their alt text), so what the human reads is plain text. No Herdr in it.
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { WORDS } from "../words.ts";

/**
 * A run of a line: plain words, a code span, strong or emphasised words. Always text: a span has no address, no image, no behaviour.
 * The one more kind is `ticket` (only where the caller names the tickets the console knows): its `text` is the key as written, `key` the ticket it opens.
 */
export type Span = { text: string; mark: "plain" | "code" | "strong" | "em" } | { text: string; mark: "ticket"; key: string };

/**
 * How a text is read. A document has none (links lose their address, no ticket is a link). A message of the Pilot is read with `addresses` (an address stays as
 * text, never dropped, never a link or an image) and `tickets`, the keys the console holds: only a whole `T-<n>` among them becomes a `ticket` span.
 */
export type ReadOptions = { tickets?: ReadonlySet<string>; addresses?: boolean };

/** Each block keeps `text` (the plain words, marks removed) and `spans` (the same words cut by their marks, for the drawing). */
export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string; spans: Span[] }
  | { kind: "paragraph"; text: string; spans: Span[] }
  | { kind: "list"; items: { text: string; spans: Span[]; depth: number; mark: string }[] }
  | { kind: "table"; head: string[]; rows: string[][]; headSpans: Span[][]; rowsSpans: Span[][][] }
  | { kind: "code"; text: string }
  | { kind: "quote"; text: string; spans: Span[] }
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

const push = (out: Span[], span: Span) => {
  if (span.text === "") return;
  const last = out.at(-1);
  if (last !== undefined && last.mark === span.mark && span.mark !== "code" && span.mark !== "ticket") last.text += span.text;
  else out.push({ ...span });
};

// A key standing alone: not inside a word, a path, an address, a branch name (`agent/T-1.2`), a sub-task (`T-12.3`) or a longer key.
const KEY = /(?<![\w/.:#@~-])[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}(?![\w/-]|\.\w)/g;

/** The words of a span cut at the keys of known tickets; a code span and any text with no known key are returned as they are. */
function withTickets(spans: Span[], tickets: ReadonlySet<string>): Span[] {
  if (tickets.size === 0) return spans;
  const out: Span[] = [];
  for (const span of spans) {
    if (span.mark === "code" || span.mark === "ticket") { out.push(span); continue; }
    let at = 0;
    for (const m of span.text.matchAll(KEY)) {
      if (!isTicketId(m[0]) || !tickets.has(m[0])) continue;
      push(out, { text: span.text.slice(at, m.index), mark: span.mark });
      out.push({ text: m[0], mark: "ticket", key: m[0] });
      at = m.index + m[0].length;
    }
    push(out, { text: span.text.slice(at), mark: span.mark });
  }
  return out;
}

/** Words outside a code span: links become their words (the address is dropped), images their alt text, then strong and emphasis marks cut the words into spans. */
function rich(text: string, addresses: boolean): Span[] {
  // With `addresses` the address of a link or an image stays in the words, as text (never a link, never loaded); without, it is dropped.
  const shown = (words: string, address: string) => (!addresses ? words : words === "" ? address : words === address ? words : `${words} (${address})`);
  const words = text
    .replace(/!\[([^\]]*)\]\(([^)]*)\)/g, (_m, alt: string, address: string) => shown(alt, address))
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, (_m, label: string, address: string) => shown(label, address))
    .replace(/<(https?:\/\/[^>\s]*)>/g, "$1")
    .replace(/~~(.+?)~~/g, "$1");
  const out: Span[] = [];
  const emphasis = (part: string, mark: "plain" | "strong") => {
    let at = 0;
    for (const m of part.matchAll(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=$|[\s).,;:!?])/g)) {
      push(out, { text: part.slice(at, m.index) + m[1]!, mark });
      push(out, { text: m[2]!, mark: mark === "strong" ? "strong" : "em" });
      at = m.index + m[0].length;
    }
    push(out, { text: part.slice(at), mark });
  };
  let at = 0;
  for (const m of words.matchAll(/(\*\*|__)(.+?)\1/g)) {
    emphasis(words.slice(at, m.index), "plain");
    emphasis(m[2]!, "strong");
    at = m.index + m[0].length;
  }
  emphasis(words.slice(at), "plain");
  return out;
}

/**
 * One piece of a line as spans. A backtick run closed by a run of the same length makes a code span; one that is not closed is dropped (the words around it stay):
 * a backtick of the Markdown is never shown as it is.
 */
function spansOfPiece(s: string, addresses: boolean): Span[] {
  const out: Span[] = [];
  let from = 0;
  let i = 0;
  const flush = (to: number) => { for (const span of rich(s.slice(from, to), addresses)) push(out, span); };
  while (i < s.length) {
    if (s[i] !== "`") { i++; continue; }
    let j = i;
    while (s[j] === "`") j++;
    const run = j - i;
    let close = -1;
    for (let k = j; k < s.length;) {
      const n = s.indexOf("`", k);
      if (n < 0) break;
      let m = n;
      while (s[m] === "`") m++;
      if (m - n === run) { close = n; break; }
      k = m;
    }
    flush(i);
    if (close < 0) { from = j; i = j; continue; }
    let body = s.slice(j, close);
    if (body.length > 1 && body.startsWith(" ") && body.endsWith(" ") && body.trim() !== "") body = body.slice(1, -1);
    push(out, { text: body, mark: "code" });
    i = close + run;
    from = i;
  }
  flush(s.length);
  return out;
}

/** The spans of a line, trimmed at both ends. All of the text is kept (a link keeps its words, a mark is dropped). */
export function spansOf(text: string, options: ReadOptions = {}): Span[] {
  const out: Span[] = [];
  for (const piece of pieces(text)) for (const span of spansOfPiece(piece, options.addresses === true)) push(out, span);
  const first = out[0];
  if (first !== undefined && first.mark !== "code") first.text = first.text.trimStart();
  const last = out.at(-1);
  if (last !== undefined && last.mark !== "code") last.text = last.text.trimEnd();
  return withTickets(out.filter((s) => s.text !== ""), options.tickets ?? new Set());
}

/** Plain words of a line: no marks, a link is its words (the address is dropped), an image its alt text, a code span its text, and never a backtick of the Markdown. */
export function plain(text: string): string {
  return spansOf(text).map((s) => s.text).join("");
}

const inlineOf = (text: string, options: ReadOptions = {}): { text: string; spans: Span[] } => { const spans = spansOf(text, options); return { text: spans.map((s) => s.text).join(""), spans }; };

/** The headings a reader jumps between: the second and third levels, else the first. */
export function outline(blocks: Block[]): { index: number; level: 1 | 2 | 3; text: string }[] {
  const heads = blocks.flatMap((b, index) => (b.kind === "heading" ? [{ index, level: b.level, text: b.text }] : []));
  const deep = heads.filter((h) => h.level > 1);
  return deep.length > 0 ? deep : heads;
}

const cells = (line: string): string[] => {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, "|"));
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

/**
 * The blocks of a text. The same parser reads a document and a message of the Pilot (`options` is the only difference); a text is read once, in pieces,
 * and never gives more than `MAX_BLOCKS` blocks and a last `cut`.
 */
export function parseDocument(source: string, options: ReadOptions = {}): Block[] {
  const inline = (text: string) => inlineOf(text, options);
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => { if (paragraph.length > 0) { out.push({ kind: "paragraph", ...inline(paragraph.join(" ")) }); paragraph = []; } };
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
    if (heading !== null) { flush(); out.push({ kind: "heading", level: Math.min(3, heading.level) as 1 | 2 | 3, ...inline(heading.text) }); continue; }
    if (isRule(line)) { flush(); out.push({ kind: "rule" }); continue; }
    if (isRow(line) && i + 1 < lines.length && isSeparator(lines[i + 1]!)) {
      flush();
      const head = cells(line).map(inline);
      const rows: { text: string; spans: Span[] }[][] = [];
      for (i += 2; i < lines.length && lines[i]!.trim() !== "" && isRow(lines[i]!); i++) rows.push(cells(lines[i]!).map(inline));
      i--;
      out.push({ kind: "table", head: head.map((c) => c.text), rows: rows.map((r) => r.map((c) => c.text)), headSpans: head.map((c) => c.spans), rowsSpans: rows.map((r) => r.map((c) => c.spans)) });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]!); i++) body.push(lines[i]!.replace(/^\s*>\s?/, ""));
      i--;
      out.push({ kind: "quote", ...inline(body.join(" ")) });
      continue;
    }
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (item !== null) {
      flush();
      const items: { text: string; spans: Span[]; depth: number; mark: string }[] = [];
      for (; i < lines.length; i++) {
        const m = lines[i]!.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m === null) {
          // A line continuing the item above (indented, not blank): its words join it.
          if (lines[i]!.trim() !== "" && /^\s{2,}\S/.test(lines[i]!) && items.length > 0) { const last = items.at(-1)!; const more = inline(lines[i]!); last.text += ` ${more.text}`; last.spans.push({ text: " ", mark: "plain" }, ...more.spans); continue; }
          break;
        }
        const ordered = /\d/.test(m[2]!);
        items.push({ ...inline(m[3]!), depth: Math.min(3, Math.floor(m[1]!.replace(/\t/g, "  ").length / 2)), mark: ordered ? m[2]! : "•" });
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
