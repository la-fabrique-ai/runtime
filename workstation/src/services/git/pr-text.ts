// The title and body of a pull request that a container proposed, on their way
// to GitHub under the human's name (spec T-24). The text is the agent's: it is
// cleaned, bounded and checked here, and forge ship shows it to the human before
// anything is published (commands/git/ship-texts.ts). A text that fails a check
// is refused, never repaired: the human edits it, or takes the mechanical text.
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";

export type PrText = { title: string; body: string };

export const PR_TITLE_MAX = 200;
export const PR_BODY_MAX = 20_000;

// Without control characters (an escape sequence could rewrite the terminal
// lines forge printed), and without the invisible characters that hide a
// mention or a reference from the checks below while GitHub still reads it.
// A rule by Unicode category, not a list: format characters (Cf: zero-width,
// bidirectional marks, soft hyphen, Arabic letter mark, tags U+E0000-E007F,
// the byte order mark), unassigned code points (Cn: U+2065 and the ones a later
// Unicode will give a meaning), private use (Co) and surrogates (Cs). Cf and Cn
// are not enough: the combining grapheme joiner U+034F, the variation selectors
// and the hangul fillers are other categories and show nothing.
const INVISIBLE = /[\p{Cf}\p{Cn}\p{Co}\p{Cs}\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u115F\u1160\u3164\uFFA0]/gu;
const PICTO = /^\p{Extended_Pictographic}$/u;

// Only two of them have a legitimate use in a text: the zero-width joiner
// between two pictographs (an emoji sequence: 👩‍💻) and the emoji variation
// selector U+FE0F after one (❤️). Anywhere else they are removed.
function stripInvisible(s: string): string {
  const cp = [...s];
  let out = "";
  cp.forEach((c, i) => {
    const prev = cp[i - 1] ?? "";
    const next = cp[i + 1] ?? "";
    const keep = (c === "\u200D" && PICTO.test(prev) && PICTO.test(next)) || (c === "\uFE0F" && PICTO.test(prev));
    if (keep || !INVISIBLE.test(c)) out += c;
    INVISIBLE.lastIndex = 0;
  });
  return out;
}

// The proposal reaches forge ship through the ticket base, which may carry
// `<` `>` `&` `"` `'` as the five basic HTML entities: GitHub shows `<file>`
// where the preview showed `&lt;file&gt;`. They are decoded once, before the
// cleaning and every check, so that what is previewed, checked and published is
// one text; a character reference that decodes again (`&amp;commat;` gives
// `&commat;`) is then neutralized below like any other (it shows `&commat;`, as written). A `<file>` decoded here is raw HTML outside a code span: refused by neutralizePrText. Only these five,
// never a numeric reference: `&#27;` stays text and never becomes a control
// character (cleanPrText strips those anyway).
const BASIC_ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&#39;": "'" };
export function decodeBasicEntities(t: PrText): PrText {
  const d = (s: string): string => s.replace(/&(?:lt|gt|amp|quot|#39);/g, (m) => BASIC_ENTITIES[m] ?? m);
  return { title: d(t.title), body: d(t.body) };
}

export function cleanPrText(t: PrText): PrText {
  return {
    title: stripInvisible(printable(t.title)).trim(),
    body: stripInvisible(printableText(t.body.replace(/\r\n?/g, "\n"))).trim(),
  };
}

// `@login` or `@org/team`, not preceded by a letter or a digit (an e-mail
// address): the underscore is not one, GitHub still reads `_@login_` as a
// mention. Inside a code span it would not notify either, but telling the two
// apart is GitHub's business: any `@` that could be a mention is refused.
const MENTION = /(?<![A-Za-z0-9])@[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:\/[A-Za-z0-9_.-]+)?/;

// owner/repo#N, owner/repo@sha, and github.com URLs to an issue, a pull request,
// a discussion or a commit, with or without a scheme or `www.`: GitHub turns
// each of them into a link, and a reference notifies the other repository.
const REFERENCE = new RegExp(
  [
    String.raw`(?:https?://)?(?:www\.)?github\.com/([A-Za-z0-9-]+)/([A-Za-z0-9._-]+)/(?:issues|pull|discussions|commit)/\w+`,
    String.raw`(?<![A-Za-z0-9/])([A-Za-z0-9-]+)/([A-Za-z0-9._-]+)(?:#\d+|@[0-9a-f]{7,40}(?!\w))`,
  ].join("|"),
  "gi",
);

// The shapes of the secrets that most often end up in a text: refusing the
// likely ones is the point, a scanner of the whole text is not.
const SECRETS: [string, RegExp][] = [
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ["an AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["an API key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a JSON web token", /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/],
  ["a credential in a URL", /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]{3,}@/i],
  ["a secret assignment", /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b["']?\s*[:=]\s*["']?[^\s"'`]{8,}/i],
];

// What GitHub does with the text, and what forge does about it (T-60, decision
// of the human). The body is markdown: outside a code span GitHub decodes a
// backslash before a punctuation character (`\(` shows `(`) and every character
// reference (`&#64;`, `&commat;`), so a mention or a reference could hide in
// them from the checks below. Forge writes nothing for GitHub to decode: it
// doubles each such backslash (`\\(` shows `\(`) and writes the ampersand that
// opens a reference as `&amp;` (`&amp;commat;` shows `&commat;`). GitHub then
// shows exactly what is written, and the checks read what is published.
// Inside code GitHub decodes nothing, and forge recognizes code under TWO forms
// only (decision of the human, T-60: no chase after the CommonMark rules):
// (i) a fenced block whose opening and closing fences both begin in column 0,
// outside any list or quote; (ii) a passage between backticks on ONE line that
// holds no link or image syntax (`](`, `][`, a reference definition) and that
// no link left open on the line before. Anything else is refused, with the
// fragment, and no answer lets it pass: an indented fence, a block in a list or
// a quote, a backtick on a line that carries a link, a backtick never closed on
// its line, a block never closed, raw HTML, a backslash before a backtick or a
// pipe, a `$` next to a change, an indented line. Refusing a legitimate text
// is accepted; publishing a text GitHub reads otherwise is not.
// The title is not markdown: GitHub shows it as it is written (the backticks
// only give it a code style), decoding nothing, so it is left untouched and
// checked as written. Equivalence with GitHub rests on the CommonMark rules
// (spec 0.31: backslash escapes, entity references, code spans, fenced code
// blocks), not on a trial against github.com.
export type Neutralized = { text: PrText; count: number; refusal: string | null };

const PUNCT = /[!-/:-@[-`{-~]/;
const REF_START = /^&(?:#(?:[0-9]|[xX][0-9a-fA-F])|[A-Za-z])/;
const OPEN_FENCE = /^([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*)(`{3,}|~{3,})(.*)$/;

// Link or image syntax on a line: the destination and the title of a link are
// read by GitHub as they are written, backticks included.
const LINK_SYNTAX = /\]\s*[(\[]|^ {0,3}\[[^\]]*\]:/;
// A link whose destination or title is still open at the end of the line, or a
// definition whose title is: the next line may hold the rest of it.
function leavesLinkOpen(line: string): boolean {
  const k = line.lastIndexOf("](");
  if (k >= 0 && !line.slice(k + 2).includes(")")) return true;
  if (/^ {0,3}\[[^\]]*\]:/.test(line)) {
    const q = (c: string) => line.split(c).length - 1;
    return q('"') % 2 === 1 || q("'") % 2 === 1 || q("(") !== q(")");
  }
  return false;
}

function fragment(line: string, at: number): string {
  return printable(line.slice(Math.max(0, at - 25), at + 35));
}

// One line outside a code block.
function neutralizeLine(line: string, linkOpen: boolean): { out: string; count: number; refusal: string | null } {
  let out = "", count = 0, i = 0;
  const refuse = (why: string, at: number) => ({ out: line, count: 0, refusal: `${why} «${fragment(line, at)}»` });
  while (i < line.length) {
    const c = line[i];
    if (c === "`") {
      if (linkOpen || LINK_SYNTAX.test(line)) return refuse("a backtick on a line that holds a link, forge cannot tell where GitHub reads code", i);
      let n = 1;
      while (line[i + n] === "`") n++;
      // The closing run has exactly as many backticks.
      let j = i + n, end = -1;
      while (j < line.length) {
        if (line[j] !== "`") { j++; continue; }
        let m = 1;
        while (line[j + m] === "`") m++;
        if (m === n) { end = j + m; break; }
        j += m;
      }
      if (end < 0) return refuse("a backtick is never closed on its line, forge cannot tell where the code ends", i);
      // In a table row the pipes split the cells before the code spans are read: forge cannot tell.
      if (line.slice(i, end).includes("|")) return refuse("a pipe inside code, forge cannot tell whether GitHub reads a table cell", i);
      out += line.slice(i, end);
      i = end;
    } else if (c === "\\") {
      const next = line[i + 1];
      if (next === "`" || next === "|") return refuse(`a backslash before ${next === "`" ? "a backtick" : "a pipe"}, forge cannot tell what GitHub makes of it`, i);
      if (next !== undefined && PUNCT.test(next)) { out += "\\\\"; count++; } else out += c;
      i++;
    } else if (c === "&" && REF_START.test(line.slice(i, i + 4))) {
      out += "&amp;";
      count++;
      i++;
    } else if (c === "<" && /[A-Za-z/!?]/.test(line[i + 1] ?? "")) {
      return refuse("raw HTML, forge cannot tell what GitHub makes of it", i);
    } else {
      out += c;
      i++;
    }
  }
  if (count > 0 && line.includes("$")) return refuse("a $ next to a character forge would neutralize (GitHub may read a formula)", line.indexOf("$"));
  if (count > 0 && /^(?: {4}|\t)/.test(line)) return refuse("an indented line that may be a code block", 0);
  return { out, count, refusal: null };
}

export function neutralizePrText(t: PrText): Neutralized {
  const lines = t.body.split("\n");
  const out: string[] = [];
  let count = 0;
  let fence: { ch: string; len: number; at: number } | null = null;
  let linkOpen = false;
  for (const [k, line] of lines.entries()) {
    const where = `body line ${k + 1}:`;
    if (fence) {
      // Only a closing fence in column 0 is read: an indented one may close the block for GitHub where forge sees code.
      const re = (sp: string) => new RegExp(`^${sp}${fence!.ch === "`" ? "`" : "~"}{${fence!.len},}[ \\t]*$`);
      if (re(" {1,3}").test(line)) return { text: t, count: 0, refusal: `${where} an indented closing fence, forge cannot tell where the code block ends «${fragment(line, 0)}»` };
      out.push(line);
      if (re("").test(line)) fence = null;
      continue;
    }
    const m = OPEN_FENCE.exec(line);
    // A backtick fence whose info string holds a backtick is an inline span, not a fence.
    if (m && !(m[2][0] === "`" && m[3].includes("`"))) {
      // Only a fence in column 0 is read: in a quote, a list or indented, GitHub may end the block (or never open it) where forge would not.
      if (m[1] !== "") return { text: t, count: 0, refusal: `${where} a code block in a quote, a list or indented, forge cannot tell where it begins and ends «${fragment(line, 0)}»` };
      if (/[\\&<]/.test(m[3])) return { text: t, count: 0, refusal: `${where} the info string of a code block holds a character GitHub may decode «${fragment(line, 0)}»` };
      fence = { ch: m[2][0], len: m[2].length, at: k };
      out.push(line);
      continue;
    }
    const r = neutralizeLine(line, linkOpen);
    if (r.refusal) return { text: t, count: 0, refusal: `${where} ${r.refusal}` };
    // A blank line ends the paragraph; a line with link syntax says itself whether the link stays open; any other line continues what was open.
    linkOpen = line.trim() === "" ? false : LINK_SYNTAX.test(line) ? leavesLinkOpen(line) : linkOpen;
    out.push(r.out);
    count += r.count;
  }
  if (fence) return { text: t, count: 0, refusal: `body line ${fence.at + 1}: a code block is never closed «${fragment(lines[fence.at], 0)}»` };
  return { text: { title: t.title, body: out.join("\n") }, count, refusal: null };
}

// What GitHub shows for a backslash or a character reference, read from left
// to right in one pass (`&amp;commat;` shows `&commat;`). Only what is certain
// is decoded, the numeric references of CommonMark (1 to 7 decimal or 1 to 6
// hexadecimal digits and the semicolon) and the named ones of the table. Used
// only as a second reading of the checks: a mention or a reference that would
// show behind a decoded character, were forge's reading of the code spans
// wrong, is refused too.
const ESCAPE = /\\[!-/:-@[-`{-~]|&#(?:[0-9]{1,7}|[xX][0-9a-fA-F]{1,6});|&[a-z][a-z0-9]*;/gi;
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", commat: "@", sol: "/", bsol: "\\", period: ".", num: "#",
  lpar: "(", rpar: ")", lsqb: "[", rsqb: "]", lbrace: "{", rbrace: "}", lcub: "{", rcub: "}", ast: "*", lowbar: "_",
  colon: ":", semi: ";", comma: ",", excl: "!", quest: "?", plus: "+", equals: "=", dollar: "$", percnt: "%",
  grave: "`", vert: "|", verbar: "|", Hat: "^", UnderBar: "_", lowline: "_", midast: "*", lbrack: "[", rbrack: "]", Tab: "\t", NewLine: "\n", hyphen: "-", dash: "-",
};
function decodeOne(m: string): string {
  if (m.startsWith("\\")) return m.slice(1);
  if (m.startsWith("&#")) {
    const hex = m[2] === "x" || m[2] === "X";
    const cp = Number.parseInt(m.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
    return cp >= 0x20 && cp <= 0x10FFFF && !(cp >= 0xD800 && cp <= 0xDFFF) ? String.fromCodePoint(cp) : m;
  }
  return NAMED[m.slice(1, -1)] ?? m;
}
function decodeEscapes(s: string): string {
  return s.replace(ESCAPE, decodeOne);
}
// The readings of a text for the checks: as written, and as GitHub would show
// it were the code forge recognizes read otherwise. A decoded invisible
// character is read both removed (it joins what is around it) and as a space
// (it separates it: `x&#x200B;&#64;octocat` is a mention once the invisible
// character is only a break).
function readings(text: string): string[] {
  const decoded = printableText(decodeEscapes(text));
  const spaced = decoded.replace(INVISIBLE, " ");
  return [...new Set([text, stripInvisible(decoded), spaced])];
}

// Why `t` (neutralized and cleaned: the text that will be published) may not be
// published; [] when it may. The size is checked first: the other checks are
// not run on a text out of bounds.
export function prTextProblems(t: PrText, ownerRepo: string): string[] {
  const out: string[] = [];
  if (t.title === "") out.push("the title is empty");
  if ([...t.title].length > PR_TITLE_MAX) out.push(`the title is longer than ${PR_TITLE_MAX} characters`);
  if (t.title.includes("\n")) out.push("the title is on more than one line");
  if (t.body.length > PR_BODY_MAX) out.push(`the body is longer than ${PR_BODY_MAX} characters`);
  if (out.length > 0) return out;
  const text = `${t.title}\n${t.body}`;
  const views = readings(text);
  const own = ownerRepo.toLowerCase();
  for (const v of views) {
    const mention = MENTION.exec(v);
    if (mention) out.push(`it mentions an account (${mention[0]}): the person would be notified`);
    const refs = [...v.matchAll(REFERENCE)]
      .filter((m) => `${m[1] ?? m[3]}/${m[2] ?? m[4]}`.toLowerCase() !== own).map((m) => m[0]);
    if (refs.length > 0) out.push(`it refers to another repository (${refs.slice(0, 3).join(", ")}): only ${ownerRepo} may be referenced`);
    for (const [what, re] of SECRETS) if (re.test(v)) out.push(`it holds what looks like a secret (${what})`);
  }
  return [...new Set(out)];
}

// The issues of the repository itself that GitHub closes when the pull request
// is merged: a closing keyword followed by `#N`, `owner/repo#N` or the full
// address of the issue (`owner/repo` being this repository: the other
// repositories are refused above). Not refused, an agent's text may close an
// issue, but forge ship shows it apart so that the human sees it before
// publishing (spec T-24, review of 2026-12-16). The address of an issue
// (`https://github.com/<org>/<repo>/issues/12`, with or without the scheme or
// `www.`) closes it like `#12` does; an address in another repository is
// refused by prTextProblems before this is read.
const CLOSING = new RegExp(
  String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?[ \t]+(?:(?:[A-Za-z0-9-]+\/[A-Za-z0-9._-]+)?#(\d+)|(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/issues\/(\d+)(?!\w))`,
  "gi",
);

// Read on the text that will be published and on its decoded readings: a `Fixes` written with a character reference inside code forge recognized is announced.
export function closedIssues(t: PrText): string[] {
  const found = new Set<string>();
  for (const v of readings(`${t.title}\n${t.body}`)) for (const m of v.matchAll(CLOSING)) found.add(`#${m[1] ?? m[2]}`);
  return [...found];
}
