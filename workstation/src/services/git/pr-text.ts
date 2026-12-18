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
// `&commat;`) is then refused by DISGUISED like any other. Only these five,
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

// Any character GitHub would decode before reading the text: a character
// reference (numeric `&#64;`, hexadecimal `&#x40;`, named `&commat;`, `&sol;`,
// `&period;`; the semicolon-less numeric forms too, an HTML parser reads them)
// or a backslash before an ASCII punctuation character (`\#4`, `\@login`,
// `\.`, `\/`). They would hide a mention, a reference or a github.com address
// (in the text, in a markdown link destination, in an href) from the checks
// above. They are refused rather than decoded: the checks cannot read what
// GitHub shows if GitHub decodes more than they do, and no proposal needs them.
const DISGUISED = /&#(?:\d+|x[0-9a-f]+)|&[a-z][a-z0-9]*;|\\[!-/:-@[-`{-~]/i;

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

// Why `t` (already cleaned) may not be published; [] when it may. The size is
// checked first: the other checks are not run on a text out of bounds.
export function prTextProblems(t: PrText, ownerRepo: string): string[] {
  const out: string[] = [];
  if (t.title === "") out.push("the title is empty");
  if ([...t.title].length > PR_TITLE_MAX) out.push(`the title is longer than ${PR_TITLE_MAX} characters`);
  if (t.title.includes("\n")) out.push("the title is on more than one line");
  if (t.body.length > PR_BODY_MAX) out.push(`the body is longer than ${PR_BODY_MAX} characters`);
  if (out.length > 0) return out;
  const text = `${t.title}\n${t.body}`;
  const mention = MENTION.exec(text);
  if (mention) out.push(`it mentions an account (${mention[0]}): the person would be notified`);
  if (DISGUISED.test(text)) out.push("it writes a character as an HTML entity or behind a backslash escape: a mention or a reference could hide in it");
  const own = ownerRepo.toLowerCase();
  const refs = [...text.matchAll(REFERENCE)]
    .filter((m) => `${m[1] ?? m[3]}/${m[2] ?? m[4]}`.toLowerCase() !== own).map((m) => m[0]);
  if (refs.length > 0) out.push(`it refers to another repository (${refs.slice(0, 3).join(", ")}): only ${ownerRepo} may be referenced`);
  for (const [what, re] of SECRETS) if (re.test(text)) out.push(`it holds what looks like a secret (${what})`);
  return out;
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

export function closedIssues(t: PrText): string[] {
  const found = new Set<string>();
  for (const m of `${t.title}\n${t.body}`.matchAll(CLOSING)) found.add(`#${m[1] ?? m[2]}`);
  return [...found];
}
