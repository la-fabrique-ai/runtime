// The title and the body of a pull request a container proposed, cleaned and
// measured in one place: the host (at `done` of a QA) and `forge ship`
// (workstation/src/services/git/pr-text.ts) both read it, so that a text one
// accepts is the text the other accepts (spec T-59). Sizes are counted in code
// points, never in UTF-16 units: a character outside the basic plane counts one.
import { printable, printableText } from "./printable.ts";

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
export const INVISIBLE = /[\p{Cf}\p{Cn}\p{Co}\p{Cs}\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u115F\u1160\u3164\uFFA0]/gu;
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
