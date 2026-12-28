// The texts of the Project page come from the host, the project's configuration or an executor's output: data, shown as text. The engine cleans them; the page still cuts them to
// its own bounds and drops what could move the cursor or hide a character (control, invisible, bidirectional), so a text that reaches it by another road cannot do it either.
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { INVISIBLE } from "../../../../shared/src/safe-text/title.ts";

/** One line, at most `max` characters; the empty text when nothing is left. */
export function oneLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return [...printable(value).replace(INVISIBLE, "").trim()].slice(0, max).join("");
}

/** The last `keep` lines of a text (a script's output ends with what matters), each cut to `width`; `clipped`: how many older lines are not shown. */
export function lastLines(value: unknown, keep: number, width: number): { lines: string[]; clipped: number } {
  if (typeof value !== "string") return { lines: [], clipped: 0 };
  const all = printableText(value).replace(INVISIBLE, "").replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n").map((line) => [...line].slice(0, width).join(""));
  const lines = all.length === 1 && all[0] === "" ? [] : all;
  return { lines: lines.slice(-keep), clipped: Math.max(0, lines.length - keep) };
}
