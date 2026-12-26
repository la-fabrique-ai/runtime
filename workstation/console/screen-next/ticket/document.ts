// A text as a readable document: headings, paragraphs, lists, tables, code, quotes, rules. Written here and not given to `TextView.markdown`: that view
// opens a link it finds and may load an image, and the text is an agent's (a datum: no link of it is clickable, no image of it is loaded). Inline marks are
// removed (`**`, `` ` ``, links become their words, images their alt text), so what the human reads is plain text. No Herdr in it.
export type Block =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: { text: string; depth: number; mark: string }[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "code"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "rule" };

/** The most a document draws: the engine bounds the text, this is the screen's own bound for what it builds. */
export const MAX_BLOCKS = 600;

/** The most of a line the screen reads, and of the text one `plain` scans (an agent's text must not stall the screen). */
export const MAX_LINE = 2_000;
const MAX_PLAIN = 8_000;

/** Plain words of a line: no emphasis marks, a link is its words (the address is dropped), an image its alt text, a code span its text. */
export function plain(text: string): string {
  // The link and image patterns are quadratic on a long run of `[` with no `]`: the text they scan is bounded first (a line by `parseDocument`, a paragraph here).
  return (text.length > MAX_PLAIN ? text.slice(0, MAX_PLAIN) : text)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]*)>/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*)[*_](?=$|[\s).,;:!?])/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .trim();
}

const cells = (line: string): string[] => {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((c) => plain(c.replace(/\\\|/g, "|")));
};
const isSeparator = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes("-");
const isRow = (line: string) => line.includes("|");

export function parseDocument(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n").map((l) => (l.length > MAX_LINE ? l.slice(0, MAX_LINE) : l));
  const out: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => { if (paragraph.length > 0) { out.push({ kind: "paragraph", text: plain(paragraph.join(" ")) }); paragraph = []; } };
  for (let i = 0; i < lines.length && out.length < MAX_BLOCKS; i++) {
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
    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading !== null) { flush(); out.push({ kind: "heading", level: Math.min(3, heading[1]!.length) as 1 | 2 | 3, text: plain(heading[2]!) }); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push({ kind: "rule" }); continue; }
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
  return out;
}
