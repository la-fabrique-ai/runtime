// A step title of the walkthrough, shown in a pull request block as a literal text (T-166). One general rule, not a list of
// known forms: the whole title is written inside a Markdown code span, which GitHub renders as characters and nothing else.
// A scheme, an HTML tag, a reference to an issue, a pull request or an account, a mention: none acts there, and the filters
// that run on the rendered page (mentions, references) skip code too, which escaping punctuation does not give. A `<code>`
// tag written by the agent is not admitted as safe either: it is text among the others, shown as it was written.
// The delimiter is longer than any run of backticks of the title, so nothing in the title can end the span; a title that
// starts or ends with a backtick gets a guard space, which the renderer takes off. The title is one line.
import { checkPrText } from "./pr-check.ts";
import { cleanPrText } from "./pr-text.ts";

const NO_TITLE = "(no title)";

// The code span for `text` (one line, no line ending in it).
export function literalSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  const guard = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${guard}${text}${guard}${fence}`;
}

// The title as the block shows it. The four checks of a pull request text run first, and only as a gate: a title they refuse
// (a secret, a value of the host, a size out of bound) is not shown; the text they would rewrite is not the one used, so
// that no shape they write is read back as safe.
export function inertStepTitle(title: string): string {
  const one = title.replace(/\s+/g, " ").trim();
  if (!checkPrText({ title: "step", body: one }).ok) return NO_TITLE;
  const shown = cleanPrText({ title: "step", body: one }).body.replace(/\s+/g, " ").trim();
  return shown === "" ? NO_TITLE : literalSpan(shown);
}
