// The head block of a pull request of a stack (T-245): the goal of the ticket and the list of its pull requests, with the one
// that is read marked ("2 of 3") and the state of each. It starts the text of every pull request of a ticket that has several.
// Like the summary of the walkthrough (pr-tour-block.ts, whose method it follows) it is not text: it is composed here, field by
// field, from structured data, after the four checks and by this function and no other. No string that was received enters it
// as is:
//   - the goal is the one the QA handed in (T-244): it passes the same checks again here (pr-head.ts: a secret, a link, a mention,
//     a reference or a heading is refused, with the reason) and is written as a quotation, line by line; without a goal, the title
//     of the ticket alone, as a literal text (inert-title.ts: it passes the checks as a gate, then sits in a code span);
//   - the title of a pull request is the current one, cut to HEAD_TITLE_MAX and written as a literal text (a code span);
//   - the state is a value of the closed list; a pull request not yet opened is "to open" and has no link;
//   - a link is made of the address of the repository (`ownerRepo`, checked) and the number that forge recorded; the address that
//     forge recorded is only read to find that number, and one that is not exactly this repository's pull request is refused (the
//     whole block, not the one line: a list with a hole would give a wrong "n of N").
// The marks. The block is between two lines of HTML comments, alone on their line, invisible on GitHub:
//     <!-- runtime:stack-head -->        …the block…        <!-- /runtime:stack-head -->
// No text an agent writes holds them: the checks of a pull request text turn an HTML comment into inert text (`&lt;!--`), so a
// body that imitates the marks is a body, checked and made inert like any other, and nothing here reads it as marks. What is
// read in a text that GitHub holds is another matter: `replaceHeadBlock` takes exactly one begin mark and one end mark, each alone
// on its line and in that order, and touches nothing else; any other shape (none, one, two, reversed) is left unmodified and said.
// The size. The block has a bound (HEAD_BLOCK_MAX) and takes what the description leaves, never the other way: the description of
// the human is never cut. A list too long for its room is summarized (the pull requests nearest to the one that is read, then
// "and n others"); the goal and the place stay. The order of a text: head block, own description, summary of the walkthrough, the
// author line last (`withHeadBlock`, then `withTourBlock`, which keeps the author line last).
// The extension `gh-stack` shows its own list on a pull request it linked: then `showList: false` writes the goal and the place only.
import { inertStepTitle } from "./inert-title.ts";
import { checkPrHead } from "./pr-head.ts";
import { AUTHOR_LINE, GITHUB_BODY_MAX, prLength } from "./pr-text.ts";
import { cutOnWord } from "./pr-title.ts";

export type StackState = "open" | "merged" | "closed" | "to-open";
const STATES: readonly string[] = ["open", "merged", "closed", "to-open"];
const STATE_TEXT: Record<StackState, string> = { open: "open", merged: "merged", closed: "closed", "to-open": "to open" };

export const HEAD_MARK_BEGIN = "<!-- runtime:stack-head -->";
export const HEAD_MARK_END = "<!-- /runtime:stack-head -->";
// What a block weighs at most, whatever the stack, and what one line of the list may hold of a title.
export const HEAD_BLOCK_MAX = 4_000;
export const HEAD_TITLE_MAX = 80;

// One pull request of the ticket, in the order of the merge. `url` is the address forge recorded when it opened it (null: not
// opened yet, "to open"); `title` is the current one, as GitHub holds it.
export type StackEntry = { title: string; url: string | null; state: StackState };
export type StackHeadInput = {
  ticket: string;
  ownerRepo: string;
  ticketTitle: string;
  // The goal the QA handed in; absent for a stack whose QA gave none (the title of the ticket is written instead).
  goal?: string | undefined;
  entries: StackEntry[];
  // 0-based index, in `entries`, of the pull request that is read.
  current: number;
  // False when the extension of GitHub already shows the same list: the block keeps the goal and the place.
  showList?: boolean;
  // A ticket that had several pull requests keeps its block when the stack falls back to one (the marks are never removed).
  hadSeveral?: boolean;
  hostValues?: readonly string[];
};
export type StackHeadResult = { ok: true; block: string } | { ok: false; problems: string[] };

const TICKET = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;
const OWNER_REPO = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const PR_NUMBER = /^[1-9][0-9]{0,8}$/;

// The number of a pull request address of this repository, and nothing else: the repository is compared exactly (GitHub reads
// names without regard to case, so does this), no query, no fragment, no other path.
export function recordedPrNumber(ownerRepo: string, url: string): number | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\/pull\/([0-9]+)$/.exec(url);
  if (m === null || m[1]!.toLowerCase() !== ownerRepo.toLowerCase() || !PR_NUMBER.test(m[2]!)) return null;
  return Number(m[2]);
}

const prAddress = (ownerRepo: string, n: number): string => `https://github.com/${ownerRepo}/pull/${n}`;

// How many characters a block may take above a description of `ownLength` characters (the author line, the blank line after the
// block and the two lines before the author line counted): what the description leaves, never more than HEAD_BLOCK_MAX.
export function headBlockRoom(ownLength: number): number {
  const left = GITHUB_BODY_MAX - (2 + AUTHOR_LINE.length) - ownLength - 2;
  return Math.max(0, Math.min(HEAD_BLOCK_MAX, left));
}
// How many characters the description may take when a block of `headLength` characters leads the text (and the summary of the
// walkthrough, if any, is counted by the caller): the room of the description is reduced by the block, not the reverse.
export const descriptionRoom = (headLength: number): number =>
  Math.max(0, GITHUB_BODY_MAX - (2 + AUTHOR_LINE.length) - (headLength === 0 ? 0 : headLength + 2));

type Row = { index: number; line: string };

// The text of the goal, as a quotation, or the title of the ticket as a literal.
function goalLines(input: StackHeadInput, problems: string[]): string[] {
  if (input.goal === undefined) return [`${TICKET.test(input.ticket) ? `${input.ticket}: ` : ""}${inertStepTitle(input.ticketTitle)}`];
  const checked = checkPrHead({ goal: input.goal }, { hostValues: input.hostValues ?? [] });
  if (!checked.ok) { problems.push(...checked.problems); return []; }
  return (checked.head.goal ?? "").split("\n").map((l) => (l.trim() === "" ? ">" : `> ${l}`));
}

function entryRows(input: StackHeadInput, problems: string[]): Row[] {
  const rows: Row[] = [];
  input.entries.forEach((e, index) => {
    if (!STATES.includes(e.state)) { problems.push(`pull request ${index + 1}: the state is not one of the list`); return; }
    const mine = index === input.current;
    const title = inertStepTitle(cutOnWord(e.title, HEAD_TITLE_MAX));
    let text: string;
    if (e.state === "to-open") {
      if (e.url !== null) { problems.push(`pull request ${index + 1}: a pull request to open has no address`); return; }
      text = title;
    } else {
      const n = e.url === null ? null : recordedPrNumber(input.ownerRepo, e.url);
      if (n === null) { problems.push(`pull request ${index + 1}: its address is not a pull request of this repository`); return; }
      text = `[${title}](${prAddress(input.ownerRepo, n)})`;
    }
    rows.push({ index, line: `${index + 1}. ${mine ? `**${text}**` : text} — ${STATE_TEXT[e.state]}${mine ? " (this one)" : ""}` });
  });
  return rows;
}

// The block with the rows `keep` (all of them, or the summary). Blank lines around what Markdown needs them around.
function render(goal: string[], place: string, rows: Row[], hidden: number): string {
  const out = [HEAD_MARK_BEGIN, "", ...goal, "", place];
  if (rows.length > 0) out.push("", ...rows.map((r) => r.line));
  if (hidden > 0) out.push("", `… and ${hidden} other${hidden === 1 ? "" : "s"}`);
  out.push("", HEAD_MARK_END);
  return out.join("\n");
}

// The pull requests nearest to the one that is read first (the one before before the one after, on a tie), kept in their order.
function nearest(rows: Row[], current: number, count: number): Row[] {
  const byDistance = [...rows].sort((a, b) => Math.abs(a.index - current) - Math.abs(b.index - current) || a.index - b.index);
  return byDistance.slice(0, count).sort((a, b) => a.index - b.index);
}

// The block for the data, in at most `room` characters; or why there is none. No block for a ticket with a single pull request
// (unless it had several). The list is whole when it fits, otherwise summarized; without a room for the goal and the place, no block.
export function composeStackHead(input: StackHeadInput, room: number): StackHeadResult {
  const total = input.entries.length;
  if (total < 2 && input.hadSeveral !== true) return { ok: true, block: "" };
  const problems: string[] = [];
  if (!OWNER_REPO.test(input.ownerRepo)) problems.push("the repository is not owner/name");
  if (total === 0 || !Number.isInteger(input.current) || input.current < 0 || input.current >= total) problems.push("the pull request that is read is not in the list");
  const goal = problems.length === 0 ? goalLines(input, problems) : [];
  const rows = problems.length === 0 ? entryRows(input, problems) : [];
  if (problems.length > 0) return { ok: false, problems };
  const place = `Pull request ${input.current + 1} of ${total} of ${TICKET.test(input.ticket) ? `ticket ${input.ticket}` : "this ticket"}.`;
  const fits = (b: string): boolean => prLength(b) <= room;
  if (input.showList === false) {
    const b = render(goal, place, [], 0);
    return fits(b) ? { ok: true, block: b } : { ok: false, problems: ["no room for the head block"] };
  }
  const whole = render(goal, place, rows, 0);
  if (fits(whole)) return { ok: true, block: whole };
  // The longest summary that fits: the pull requests nearest to the one that is read, the others counted.
  for (let count = rows.length - 1; count >= 1; count--) {
    const kept = nearest(rows, input.current, count);
    if (!kept.some((r) => r.index === input.current)) continue;
    const b = render(goal, place, kept, rows.length - kept.length);
    if (fits(b)) return { ok: true, block: b };
  }
  const bare = render(goal, place, [], 0);
  return fits(bare) ? { ok: true, block: bare } : { ok: false, problems: ["no room for the head block"] };
}

export type ReplaceResult = { ok: true; text: string; changed: boolean } | { ok: false; reason: "no-marks" | "marks-misplaced" | "bad-block" };

const lineMatches = (line: string, mark: string): boolean => line === mark || line === `${mark}\r`;

// Which lines of a text stand inside a fenced code block (``` or ~~~): marks there are text, never marks. The checks of a pull
// request text leave fenced code alone, so an agent's text can carry the mark lines in a fence; they must not be read as the block.
function fencedLines(lines: string[]): boolean[] {
  const out: boolean[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    const opens = m !== null && fence === null;
    const closes = m !== null && fence !== null && m[1]![0] === fence[0] && m[1]!.length >= fence.length && line.trim() === m[1];
    out.push(fence !== null || opens);
    if (opens) fence = m![1]!;
    else if (closes) fence = null;
  }
  return out;
}

// `text` with what is between the marks (the marks included) replaced by `block`; every other byte is returned as it was. A text
// without the marks, with one only, with more than one pair or with the end before the begin is not modified. A block that is
// not one this module composed (no marks at its ends) is refused. A text whose lines end with CRLF (GitHub's editor writes
// them) gets the block with CRLF.
export function replaceHeadBlock(text: string, block: string): ReplaceResult {
  if (!block.startsWith(`${HEAD_MARK_BEGIN}\n`) || !block.endsWith(`\n${HEAD_MARK_END}`)) return { ok: false, reason: "bad-block" };
  let begin = -1, end = -1, endAt = 0, begins = 0, ends = 0, crlf = false;
  let offset = 0;
  const all = text.split("\n");
  const fenced = fencedLines(all);
  for (const [k, line] of all.entries()) {
    if (fenced[k]) { offset += line.length + 1; continue; }
    if (lineMatches(line, HEAD_MARK_BEGIN)) { begins++; begin = offset; crlf = line.endsWith("\r"); }
    if (lineMatches(line, HEAD_MARK_END)) { ends++; end = offset; endAt = line.length; }
    offset += line.length + 1;
  }
  if (begins === 0 && ends === 0) return { ok: false, reason: "no-marks" };
  if (begins !== 1 || ends !== 1 || end < begin) return { ok: false, reason: "marks-misplaced" };
  const stop = end + endAt - (text.slice(end, end + endAt).endsWith("\r") ? 1 : 0);
  const next = crlf ? block.replace(/\n/g, "\r\n") : block;
  const out = `${text.slice(0, begin)}${next}${text.slice(stop)}`;
  return { ok: true, text: out, changed: out !== text };
}

// The text without its head block, to tell whether a pull request already holds the proposal; only a comparison.
export function withoutHeadBlock(text: string): string {
  const lines = text.split("\n");
  const fenced = fencedLines(lines);
  const b = lines.findIndex((l, k) => !fenced[k] && lineMatches(l, HEAD_MARK_BEGIN));
  const e = lines.findIndex((l, k) => !fenced[k] && lineMatches(l, HEAD_MARK_END));
  if (b < 0 || e < b) return text;
  return [...lines.slice(0, b), ...lines.slice(e + 1)].join("\n").replace(/^\s*\n+/, "");
}

// The block above the description. `body` is the checked text (it cannot hold the marks); `block` comes from `composeStackHead`.
// The summary of the walkthrough is added after, by `withTourBlock`, which keeps the author line last.
export function withHeadBlock(body: string, block: string): string {
  if (block === "") return body;
  return body.trim() === "" ? block : `${block}\n\n${body}`;
}
