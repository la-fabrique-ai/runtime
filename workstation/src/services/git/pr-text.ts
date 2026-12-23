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
import { AUTHOR_LINE, PR_TITLE_MAX, PR_BODY_MAX, prLength, type PrText } from "../../../../shared/src/safe-text/pr-text.ts";
import { prSecretProblems } from "../../../../shared/src/safe-text/pr-secrets.ts";

// The line forge ship ends every pull request it publishes with (T-85): defined in the shared
// folder, where the bound of the body takes it off. Not part of the text the agent writes.
export { AUTHOR_LINE };

// The body with the author line as its last line, once: recognized by its exact
// last line, so a redelivery (or a body that already carries it) does not double it.
export function withAuthorLine(t: PrText): PrText {
  const body = t.body.trimEnd();
  if (body.split("\n").at(-1) === AUTHOR_LINE) return { title: t.title, body };
  return { title: t.title, body: body === "" ? AUTHOR_LINE : `${body}\n\n${AUTHOR_LINE}` };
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
  return prSecretProblems(`${t.title}\n${t.body}`);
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
