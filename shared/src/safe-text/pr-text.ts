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
export const PR_BODY_MAX = 20_000;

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
