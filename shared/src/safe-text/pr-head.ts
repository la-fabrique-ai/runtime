// The two texts the QA of a ticket hands in once for the whole stack (T-244): the goal (a few lines: what the ticket
// brings and why) and the short topic (half a line: the name of the subject, the same in every pull request title of the
// ticket). They are agent texts published on GitHub under the human's name, so they pass the checks of a pull request
// text, by one function for the host (at `done` of a QA) and for `forge ship`: a secret or a value the host handed out
// refuses them, and so does a link or a mention, which the body would only make inert: a goal or a topic that carries one
// is refused with the reason and not published. The reasons name the kind, never the value.
import { neutralizePrBody } from "./pr-links.ts";
import { prSecretProblems } from "./pr-secrets.ts";
import { cleanPrText, prLength } from "./pr-text.ts";

// A few lines, not a body; counted in code points.
export const PR_GOAL_MAX = 600;
export const PR_GOAL_LINES_MAX = 8;
// Half a line of GitHub's list (a title is shown whole up to about 72 characters): with a type and a place it always fits.
export const PR_TOPIC_MAX = 36;

export type PrHead = { goal?: string; topic?: string };
export type PrHeadCheck = { ok: true; head: PrHead } | { ok: false; problems: string[] };

// What would change the shape of a title or of its line in a list: markup, a character that opens a link, a mention, a
// reference or a code span, a backslash, and a conventional prefix (`fix: …`), which the title assembly reads as the type.
const TITLE_MARKUP = /[`<>[\]\\|*_~#@{}]/;
// A bare address is not changed by the body check (GitHub makes it a link itself): refused here.
const BARE_ADDRESS = /(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|\bwww\.|\bmailto:)/i;
// What GitHub turns into a link, a back-reference or a notification without a click, which the body check leaves alone (an email
// address, `#12`, `owner/repo#12`, `GH-12`, a commit id), and what forges a section of a body (a line that starts a heading, HTML).
const AUTO_REFERENCE = /@|#\s*[0-9]|\bGH-[0-9]|(?<![0-9A-Za-z])(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![0-9A-Za-z])/i;
const FORGED_SECTION = /^\s*#|[<>]/m;
const CONVENTIONAL_PREFIX = /^[A-Za-z]+(?:\([^)]*\))?!?:/;

function checkOne(name: "goal" | "topic", raw: unknown, hostValues: readonly string[], problems: string[]): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") { problems.push(`the ${name} must be a text`); return undefined; }
  const text = cleanPrText({ title: "x", body: raw }).body;
  if (text === "") { problems.push(`the ${name} is empty: leave it out`); return undefined; }
  if (name === "topic") {
    // Cleaning must change nothing: a control character, a line break or an invisible character is refused, not removed.
    if (text !== raw.trim() || /[\r\n\t]/.test(raw) || /\p{Cc}/u.test(raw)) { problems.push("the topic must be one plain line, with no control or invisible character"); return undefined; }
    if (prLength(text) > PR_TOPIC_MAX) { problems.push(`the topic is longer than ${PR_TOPIC_MAX} characters: a few words naming the subject`); return undefined; }
    if (TITLE_MARKUP.test(text) || CONVENTIONAL_PREFIX.test(text)) { problems.push("the topic holds markup or a conventional prefix that would change the shape of a title: plain words only"); return undefined; }
  } else {
    if (prLength(text) > PR_GOAL_MAX) { problems.push(`the goal is longer than ${PR_GOAL_MAX} characters: a few lines`); return undefined; }
    if (AUTO_REFERENCE.test(text) || FORGED_SECTION.test(text)) { problems.push("the goal holds an address, a reference (#12, a commit id), an email, a heading or markup that GitHub would act on or draw: plain sentences only"); return undefined; }
    if (text.split("\n").length > PR_GOAL_LINES_MAX) { problems.push(`the goal is longer than ${PR_GOAL_LINES_MAX} lines: a few lines`); return undefined; }
  }
  const secrets = prSecretProblems(text, hostValues);
  if (secrets.length > 0) { problems.push(...secrets.map((s) => `the ${name}: ${s}`)); return undefined; }
  if (BARE_ADDRESS.test(text)) { problems.push(`the ${name} holds a link: write plain words, with none`); return undefined; }
  const made = neutralizePrBody(text);
  if (!made.ok) { problems.push(`the ${name}: ${made.problem}`); return undefined; }
  // Anything the body check would have made inert (a link, a mention, a closing word, an image, a comment) is a refusal here.
  if (made.body !== text) { problems.push(`the ${name} holds a link, a mention, a closing word, an image or hidden markup: write plain words, with none`); return undefined; }
  return text;
}

export function checkPrHead(input: { goal?: unknown; topic?: unknown }, opts: { hostValues?: readonly string[] } = {}): PrHeadCheck {
  const problems: string[] = [];
  const hostValues = opts.hostValues ?? [];
  const goal = checkOne("goal", input.goal, hostValues, problems);
  const topic = checkOne("topic", input.topic, hostValues, problems);
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, head: { ...(goal === undefined ? {} : { goal }), ...(topic === undefined ? {} : { topic }) } };
}
