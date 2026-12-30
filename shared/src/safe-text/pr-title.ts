// The title of a pull request of a ticket that has several, assembled by the program (T-244), never by the QA or the host:
//
//     <type>: <topic> - <step> (<n>/<N>)        e.g.  feat: Pull request titles - the QA hands in the topic (2/3)
//
// - `type`: the conventional type of the title the QA wrote for the step (`feat`, `fix`, `docs`…), bare (no scope); none when the
//   title has none this program knows: the line then starts with the topic.
// - `topic`: the ticket's, the same word for word in every title of the ticket: the QA's short topic, or the ticket's title cut
//   to the same length on a word boundary (`ticketTopic`).
// - `step`: the QA's title without its type. The only part that is shortened, on a word boundary, with a cut mark, until the
//   whole title fits `PR_TITLE_LINE_MAX`; when not even a word of it fits it is left out. Never the topic, never the place.
// - the place: always last. The rank of the sub-task among the ticket's pull requests (cancelled left out, merged counted) over their number.
// A ticket with one pull request keeps its title as it is (`assemblePrTitle` is not called for it). Pure: no I/O, no clock.
import { PR_TOPIC_MAX } from "./pr-head.ts";

// What GitHub shows whole in the list of a repository's pull requests, with room to spare: about 72 characters of a normal
// proportional font fit on the narrow lists (a phone, a split view); a title is stored up to 256, but shown cut by width. 72 is
// also the line length git's own convention keeps. Counted in code points.
export const PR_TITLE_LINE_MAX = 72;
// The mark of a cut step or topic.
export const CUT_MARK = "…";

// The conventional types (https://www.conventionalcommits.org, and the ones the repository's commits use). Anything else is no type.
const TYPES = ["build", "chore", "ci", "docs", "feat", "fix", "perf", "refactor", "revert", "style", "test"];
const TYPED = new RegExp(`^(${TYPES.join("|")})(?:\\([^)\\n]*\\))?!?:[ \\t]*`, "i");

// The title split into its conventional type (lower case, bare) and the rest; type "" when it has none.
export function splitType(title: string): { type: string; rest: string } {
  const t = title.trim();
  const m = TYPED.exec(t);
  return m === null ? { type: "", rest: t } : { type: m[1].toLowerCase(), rest: t.slice(m[0].length).trim() };
}

// `text` in at most `max` code points: whole when it fits, otherwise cut on the last word boundary that leaves room for the
// mark (a single long word is cut where it stands), then the mark. "" when nothing but the mark would be left.
export function cutOnWord(text: string, max: number): string {
  const s = text.replace(/\s+/g, " ").trim();
  const chars = [...s];
  if (chars.length <= max) return s;
  if (max <= 1) return "";
  const head = chars.slice(0, max - 1).join("");
  // The head ends on a word when the next character is a space.
  const whole = chars[max - 1] === " " ? head : head.slice(0, Math.max(head.lastIndexOf(" "), 0) || head.length);
  const cut = whole.trimEnd();
  return cut === "" ? "" : `${cut}${CUT_MARK}`;
}

// The ticket's topic when the QA gave none: its title, cut to the length of a topic. The same function everywhere, so the same words.
export function ticketTopic(ticketTitle: string): string {
  // The title of a ticket may start with a conventional type or hold markup: only plain words go in the line.
  const plain = splitType(ticketTitle).rest.replace(/[\p{Cc}\p{Cf}]/gu, " ");
  return cutOnWord(plain, PR_TOPIC_MAX);
}

export type TitleParts = {
  // The QA's title (or the mechanical one) of the step.
  stepTitle: string;
  // The ticket's topic, the same for every pull request of the ticket.
  topic: string;
  // 1-based rank of the sub-task among the ticket's pull requests, and their number (cancelled left out, merged counted).
  n: number; total: number;
};

export function assemblePrTitle(p: TitleParts): string {
  const { type, rest } = splitType(p.stepTitle);
  const head = `${type === "" ? "" : `${type}: `}${p.topic}`;
  const place = ` (${p.n}/${p.total})`;
  // " - " separates the topic and the step; the step gets what is left of the line.
  const room = PR_TITLE_LINE_MAX - [...head].length - [...place].length - 3;
  const step = rest === "" ? "" : cutOnWord(rest, room);
  return step === "" ? `${head}${place}` : `${head} - ${step}${place}`;
}
