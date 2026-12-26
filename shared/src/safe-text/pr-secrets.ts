// The secret check of a pull request text, one for the host (at `done` of a QA) and
// for `forge ship` (T-140): the shapes that most often end up in a text, and the
// values forge handed out. A hit refuses the text; it is never masked. The reasons
// name the kind of secret, never the value. Every expression here is bounded or
// anchored on a fixed prefix, so that a long text of an agent cannot make it last.
import { stripInvisible } from "./pr-text.ts";
import { printableText } from "./printable.ts";

const RUN = 512;

export const SECRET_SHAPES: [string, RegExp][] = [
  ["a GitHub token", new RegExp(String.raw`\b(?:gh[pousr]_[A-Za-z0-9]{30,${RUN}}|github_pat_[A-Za-z0-9_]{30,${RUN}})`)],
  ["an AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["an API key", new RegExp(String.raw`\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,${RUN}}`)],
  ["a Slack token", new RegExp(String.raw`\bxox[abprs]-[A-Za-z0-9-]{10,${RUN}}`)],
  ["a private key", /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/],
  ["a JSON web token", new RegExp(String.raw`\beyJ[A-Za-z0-9_-]{8,${RUN}}\.eyJ[A-Za-z0-9_-]{8,${RUN}}\.[A-Za-z0-9_-]{1,${RUN}}`)],
  ["a secret assignment", new RegExp(String.raw`\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b["']?\s{0,64}[:=]\s{0,64}["']?[^\s"'\`]{8,${RUN}}`, "i")],
];

// A credential in a URL (`scheme://user:password@host`), found from each `://` and
// not from each letter: a scheme-first expression would scan the rest of the text
// from every letter of a long word.
const URL_CREDENTIAL = /:\/\/[^\s/:@]{1,256}:[^\s/@]{3,256}@/g;
const isSchemeChar = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9+.-]/.test(c);
function hasUrlCredential(text: string): boolean {
  for (const m of text.matchAll(URL_CREDENTIAL)) if (isSchemeChar(text[m.index - 1])) return true;
  return false;
}

// The text as GitHub displays it, for the secret check only (what is published is
// never this reading): HTML comments removed, character references decoded (the named
// ones of the table, decimal and hexadecimal), a backslash before a punctuation
// character removed, invisible and control characters removed.
export const REFERENCE = /\\[!-/:-@[-`{-~]|&#(?:[0-9]{1,7}|[xX][0-9a-fA-F]{1,6});|&[A-Za-z][A-Za-z0-9]{0,31};/g;
const BASIC: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", commat: "@", sol: "/", bsol: "\\", period: ".", num: "#",
  lpar: "(", rpar: ")", lsqb: "[", rsqb: "]", lbrace: "{", rbrace: "}", lcub: "{", rcub: "}", ast: "*", lowbar: "_",
  colon: ":", semi: ";", comma: ",", excl: "!", quest: "?", plus: "+", equals: "=", dollar: "$", percnt: "%",
  grave: "`", vert: "|", verbar: "|", Hat: "^", UnderBar: "_", lowline: "_", midast: "*", lbrack: "[", rbrack: "]",
  Tab: "\t", NewLine: "\n", hyphen: "-", dash: "-",
};
export function decodeReference(m: string): string {
  if (m.startsWith("\\")) return m.slice(1);
  if (!m.startsWith("&#")) return BASIC[m.slice(1, -1)] ?? m;
  const hex = m[2] === "x" || m[2] === "X";
  const cp = Number.parseInt(m.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
  return (cp === 9 || cp === 10 || cp >= 0x20) && cp <= 0x10FFFF && !(cp >= 0xD800 && cp <= 0xDFFF) ? String.fromCodePoint(cp) : m;
}

// HTML comments out, by two index searches: a lazy `<!--[\s\S]*?-->` would rescan the
// whole rest of the text from every `<!--` that has no end.
function withoutComments(text: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = text.indexOf("<!--", at);
    if (open < 0) break;
    const close = text.indexOf("-->", open + 4);
    if (close < 0) break;
    out += text.slice(at, open);
    at = close + 3;
  }
  return out + text.slice(at);
}

export function displayed(text: string): string {
  return stripInvisible(printableText(withoutComments(text).replace(REFERENCE, decodeReference)));
}

// Why `text` may not be published for its secrets; [] when it may. `hostValues` are the
// values of the host that must never leave it (what forge handed out); they are looked
// for as written and as GitHub displays the text. The reasons never hold a value.
export function prSecretProblems(text: string, hostValues: readonly string[] = []): string[] {
  const out: string[] = [];
  const views = [text, displayed(text)];
  for (const [what, re] of SECRET_SHAPES) if (views.some((v) => re.test(v))) out.push(`it holds what looks like a secret (${what})`);
  if (views.some(hasUrlCredential)) out.push("it holds what looks like a secret (a credential in a URL)");
  if (hostValues.some((s) => s !== "" && views.some((v) => v.includes(s)))) out.push("it holds a value that forge handed out");
  return out;
}
