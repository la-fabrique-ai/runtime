// The summary of a ticket's walkthrough that a pull request ends with (T-156). The one block of a pull request text that
// forge adds AFTER the four checks (pr-check.ts) and the one place where a link stays clickable. It is not text: the
// proposal stays {title, body}, and the block is composed here, field by field, from structured data (the walkthrough kept in
// the ticket, the address of the repository, the published commit), by this function and no other. No string that was
// received enters it as is:
//   - a step title first goes through the four checks as the body of a pull request (a link, a mention, a closing word,
//     a remote image become inert), then is written after a fixed prefix;
//   - the sensitivity is a value of the closed list;
//   - a link is made only of the address of the repository (`ownerRepo`, checked), a published commit (hex, checked) and a
//     path that was checked against the repository when the walkthrough was kept, encoded segment by segment; the text of
//     the link is the path made inert; a path that cannot be encoded safely is shown as inert text, without a link;
//   - without a commit whose files are those that were tested, there is no link at all (the caller says which files are).
// A body that imitates the block or its heading is a body: it is checked and made inert like any text, and nothing here reads it.
// `forge ship` shows the block before the question, with a placeholder where the commit goes (what signing makes known),
// and the publisher composes it again and compares the two values (`tourBlock`): a different block is not published.
// The contributor mode's relay publishes nothing today; the day it does, it composes the block with this function.
import { checkPrText } from "./pr-check.ts";
import { codeWrap } from "./pr-links.ts";
import { printable } from "./printable.ts";
import { AUTHOR_LINE, GITHUB_BODY_MAX, prLength } from "./pr-text.ts";

export type TourSensitivity = "high" | "normal" | "low";
const LEVELS: readonly string[] = ["high", "normal", "low"];
// A level outside the closed list is held as the highest, never as normal: the block may over-warn, it never lowers a sensitivity.
const levelOf = (l: string): TourSensitivity => (LEVELS.includes(l) ? (l as TourSensitivity) : "high");

export type TourBlockStep = { title: string; sensitivity: TourSensitivity; files: string[] };
// `testedCommit` : the top the QA tested, where the paths were checked. `complete: false`: the mark "not complete".
export type TourBlockInput = { ticket: string; ownerRepo: string; testedCommit: string; complete: boolean; steps: TourBlockStep[] };
// What the links need: the published commit, and the paths that hold the same file there as at the tested commit.
export type TourLinks = { commit: string; linkable: ReadonlySet<string> };

// What a block weighs at most, whatever the room (a stack of ten sub-tasks has ten pull requests), and the shape of its pieces.
export const TOUR_BLOCK_MAX = 6_000;
export const TOUR_FILES_SHOWN = 10;
export const TOUR_HEADING = "### Reading order";
// A commit has the length of the published one, so that the block shown and the block published measure the same.
export const TOUR_PLACEHOLDER_COMMIT = "0".repeat(40);

const TICKET = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;
const OWNER_REPO = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const COMMIT = /^[0-9a-f]{40}$/; // the length of the placeholder: the block shown and the block published measure the same
// A control character, a line or paragraph separator, or a backtick: no link.
const UNSAFE_CHAR = /[\p{Cc}\p{Zl}\p{Zp}`\\]/u;

// A path that may enter an address: no character that ends a line or a code span, no empty, `.` or `..` segment, nothing
// that is not well formed. The caller also keeps only paths checked against the repository.
export function isLinkablePath(p: string): boolean {
  if (p === "" || p.length > 500 || UNSAFE_CHAR.test(p)) return false;
  if (p.split("/").some((s) => s === "" || s === "." || s === "..")) return false;
  try { encodeURIComponent(p); } catch { return false; }
  return true;
}

// Segment by segment; what encodeURIComponent leaves and a Markdown address reads (parenthesis, apostrophe, `!`, `*`) is encoded too.
const encodeSegment = (s: string): string =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export const encodePath = (p: string): string => p.split("/").map(encodeSegment).join("/");

export function pathAddress(ownerRepo: string, commit: string, path: string): string | null {
  if (!OWNER_REPO.test(ownerRepo) || !COMMIT.test(commit) || !isLinkablePath(path)) return null;
  return `https://github.com/${ownerRepo}/blob/${commit}/${encodePath(path)}`;
}

// What GitHub renders as a link without a Markdown link: an address with a scheme, one that starts with www., an e-mail address.
const BARE_ADDRESS = /(?:https?:\/\/|www\.)[^\s<>]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gi;
// Each bare address outside a `<code>` the checks wrote becomes code, which GitHub never links.
const inertAddresses = (text: string): string =>
  text.split(/(<code>.*?<\/code>)/g).map((part, i) => (i % 2 === 1 ? part : part.replace(BARE_ADDRESS, (a) => codeWrap(a)))).join("");

// A step title as a pull request text, made inert; one line.
function inertTitle(title: string): string {
  const one = title.replace(/\s+/g, " ").trim();
  const r = checkPrText({ title: "step", body: one });
  const body = r.ok ? inertAddresses(r.text.body.replace(/\s+/g, " ").trim()) : "";
  return body === "" ? "(no title)" : body;
}

type Link = { commit: string; linkable: (path: string) => boolean } | null;

// Every line of the block, bottom to top: the fixed head, then one line per step and one per file.
function bodyLines(input: TourBlockInput, link: Link): string[] {
  const out: string[] = [];
  for (const step of input.steps) {
    const level = levelOf(step.sensitivity);
    out.push(`- **${level}** — ${inertTitle(step.title)}`);
    const paths = [...new Set(step.files)];
    for (const p of paths.slice(0, TOUR_FILES_SHOWN)) {
      const address = link !== null && link.linkable(p) ? pathAddress(input.ownerRepo, link.commit, p) : null;
      const text = isLinkablePath(p) ? codeWrap(p) : codeWrap(printable(p));
      out.push(address === null ? `  - ${text}` : `  - [${text}](${address})`);
    }
    if (paths.length > TOUR_FILES_SHOWN) out.push(`  - … and ${paths.length - TOUR_FILES_SHOWN} more files`);
  }
  return out;
}

function headLines(input: TourBlockInput, highest: TourSensitivity | null): string[] {
  const head = [TOUR_HEADING, ""];
  if (highest !== null) head.push(`Sensitivity of this pull request: ${highest}.`);
  if (!input.complete) head.push("The walkthrough is marked not complete: some changes of the ticket are in no step of its author.");
  head.push("");
  return head;
}

const cutMark = (ticket: string): string =>
  `… cut here: read the whole walkthrough in the console${TICKET.test(ticket) ? ` (forge ticket ${ticket})` : ""}.`;

const RANK: Record<string, number> = { high: 2, normal: 1, low: 0 };
function highestOf(steps: TourBlockStep[]): TourSensitivity | null {
  let best: TourSensitivity | null = null;
  for (const s of steps) {
    const l = levelOf(s.sensitivity);
    if (best === null || RANK[l]! > RANK[best]!) best = l;
  }
  return best;
}

// How many characters a block may take after a body of `ownLength` characters (the author line and the two blank lines
// around the block counted): what the text of the QA leaves, never more than TOUR_BLOCK_MAX.
export function tourBlockRoom(ownLength: number): number {
  const left = GITHUB_BODY_MAX - (2 + AUTHOR_LINE.length) - ownLength - 2;
  return Math.max(0, Math.min(TOUR_BLOCK_MAX, left));
}

type Composed = { text: string; kept: number };

// The block, cut to `room` characters (at a line) with the mark; "" when there is nothing to say or not even the head and
// the mark fit. `keep`: how many body lines to keep, when the cut was decided (by the block that was shown).
function compose(input: TourBlockInput, room: number, link: Link, keep?: number): Composed {
  if (input.steps.length === 0) return { text: "", kept: 0 };
  const head = headLines(input, highestOf(input.steps));
  const all = bodyLines(input, link);
  const mark = cutMark(input.ticket);
  const len = (lines: string[]): number => prLength(lines.join("\n"));
  let kept = keep ?? all.length;
  if (keep === undefined) {
    // Everything, or the longest start that leaves the mark its place.
    if (len([...head, ...all]) > room) {
      kept = 0;
      while (kept < all.length && len([...head, ...all.slice(0, kept + 1), "", mark]) <= room) kept++;
    }
  }
  kept = Math.min(kept, all.length);
  if (kept === 0 && all.length > 0 && len([...head, "", mark]) > room) return { text: "", kept: 0 };
  const lines = [...head, ...all.slice(0, kept), ...(kept < all.length ? ["", mark] : [])];
  const text = lines.join("\n").trimEnd();
  return prLength(text) > room ? { text: "", kept: 0 } : { text, kept };
}

// The block as `forge ship` shows it before the question: the links in their final form, the commit a placeholder.
export const tourBlockPreview = (input: TourBlockInput, room: number): string =>
  compose(input, room, { commit: TOUR_PLACEHOLDER_COMMIT, linkable: () => true }).text;

export type TourBlockResult = { ok: true; text: string } | { ok: false; problem: string };

// The block that leaves. It is composed again from the data and compared with the one that was shown (a value, not a
// syntax): a block that differs is refused. Links only with `links` (the published commit holds the tested files).
export function tourBlock(input: TourBlockInput, shown: string, links: TourLinks | null, room: number): TourBlockResult {
  const preview = compose(input, room, { commit: TOUR_PLACEHOLDER_COMMIT, linkable: () => true });
  if (preview.text !== shown) return { ok: false, problem: "the summary of the walkthrough is not the one that was shown" };
  const link: Link = links !== null && COMMIT.test(links.commit) ? { commit: links.commit, linkable: (p) => links.linkable.has(p) } : null;
  return { ok: true, text: compose(input, room, link, preview.kept).text };
}

// The body followed by the block, the author line staying the last line. `body` is the checked text; `block` comes from `tourBlock`.
export function withTourBlock(body: string, block: string): string {
  if (block === "") return body;
  const own = body.trimEnd().split("\n").at(-1) === AUTHOR_LINE ? body.trimEnd().slice(0, -AUTHOR_LINE.length).trimEnd() : body.trimEnd();
  return `${own === "" ? "" : `${own}\n\n`}${block}`;
}

// A body as GitHub holds it, without the block: to tell whether an open pull request already has the proposal. Only a
// comparison; nothing is published from what it returns.
export function withoutTourBlock(body: string): string {
  const lines = body.split("\n");
  const at = lines.indexOf(TOUR_HEADING);
  if (at < 0) return body;
  const author = lines.at(-1) === AUTHOR_LINE ? [AUTHOR_LINE] : [];
  return [...lines.slice(0, at), ...author].join("\n").replace(/\n{3,}/g, "\n\n");
}
