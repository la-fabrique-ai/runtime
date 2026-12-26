// The title and the body of a pull request a container proposed, cleaned and
// measured in one place: the host (at `done` of a QA) and `forge ship`
// (workstation/src/services/git/pr-text.ts) both read it, so that a text one
// accepts is the text the other accepts (spec T-59). Sizes are counted in code
// points, never in UTF-16 units: a character outside the basic plane counts one.
import { printable, printableText } from "./printable.ts";
import { INVISIBLE } from "./title.ts";

// The class of invisible characters is defined once, in title.ts (the file the control container copies).
export { INVISIBLE };

export type PrText = { title: string; body: string };

export const PR_TITLE_MAX = 200;

// The line `forge ship` ends every pull request it publishes with (T-85), and the blank line before it. It is
// not part of the text the agent writes: its length is taken off GitHub's bound.
export const AUTHOR_LINE = "Written by the Runtime agent team.";
// GitHub's bound for a pull request body is 65 536 characters (checked: the API refuses a longer body
// with "Body is too long (maximum is 65536 characters)", counted in characters, not bytes).
export const GITHUB_BODY_MAX = 65_536;
export const PR_BODY_MAX = GITHUB_BODY_MAX - [..."\n\n" + AUTHOR_LINE].length;

const PICTO = /^\p{Extended_Pictographic}$/u;

// Only two of them have a legitimate use in a text: the zero-width joiner
// between two pictographs (an emoji sequence: 👩‍💻) and the emoji variation
// selector U+FE0F after one (❤️). Anywhere else they are removed.
export function stripInvisible(s: string): string {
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

export function cleanPrText(t: PrText): PrText {
  return {
    title: stripInvisible(printable(t.title)).trim(),
    body: stripInvisible(printableText(t.body.replace(/\r\n?/g, "\n"))).trim(),
  };
}

export const prLength = (s: string): number => [...s].length;

// A sign that the shell ate words of a text before it reached us (spec T-85, point 5c):
// a QA that writes `prs.json` through an unquoted heredoc turns every `word` between
// backticks into an empty command substitution, and the pull request leaves with holes
// ("Critical files touched: , , ,"). The host calls it at `done`, so the agent rewrites
// the file; `forge ship` publishes what the host accepted. It looks at prose only: fenced
// blocks, indented lines and code spans are left alone (a code span becomes a placeholder,
// so the words around it do not look joined), and it is deliberately narrow. It cannot see a
// word eaten at the edge of a line or beside a single space ("see `x`." gives "see ."):
// the instruction to the agents (agent-instructions.md) is the first defence, this is the net.
// Two spaces after a final period and after the quote sign `>` at the start of a line are
// a style, not a sign, and pass (T-97). Two narrownesses remain: a word eaten right after a
// period ("one.  `x` is bad", also after an abbreviation) or right after the quote sign
// ("> `x` is bad") leaves the same two spaces as the style, and is accepted too. Any other double space between two
// non-blank characters is still a sign, and so is a hole in a list.
const EMPTY_ITEM = /^\s*(?:[-*+]|\d+[.)])\s*$/;
// One pass, no nested quantifier: a long run of commas must not cost more than its length.
const HOLE_IN_LIST = /[:,][ \t]*,/;
const DOUBLE_SPACE = /\S {2,}\S/;

// What the guard saw: the kind tells the agent what to do (a hole means the shell ate words,
// a double space is removed by hand), the fragment is the text it points at.
export type EatenWordSign = { kind: "empty-item" | "hole" | "double-space"; fragment: string };

export function eatenWordSign(text: string): EatenWordSign | null {
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence !== null) {
      if (f !== null && f[1]!.startsWith(fence[0]!) && f[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (f !== null) { fence = f[1]!; continue; }
    if (EMPTY_ITEM.test(line)) return { kind: "empty-item", fragment: JSON.stringify(line.trim()) };
    if (/^( {4}|\t)/.test(line) || /^\s*\|/.test(line)) continue;
    // The quote sign and the marker of a list item may be followed by two spaces (">  quoted",
    // "1.  one"): not a hole. Two spaces after a final period are the same.
    const prose = line
      .replace(/^\s*(?:>[ \t]*)+/, "")
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
      .replace(/(`+)[^`]*?\1/g, "\u0001")
      .replace(/\. {2,}(?=\S)/g, ". ");
    const fragment = JSON.stringify(prose.trim().slice(0, 80));
    if (HOLE_IN_LIST.test(prose)) return { kind: "hole", fragment };
    if (DOUBLE_SPACE.test(prose)) return { kind: "double-space", fragment };
  }
  return null;
}
