// The four checks on the text of a pull request an agent wrote, in one function for the host
// and for the workstation (T-140): what is refused (a secret or a value of the host, a size out
// of bound) and what is made inert (links, mentions, closing words, remote images: pr-links.ts).
// A refusal gives the reason, never the value. The text is returned cleaned and neutral; it is
// the text that is kept and shown, and the one that is published.
import { neutralizePrBody } from "./pr-links.ts";
import { prSecretProblems } from "./pr-secrets.ts";
import { AUTHOR_LINE, cleanPrText, prLength, PR_BODY_MAX, PR_TITLE_MAX, type PrText } from "./pr-text.ts";
import { isEmptyTitle } from "./title.ts";

export type PrTextCheck = { ok: true; text: PrText } | { ok: false; problems: string[] };

// The part of a body that is the agent's: the author line, when it ends the body, is not counted.
export const ownBody = (body: string): string =>
  body.trimEnd().split("\n").at(-1) === AUTHOR_LINE ? body.trimEnd().slice(0, -AUTHOR_LINE.length).trimEnd() : body;

export function checkPrText(t: PrText, opts: { hostValues?: readonly string[] } = {}): PrTextCheck {
  const clean = cleanPrText(t);
  const problems: string[] = [];
  if (isEmptyTitle(clean.title)) problems.push("the title is empty");
  if (prLength(clean.title) > PR_TITLE_MAX) problems.push(`the title is longer than ${PR_TITLE_MAX} characters`);
  if (clean.title.includes("\n")) problems.push("the title is on more than one line");
  if (prLength(ownBody(clean.body)) > PR_BODY_MAX) problems.push(`the body is longer than ${PR_BODY_MAX} characters`);
  // Size first: the other checks are not run on a text out of bounds.
  if (problems.length > 0) return { ok: false, problems };
  problems.push(...prSecretProblems(`${clean.title}\n${clean.body}`, opts.hostValues ?? []));
  if (problems.length > 0) return { ok: false, problems };
  const made = neutralizePrBody(clean.body);
  if (!made.ok) return { ok: false, problems: [made.problem] };
  // The links shown in clear make the body longer: the bound holds for the text that is published.
  if (prLength(ownBody(made.body)) > PR_BODY_MAX) return { ok: false, problems: [`the body is longer than ${PR_BODY_MAX} characters once the addresses of its links are shown: shorten it`] };
  return { ok: true, text: { title: clean.title, body: made.body } };
}
