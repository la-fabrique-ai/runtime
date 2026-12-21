// The title and body of a pull request that a container proposed, on their way
// to GitHub under the human's name (spec T-24). The text is the agent's: it is
// cleaned, bounded and checked for secrets here, and forge ship shows it to the
// human before anything is published (commands/git/ship-texts.ts). It is
// published as the human saw it: forge neutralizes nothing and refuses no
// markdown, mention or reference (T-85, decision of the maintainer: the human
// reads every text, and everyone knows agents wrote it). A text that fails a
// check is refused, never repaired: the human edits it, or takes the mechanical text.
export { PR_TITLE_MAX, PR_BODY_MAX, cleanPrText, prLength, type PrText } from "../../../../shared/src/safe-text/pr-text.ts";
import { isEmptyTitle } from "../../../../shared/src/safe-text/title.ts";
import { PR_TITLE_MAX, PR_BODY_MAX, prLength, stripInvisible, type PrText } from "../../../../shared/src/safe-text/pr-text.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";

// The line forge ship ends every pull request it publishes with (T-85). It is
// not part of the text the agent writes, nor of the PR_BODY_MAX bound.
export const AUTHOR_LINE = "Written by the Runtime agent team.";

// The body with the author line as its last line, once: recognized by its exact
// last line, so a redelivery (or a body that already carries it) does not double it.
export function withAuthorLine(t: PrText): PrText {
  const body = t.body.trimEnd();
  if (body.split("\n").at(-1) === AUTHOR_LINE) return { title: t.title, body };
  return { title: t.title, body: body === "" ? AUTHOR_LINE : `${body}\n\n${AUTHOR_LINE}` };
}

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

// The text as GitHub displays it, for the secret check only (what is published
// is never this reading): HTML comments removed, character references decoded
// (the named ones of the table, decimal and hexadecimal), a backslash before a
// punctuation character removed, invisible and control characters removed.
const REFERENCE = /\\[!-/:-@[-`{-~]|&#(?:[0-9]{1,7}|[xX][0-9a-fA-F]{1,6});|&[A-Za-z][A-Za-z0-9]*;/g;
const BASIC: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", commat: "@", sol: "/", bsol: "\\", period: ".", num: "#",
  lpar: "(", rpar: ")", lsqb: "[", rsqb: "]", lbrace: "{", rbrace: "}", lcub: "{", rcub: "}", ast: "*", lowbar: "_",
  colon: ":", semi: ";", comma: ",", excl: "!", quest: "?", plus: "+", equals: "=", dollar: "$", percnt: "%",
  grave: "`", vert: "|", verbar: "|", Hat: "^", UnderBar: "_", lowline: "_", midast: "*", lbrack: "[", rbrack: "]",
  Tab: "\t", NewLine: "\n", hyphen: "-", dash: "-",
};
function decodeOne(m: string): string {
  if (m.startsWith("\\")) return m.slice(1);
  if (!m.startsWith("&#")) return BASIC[m.slice(1, -1)] ?? m;
  const hex = m[2] === "x" || m[2] === "X";
  const cp = Number.parseInt(m.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
  return (cp === 9 || cp === 10 || cp >= 0x20) && cp <= 0x10FFFF && !(cp >= 0xD800 && cp <= 0xDFFF) ? String.fromCodePoint(cp) : m;
}
function displayed(text: string): string {
  return stripInvisible(printableText(text.replace(/<!--[\s\S]*?-->/g, "").replace(REFERENCE, decodeOne)));
}

// Why `t` (cleaned: the text that will be published) may not be published; []
// when it may. Only the size and the secrets: the size is checked first, the
// secrets are not looked for in a text out of bounds.
export function prTextProblems(t: PrText): string[] {
  const out: string[] = [];
  if (isEmptyTitle(t.title)) out.push("the title is empty");
  if (prLength(t.title) > PR_TITLE_MAX) out.push(`the title is longer than ${PR_TITLE_MAX} characters`);
  if (t.title.includes("\n")) out.push("the title is on more than one line");
  // The bound is the agent's: a text that already carries the author line is measured without it.
  const own = t.body.trimEnd().split("\n").at(-1) === AUTHOR_LINE ? t.body.trimEnd().slice(0, -AUTHOR_LINE.length).trimEnd() : t.body;
  if (prLength(own) > PR_BODY_MAX) out.push(`the body is longer than ${PR_BODY_MAX} characters`);
  if (out.length > 0) return out;
  const text = `${t.title}\n${t.body}`;
  const views = [text, displayed(text)];
  for (const [what, re] of SECRETS) if (views.some((v) => re.test(v))) out.push(`it holds what looks like a secret (${what})`);
  return out;
}

// What GitHub closes when the pull request is merged: a closing keyword followed
// by `#N`, `owner/repo#N`, `GH-N` (an autolink prefix: a false announcement is
// accepted) or the address of an issue. Not refused, an agent's text may close
// an issue, but forge ship shows it apart so that the human sees it before
// publishing (spec T-24). Each match is announced as written, so that
// `other/repo#5` is not announced as `#5`. Read on the plain text, as the human saw it.
const CLOSING = new RegExp(
  String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?[ \t]+(?:(?:[A-Za-z0-9-]+\/[A-Za-z0-9._-]+)?#\d+|GH-\d+|(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/issues\/\d+(?!\w))`,
  "gi",
);

export function closedIssues(t: PrText): string[] {
  const found = new Set<string>();
  for (const m of `${t.title}\n${t.body}`.matchAll(CLOSING)) found.add(m[0].replace(/^\S+[ \t]+/, ""));
  return [...found];
}
