// What a pull request body does on GitHub without a click (T-140): a remote image is
// loaded when the page opens, a mention notifies, a closing word closes an issue at the
// merge, a link shows a text and goes elsewhere. `neutralizePrBody` is the one program
// that makes the body inert, for the host (at `done` of a QA) and for `forge ship`:
//   - a link shows its address in clear, in the three writings (inline, by reference,
//     HTML `<a>`); the address is written in a `<code>` element, which does not act;
//   - a mention (`@name`, `@org/team`) and the reference after a closing word
//     (`closes #12`, `fixes owner/repo#12`, `resolves <issue address>`) are put in `<code>`;
//   - only an image whose address is a path of the repository stays an image; any other
//     (remote address, HTML `<img>`, `<source>`, `<video>`, reference) becomes the address in clear;
//   - HTML comments (`<!--`, `<!`, `<?`) are shown as text: nothing is hidden in a body.
// A fenced block and a code span are left alone: nothing in them acts. The text is read left
// to right, once, with bounded look-aheads: no nested quantifier, a long and hostile body
// costs its length. The function is applied until the text no longer changes, so that its
// result is a fixed point: applying it again changes nothing (idempotent), and a rewrite
// that would make a closing word and its reference meet is caught by the next round.
// Why `<code>` and not a backtick: it acts alike in a Markdown paragraph and in an HTML block,
// and GitHub neither links nor notifies in a code element. The shapes written here are the
// only ones the reader skips as already neutral, so that a text written by an agent cannot
// borrow them: their content is limited to characters that cannot open a construct.
import { decodeReference, REFERENCE } from "./pr-secrets.ts";

const LOOK = 2048; // the longest address, tag or title that is read; a longer one is refused
const FIXED_POINT_ROUNDS = 4;

export type Neutralized = { ok: true; body: string } | { ok: false; problem: string };

class TooLong extends Error {}

// The look-ahead of the readers below is counted over a whole pass: a text built to make each `](` or
// each `<a` read far ahead without finding its end is refused, and the work stays a small multiple of the length.
type Meter = { left: number };
const spend = (m: Meter, n: number): void => { m.left -= n; if (m.left < 0) throw new TooLong(); };

type Edit = { s: number; e: number; r: string };

// What a `<code>` we write may hold without a character reference: nothing that opens a construct.
const CODE_LITERAL = /[A-Za-z0-9 /:.%?=#+@,-]/;
export function codeWrap(s: string): string {
  let out = "<code>";
  for (const ch of s) out += CODE_LITERAL.test(ch) ? ch : `&#${ch.codePointAt(0)};`;
  return `${out}</code>`;
}
const NEUTRAL = /<code>(?:[A-Za-z0-9 /:.%?=#+@,-]|&#[0-9]{1,7};)*<\/code>/y;
const AUTOLINK = /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]{0,2048}|[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255})>/y;
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9-]*)/y;
const AT_ENTITY = /&(?:#0*64|#[xX]0*40|commat);/y;
const NUM_ENTITY = /&#([0-9]{1,7}|[xX][0-9a-fA-F]{1,6});/y;
const PUNCT = /[!-/:-@[-`{-~]/;
const WORD = /[A-Za-z0-9_]/;
const ALNUM = /[A-Za-z0-9]/;

const CLOSING = new RegExp(
  String.raw`(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?[ \t\n]+((?:[A-Za-z0-9-]+\/[A-Za-z0-9._-]+)?#[0-9]+|GH-[0-9]+|(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/(?:issues|pull)\/[0-9]+)`,
  "iy",
);

// The alt text of a kept image is not read for closing words: it holds no reference (`#`, `/`, `:`) and no `GH-N`.
const SAFE_ALT = /^(?!.*gh-[0-9])[A-Za-z0-9 ._,-]*$/is;
const MEDIA = new Set(["img", "image", "source", "video", "audio", "track", "embed", "iframe", "object", "input"]);
const URL_ATTRS = new Set(["src", "srcset", "poster", "data", "href", "xlink:href", "formaction", "action", "background", "longdesc", "data-canonical-src", "data-src"]);
const KEPT_ATTRS = new Set(["src", "srcset", "alt", "width", "height", "sizes", "media", "type", "loading"]);

// An address that is a path of the repository: no scheme, no `//`, no leading slash, no
// query, nothing that a browser could read as another place.
const REPO_PATH = /^[A-Za-z0-9._~%+@=,/-]+(?:#[A-Za-z0-9_.~%+@=,/-]*)?$/;
export const isRepoPath = (s: string): boolean => !s.startsWith("/") && REPO_PATH.test(s);

const decodeAddress = (s: string): string => s.replace(REFERENCE, decodeReference).trim();

function decodedChar(u: string, j: number): [string, number] {
  if (u[j] === "&") {
    NUM_ENTITY.lastIndex = j;
    const m = NUM_ENTITY.exec(u);
    if (m !== null) {
      const cp = m[1]![0] === "x" || m[1]![0] === "X" ? Number.parseInt(m[1]!.slice(1), 16) : Number.parseInt(m[1]!, 10);
      if (cp > 0 && cp <= 0x10FFFF && !(cp >= 0xD800 && cp <= 0xDFFF)) return [String.fromCodePoint(cp), m[0].length];
    }
  }
  return [u[j] ?? "", 1];
}

// `@name` or `@org/team` from `from` (the `@` or its character reference); the end and the name as GitHub reads it.
function readMention(u: string, from: number, at: number): { end: number; name: string } | null {
  let j = from + at;
  let name = "@";
  let [ch, len] = decodedChar(u, j);
  if (!ALNUM.test(ch)) return null;
  while (ALNUM.test(ch) || ch === "-") { name += ch; j += len; [ch, len] = decodedChar(u, j); }
  if (ch === "/") {
    let slug = "";
    let k = j + len;
    let [c2, l2] = decodedChar(u, k);
    while (c2 !== "" && /[A-Za-z0-9_.-]/.test(c2)) { slug += c2; k += l2; [c2, l2] = decodedChar(u, k); }
    if (slug !== "") { name += `/${slug}`; j = k; }
  }
  return { end: j, name };
}

// The end of the raw HTML tag at `from` (a `<`) as CommonMark reads it, the grammar GitHub's parser follows: -1 when it
// is no tag (the text is then read as Markdown: a link or an image after it is live), -2 when the look-ahead ran out
// before its end. Strict on purpose: a tag that a browser would read but CommonMark does not is text here.
// A tag that crosses a line is read as text: a block (a heading, an item, a quote line) may start on the next line, which a
// tag cannot span, so that what is there is neutralized; for a tag that did span, only too much.
const WS = /[ \t]/;
function strictTagEnd(u: string, from: number): number {
  const limit = Math.min(u.length, from + LOOK);
  let j = from + 1;
  const ws = () => { const s = j; while (j < limit && WS.test(u[j]!)) j++; return j > s; };
  if (u[j] === "/") {
    j++;
    if (!/[A-Za-z]/.test(u[j] ?? "")) return -1;
    while (j < limit && /[A-Za-z0-9-]/.test(u[j]!)) j++;
    ws();
    if (j >= limit) return u.length > limit ? -2 : -1;
    return u[j] === ">" ? j + 1 : -1;
  }
  if (!/[A-Za-z]/.test(u[j] ?? "")) return -1;
  while (j < limit && /[A-Za-z0-9-]/.test(u[j]!)) j++;
  for (;;) {
    const spaced = ws();
    if (j >= limit) return u.length > limit ? -2 : -1;
    const c = u[j]!;
    if (c === ">") return j + 1;
    if (c === "/") return u[j + 1] === ">" ? j + 2 : (j + 1 >= limit && u.length > limit ? -2 : -1);
    if (!spaced || !/[A-Za-z_:]/.test(c)) return -1;
    while (j < limit && /[A-Za-z0-9_.:-]/.test(u[j]!)) j++;
    const before = j;
    ws();
    if (u[j] !== "=") { j = before; continue; }
    j++;
    ws();
    const q = u[j];
    if (q === '"' || q === "'") {
      let close = j + 1;
      while (close < limit && u[close] !== q && u[close] !== "\n") close++;
      if (close >= limit) return u.length > limit ? -2 : -1;
      if (u[close] !== q) return -1;
      j = close + 1;
    } else {
      const s0 = j;
      while (j < limit && !/[ \t\n"'=<>`]/.test(u[j]!)) j++;
      if (j === s0) return -1;
    }
  }
}

type Attr = { name: string; value: string };
// An opening tag read as the HTML parser reads it: attributes, quotes only after `=`. Null when
// no `>` ends it within the look-ahead (then it is no tag, or the text is refused: see the caller).
function readTag(u: string, from: number, m: Meter): { end: number; attrs: Attr[] } | null {
  let reached = from;
  try { return readTagAt(u, from, (j) => { reached = j; }); } finally { spend(m, reached - from + 1); }
}
function readTagAt(u: string, from: number, reach: (j: number) => void): { end: number; attrs: Attr[] } | null {
  const limit = Math.min(u.length, from + LOOK);
  let j = from + 1;
  if (u[j] === "/") j++;
  while (j < limit && /[A-Za-z0-9-]/.test(u[j]!)) j++;
  const attrs: Attr[] = [];
  while (j < limit) {
    reach(j);
    const c = u[j]!;
    if (c === ">") return { end: j + 1, attrs };
    if (/[\s/]/.test(c)) { j++; continue; }
    let s = j;
    j++;
    while (j < limit && !/[\s/>=]/.test(u[j]!)) j++;
    const name = u.slice(s, j).toLowerCase();
    while (j < limit && /\s/.test(u[j]!)) j++;
    let value = "";
    if (u[j] === "=") {
      j++;
      while (j < limit && /\s/.test(u[j]!)) j++;
      const q = u[j];
      if (q === '"' || q === "'") {
        const close = u.indexOf(q, j + 1);
        if (close < 0 || close >= limit) { reach(limit); return null; }
        value = u.slice(j + 1, close);
        j = close + 1;
      } else {
        s = j;
        while (j < limit && !/[\s>]/.test(u[j]!)) j++;
        value = u.slice(s, j);
      }
    }
    attrs.push({ name, value });
  }
  return null;
}

type Dest = { end: number; dest: string; hasTitle: boolean };
// The `(…)` of an inline link or image, from just after the `(`: the address, a title, the `)`.
function readDest(u: string, from: number, m: Meter): Dest | null {
  let reached = from;
  try { return readDestAt(u, from, (j) => { reached = j; }); } finally { spend(m, reached - from + 1); }
}
function readDestAt(u: string, from: number, reach: (j: number) => void): Dest | null {
  const limit = Math.min(u.length, from + LOOK);
  let j = from;
  const blanks = () => { while (j < limit && /[ \t\n]/.test(u[j]!)) j++; };
  blanks();
  let dest: string;
  if (u[j] === "<") {
    const s = ++j;
    while (j < limit && u[j] !== ">" && u[j] !== "\n" && u[j] !== "<") j += u[j] === "\\" ? 2 : 1;
    reach(j);
    if (u[j] !== ">") { if (j >= limit && u.length > limit) throw new TooLong(); return null; }
    dest = u.slice(s, j++);
  } else {
    const s = j;
    let depth = 0;
    // A bare address ends at an ASCII space or control only (as GitHub reads it): a no-break space is part of it.
    while (j < limit && !/[ \x00-\x1f\x7f]/.test(u[j]!)) {
      const c = u[j]!;
      if (c === "\\" && PUNCT.test(u[j + 1] ?? "")) { j += 2; continue; }
      if (c === "(") depth++;
      else if (c === ")") { if (depth === 0) break; depth--; }
      j++;
    }
    reach(j);
    if (j >= limit && u.length > limit) throw new TooLong();
    dest = u.slice(s, j);
  }
  blanks();
  let hasTitle = false;
  const q = u[j];
  if (q === '"' || q === "'" || q === "(") {
    const closer = q === "(" ? ")" : q;
    let k = j + 1;
    while (k < limit && u[k] !== closer) k += u[k] === "\\" ? 2 : 1;
    reach(k);
    if (k >= limit) { if (u.length > limit) throw new TooLong(); return null; }
    hasTitle = true;
    j = k + 1;
    blanks();
  }
  reach(j);
  if (u[j] !== ")") return null;
  return { end: j + 1, dest, hasTitle };
}

// Is the backtick run of length `len` at `at` the start of a code span? The index of the end of the span, or -1.
function spanEnd(runs: Map<number, number[]>, len: number, after: number): number {
  const starts = runs.get(len);
  if (starts === undefined) return -1;
  let lo = 0, hi = starts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (starts[mid]! < after) lo = mid + 1; else hi = mid; }
  return lo < starts.length ? starts[lo]! + len : -1;
}

// A link reference definition (`[label]: address`) at the start of a line, in a quote or a list item too.
function definitionAt(u: string, p: number): number {
  let j = p;
  for (;;) {
    while (u[j] === " " || u[j] === "\t") j++;
    if (u[j] === ">") { j++; continue; }
    const m = /^(?:[-*+]|[0-9]{1,9}[.)])[ \t]/.exec(u.slice(j, j + 12));
    if (m !== null) { j += m[0].length; continue; }
    break;
  }
  if (u[j] !== "[" || u[j + 1] === "^") return -1;
  const limit = Math.min(u.length, j + 1000);
  for (let k = j + 1; k < limit; k++) {
    const c = u[k];
    if (c === "\\") { k++; continue; }
    if (c === "[") return -1;
    if (c === "]") return u[k + 1] === ":" ? j : -1;
  }
  return -1;
}

// `rawHtml`: the unit holds an HTML block (it starts with a tag line): GitHub reads it as raw HTML up to the blank line and
// no backtick is a code span there. Read as text: what is in backticks is neutralized, only too much.
function pass(u: string, rawHtml = false): string {
  const n = u.length;
  const meter: Meter = { left: 16 * n + 4096 };
  const edits: Edit[] = [];
  // Backtick runs, by length, for the code spans.
  const runs = new Map<number, number[]>();
  for (let k = 0; k < n; k++) {
    if (u[k] !== "`") continue;
    let e = k;
    while (u[e] === "`") e++;
    const list = runs.get(e - k);
    if (list === undefined) runs.set(e - k, [k]); else list.push(k);
    k = e - 1;
  }
  // Definitions are broken, wherever they stand: no reference can then lead anywhere hidden.
  for (let p = 0; p <= n; p = u.indexOf("\n", p) < 0 ? n + 1 : u.indexOf("\n", p) + 1) {
    const at = definitionAt(u, p);
    if (at >= 0) edits.push({ s: at, e: at, r: "\\" });
  }
  const stack: { pos: number; start: number; image: boolean }[] = [];
  let pending: { href: string; after: number } | null = null;
  const flush = (where: number) => {
    if (pending !== null && pending.href !== "") edits.push({ s: where, e: where, r: ` (${codeWrap(pending.href)})` });
    pending = null;
  };
  // A mention right after a letter is no mention (`a@b.com`), unless what stands before it is a mention
  // we just wrapped: the closing `</code>` is then what precedes it.
  let wrappedAt = -1;
  const afterWord = (k: number) => WORD.test(u[k - 1] ?? "") && k !== wrappedAt;
  let spansOff = rawHtml;
  let lineEnd = -1;
  // A table row is cut at its `|` before its inline content is read, even inside backticks: on a line with one, a
  // backtick run opens no span (what is in it is read as text and neutralized: only too much).
  const pipeLines = new Set<number>();
  for (let ls = 0, k = 0; k <= n; k++) {
    if (k < n && u[k] !== "\n") continue;
    if (u.slice(ls, k).includes("|")) pipeLines.add(k);
    ls = k + 1;
  }
  let i = 0;
  while (i < n) {
    const c = u[i]!;
    if (c === "\\") {
      const next = u[i + 1] ?? "";
      if (next === "@") {
        const m = !afterWord(i) ? readMention(u, i + 1, 1) : null;
        if (m !== null) { edits.push({ s: i, e: m.end, r: codeWrap(m.name) }); i = wrappedAt = m.end; continue; }
      }
      i += PUNCT.test(next) ? 2 : 1;
      continue;
    }
    if (c === "`") {
      let e = i;
      while (u[e] === "`") e++;
      // A code span never crosses a block, and a unit may hold several (list items, quote lines, rows): the closing
      // run must stand on the same line. A span on several lines is then read as text, and neutralized: only too much.
      if (lineEnd < e) { lineEnd = u.indexOf("\n", e); if (lineEnd < 0) lineEnd = n; }
      const end = spanEnd(runs, e - i, e);
      i = !spansOff && end >= 0 && end <= lineEnd && !pipeLines.has(lineEnd) ? end : e;
      continue;
    }
    if (c === "<") {
      if (u[i + 1] === "!" || u[i + 1] === "?") { edits.push({ s: i, e: i + 1, r: "&lt;" }); i++; continue; }
      NEUTRAL.lastIndex = i;
      const w = NEUTRAL.exec(u);
      if (w !== null) { i += w[0].length; continue; }
      AUTOLINK.lastIndex = i;
      const a = AUTOLINK.exec(u);
      if (a !== null) { i += a[0].length; continue; }
      TAG.lastIndex = i;
      const t = TAG.exec(u);
      i++;
      if (t === null) continue;
      const name = t[2]!.toLowerCase();
      const closing = t[1] === "/";
      // An `<a>` or a media tag is read as a browser reads it, and rewritten: what GitHub reads as a tag goes with its
      // attributes, and what only a browser would read goes too. Any other tag is skipped only where CommonMark reads it
      // as a tag (its attributes are then inert); where it reads text, the text is read as Markdown here too.
      const keep = name === "a" || (MEDIA.has(name) && !closing);
      const se = keep ? 0 : strictTagEnd(u, i - 1);
      if (!keep) {
        if (se === -2) spansOff = true; else if (se > 0) i = se;
        continue;
      }
      const tag = readTag(u, i - 1, meter);
      if (tag === null) { if (u.length - (i - 1) > LOOK) throw new TooLong(); continue; }
      const start = i - 1;
      i = tag.end;
      if (name === "a") {
        if (closing) {
          if (pending !== null) {
            const text = u.slice(pending.after, start).trim();
            if (pending.href === "" || text === pending.href) edits.push({ s: start, e: i, r: "" });
            else edits.push({ s: start, e: i, r: ` (${codeWrap(pending.href)})` });
            pending = null;
          }
          continue;
        }
        flush(start);
        const href = tag.attrs.find((a2) => a2.name === "href");
        pending = { href: href === undefined ? "" : decodeAddress(href.value), after: i };
        edits.push({ s: start, e: i, r: "" });
        continue;
      }
      const urls: string[] = [];
      for (const a2 of tag.attrs) {
        if (!URL_ATTRS.has(a2.name)) continue;
        if (a2.name === "srcset") for (const cand of a2.value.split(",")) { const f = decodeAddress(cand.trim().split(/\s+/)[0] ?? ""); if (f !== "") urls.push(f); }
        else { const v = decodeAddress(a2.value); if (v !== "") urls.push(v); }
      }
      const keepable = (name === "img" || name === "source") &&
        tag.attrs.every((a2) => KEPT_ATTRS.has(a2.name) && /^[A-Za-z0-9 ._:/%#+,-]*$/.test(a2.value) && (a2.name !== "alt" || SAFE_ALT.test(a2.value))) && urls.every(isRepoPath);
      if (keepable) continue;
      if (urls.length === 0 && name !== "img" && name !== "image") continue;
      const alt = tag.attrs.find((a2) => a2.name === "alt")?.value.trim() ?? "";
      const shown = `${alt !== "" ? `${codeWrap(decodeAddress(alt))} ` : ""}${urls.length > 0 ? `(${urls.map(codeWrap).join(", ")})` : ""}`.trim();
      edits.push({ s: start, e: i, r: shown });
      continue;
    }
    if (c === "!" && u[i + 1] === "[") { stack.push({ pos: i, start: i + 2, image: true }); i += 2; continue; }
    if (c === "[") { stack.push({ pos: i, start: i + 1, image: false }); i++; continue; }
    if (c === "]") {
      const open = stack.pop();
      if (open !== undefined && u[i + 1] === "(") {
        const d = readDest(u, i + 2, meter);
        if (d !== null) {
          const dest = decodeAddress(d.dest);
          const text = u.slice(open.start, i).trim();
          const plain = open.image ? isRepoPath(dest) : !d.hasTitle && (text === d.dest.trim() || text === dest);
          if (dest !== "" && !plain) {
            edits.push({ s: open.pos, e: open.start, r: "" });
            edits.push({ s: i, e: d.end, r: ` (${codeWrap(dest)})` });
          }
          i = d.end;
          continue;
        }
      }
      i++;
      continue;
    }
    const atLen = c === "@" ? 1 : c === "&" ? (AT_ENTITY.lastIndex = i, AT_ENTITY.exec(u)?.[0].length ?? 0) : 0;
    if (atLen > 0) {
      const m = !afterWord(i) ? readMention(u, i, atLen) : null;
      if (m !== null) { edits.push({ s: i, e: m.end, r: codeWrap(m.name) }); i = wrappedAt = m.end; continue; }
      i += atLen;
      continue;
    }
    if (/[CcFfRr]/.test(c) && !WORD.test(u[i - 1] ?? "")) {
      CLOSING.lastIndex = i;
      const m = CLOSING.exec(u);
      if (m !== null) {
        const ref = m[1]!;
        const refStart = i + m[0].length - ref.length;
        edits.push({ s: refStart, e: refStart + ref.length, r: codeWrap(ref) });
        i += m[0].length;
        continue;
      }
    }
    i++;
  }
  flush(n);
  if (edits.length === 0) return u;
  edits.sort((a, b) => a.s - b.s || a.e - b.e);
  let out = "";
  let at = 0;
  for (const e of edits) {
    // A break of a definition that stands inside a text another edit replaces goes with it; any other overlap is not read with certainty.
    if (e.s < at) { if (e.s === e.e && e.r === "\\") continue; throw new TooLong(); }
    out += u.slice(at, e.s) + e.r;
    at = e.e;
  }
  return out + u.slice(at);
}

// A line that looks like a fence, with whatever a quote or a list item puts before it. Read by hand, once.
function fenceLike(line: string): boolean {
  let j = 0;
  for (;;) {
    const c = line[j];
    if (c === " " || c === "\t" || c === ">" || c === "*" || c === "+" || c === "-") { j++; continue; }
    if (c !== undefined && c >= "0" && c <= "9") {
      let k = j;
      while (line[k] !== undefined && line[k]! >= "0" && line[k]! <= "9") k++;
      if (line[k] === "." || line[k] === ")") { j = k + 1; continue; }
    }
    break;
  }
  const r = line.slice(j, j + 3);
  return (r === "```" && !line.slice(j + 3).includes("`")) || r === "~~~";
}

// The body cut in paragraphs and fenced blocks. A fence is trusted only where its reading is certain: at the
// start of a line, no indent, no quote sign, and while no earlier line made the reading doubtful. A fence that
// GitHub would read (indented, in a quote or a list item) that we did not trust ends the trust for the rest of
// the text, and so does a line that opens an HTML block (until its blank line, GitHub reads no fence there):
// what is read as text is neutralized, a code block that GitHub would show as code is then touched, and a text
// that GitHub would act on never stays.
// What a line holds once the quote signs, the list markers and the indent in front of it are taken off, in one
// left-to-right scan: GitHub reads an HTML block that starts after them too.
function blockRest(line: string): string {
  let k = 0;
  for (;;) {
    while (line[k] === " " || line[k] === "\t") k++;
    const c = line[k];
    if (c === ">") { k++; continue; }
    if ((c === "-" || c === "*" || c === "+") && (line[k + 1] === " " || line[k + 1] === "\t")) { k += 2; continue; }
    const d = /^[0-9]{1,9}[.)][ \t]/.exec(line.slice(k, k + 12));
    if (d !== null) { k += d[0].length; continue; }
    return line.slice(k, k + 12);
  }
}

function transform(body: string): string {
  const lines = body.split("\n");
  const out: string[] = [];
  let unit: string[] = [];
  let unitHtml = false;
  let rawFromHere = false;
  let fence: { ch: string; len: number } | null = null;
  let doubt = false;
  let html = false;
  const flushUnit = () => { if (unit.length > 0) { out.push(pass(unit.join("\n"), unitHtml || rawFromHere)); unit = []; } unitHtml = false; };
  for (const line of lines) {
    if (fence !== null) {
      out.push(line);
      const f = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (f !== null && f[1]![0] === fence.ch && f[1]!.length >= fence.len) fence = null;
      continue;
    }
    if (line.trim() === "") { flushUnit(); out.push(line); html = false; continue; }
    const open = /^(`{3,}|~{3,})(.*)$/.exec(line);
    if (open !== null && !(open[1]![0] === "`" && open[2]!.includes("`")) && !doubt && !html) {
      flushUnit();
      fence = { ch: open[1]![0]!, len: open[1]!.length };
      out.push(line);
      continue;
    }
    // An HTML block of the first kind (pre, script, style, textarea) runs to its closing tag, blank lines included:
    // GitHub reads no fence in it, and we cannot tell where it ends cheaply: the trust ends here.
    // The same for the lines after it: the code spans too are off from here to the end (it may run to the end of the text).
    const rest = blockRest(line);
    if (/^<(?:pre|script|style|textarea)(?:[\s>]|$)/i.test(rest)) { doubt = true; rawFromHere = true; }
    if (/^<[A-Za-z/!?]/.test(rest)) unitHtml = true;
    if (fenceLike(line)) doubt = true;
    if (/^ {0,3}<[A-Za-z/!?]/.test(line)) html = true;
    if (html || rawFromHere) unitHtml = true;
    unit.push(line);
  }
  flushUnit();
  return out.join("\n");
}

export function neutralizePrBody(body: string): Neutralized {
  // The text is cleaned of control characters before it comes here (cleanPrText); a reader that is not sure how GitHub
  // reads one in an address does not guess: the text is refused.
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(body)) return { ok: false, problem: "it holds a control character: remove it" };
  try {
    let text = body;
    for (let round = 0; round < FIXED_POINT_ROUNDS; round++) {
      const next = transform(text);
      if (next === text) return { ok: true, body: text };
      text = next;
    }
    return { ok: false, problem: "its links, mentions or closing words could not be made inert: simplify the text" };
  } catch (e) {
    if (e instanceof TooLong) return { ok: false, problem: `a link address, a title or an HTML tag is longer than ${LOOK} characters, or too many of them are left open: shorten or close them` };
    throw e;
  }
}
