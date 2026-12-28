// The texts of briefs the engine hands to the screen (T-196): a brief's name, title and text, and a ticket's title, are data of the human's folder or of the host (and,
// through them, of agents). They leave the engine cleaned of control and invisible characters (the bidirectional marks included), bounded, and the screen draws them as
// plain text. The title of a brief is its first `# ` line, else the name of the entry.
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { INVISIBLE, isEmptyTitle } from "../../../shared/src/safe-text/title.ts";

/** The longest title or name given. */
export const MAX_TITLE = 120;

/** A text with no control or invisible character, line breaks and tabs kept. */
export const cleanText = (text: unknown): string => printableText(typeof text === "string" ? text : String(text ?? "")).replace(INVISIBLE, "");

/** One line: cleaned, its white space folded, bounded (in characters, not in UTF-16 units). */
export const cleanLine = (text: unknown, max = MAX_TITLE): string => [...cleanText(text).replace(/\s+/g, " ").trim()].slice(0, max).join("").trim();

/** The title of a brief: the first `# ` line of its main text; the entry's own name when there is none or it says nothing. */
export function titleOf(text: string | null, name: string): string {
  const found = text === null ? null : /^#[ \t]+(.+)$/m.exec(text.replace(/\r/g, ""));
  const title = found === null ? "" : cleanLine(found[1]);
  return title === "" || isEmptyTitle(title) ? cleanLine(name) : title;
}
