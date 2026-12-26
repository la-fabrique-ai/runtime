// The title and body of a pull request that a container proposed, on their way
// to GitHub under the human's name (spec T-24). The text is the agent's: it goes
// through the one function of the shared folder that makes the four checks
// (shared/src/safe-text/pr-check.ts, T-140), the same the host applied at `done`
// of the QA: a secret or a size out of bound is refused, never repaired; a link
// shows its address, a mention and a closing word are made inert, only an image
// of the repository stays an image. forge ship shows the text as it will leave,
// whole (commands/git/ship-texts.ts), and passes it through the checks again just
// before it is published (services/git/pr.ts). T-140 reverses the decision of T-85
// (nothing neutralized in this mode): one rule for the two modes, and a remote
// image acts when the page opens, which the source does not always show.
// A text the human edits is the human's own: only the size and the secrets are
// checked, and it is published as written.
export { PR_TITLE_MAX, PR_BODY_MAX, cleanPrText, prLength, type PrText } from "../../../../shared/src/safe-text/pr-text.ts";
import { isEmptyTitle } from "../../../../shared/src/safe-text/title.ts";
import { cleanPrText } from "../../../../shared/src/safe-text/pr-text.ts";
import { AUTHOR_LINE, PR_TITLE_MAX, PR_BODY_MAX, prLength, type PrText } from "../../../../shared/src/safe-text/pr-text.ts";
import { prSecretProblems } from "../../../../shared/src/safe-text/pr-secrets.ts";
import { checkPrText } from "../../../../shared/src/safe-text/pr-check.ts";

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

// Who wrote a text: the team (the four checks apply and the text is made inert) or the human, who retouched it
// in the editor of forge ship (only the size and the secrets are checked, the text is theirs).
export type TextBy = "agent" | "human";
export type Publishable = { ok: true; text: PrText } | { ok: false; problems: string[] };

// The text as it will be published (before the author line), or why it may not be. Run by forge ship
// when it shows the text and again, on what leaves, by the code that creates or edits the pull request:
// the function is idempotent, so a text already made inert comes back unchanged.
export function publishedText(t: PrText, by: TextBy): Publishable {
  if (by === "agent") return checkPrText(t);
  const clean = cleanPrText(t);
  const problems = prTextProblems(clean);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, text: clean };
}

// What GitHub closes when the pull request is merged: a closing keyword followed
// by `#N`, `owner/repo#N`, `GH-N` (an autolink prefix: a false announcement is
// accepted) or the address of an issue. The team's text no longer holds one (the closing words are made
// inert, T-140); the text the human wrote may, and forge ship shows it apart so that the human sees it
// before publishing (spec T-24). Each match is announced as written, so that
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
