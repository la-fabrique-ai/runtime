// The passages the search found, cut into parts for the screen to draw: a part is text, marked or not. A passage is only text: it is never read as markup, a link or
// a command, whatever the title says. When the text is longer than the room (`budget` characters, an estimate of what the row can show), it is cut at the end by « … »
// or, when the first passage would fall in the cut part, at the start, so the passage stays visible.
export type Passage = { from: number; to: number };
export type Part = { text: string; mark: boolean };

const CUT = "…";
/** Characters kept before the first passage when the start is cut, so it is read in its place. */
const LEAD = 6;

/** The passages as sorted, non-overlapping ranges inside the text. */
function clean(text: string, passages: readonly Passage[]): Passage[] {
  const sorted = passages.filter((p) => Number.isInteger(p.from) && Number.isInteger(p.to) && p.from < p.to && p.from < text.length).map((p) => ({ from: Math.max(0, p.from), to: Math.min(text.length, p.to) })).sort((a, b) => a.from - b.from);
  const out: Passage[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && p.from <= last.to) last.to = Math.max(last.to, p.to);
    else out.push({ ...p });
  }
  return out;
}

function cut(text: string, passages: Passage[], from: number, to: number): Part[] {
  const parts: Part[] = [];
  let at = from;
  for (const p of passages) {
    if (p.to <= from || p.from >= to) continue;
    const a = Math.max(p.from, from), b = Math.min(p.to, to);
    if (a > at) parts.push({ text: text.slice(at, a), mark: false });
    parts.push({ text: text.slice(a, b), mark: true });
    at = b;
  }
  if (at < to) parts.push({ text: text.slice(at, to), mark: false });
  return parts;
}

/** The text in parts. `budget` null: no cut (the screen truncates the whole by itself). */
export function partsOf(text: string, passages: readonly Passage[], budget: number | null): Part[] {
  const marks = clean(text, passages);
  if (budget === null || text.length <= budget) return cut(text, marks, 0, text.length);
  const first = marks[0];
  if (first === undefined || first.to <= budget - 1) return [...cut(text, marks, 0, budget - 1), { text: CUT, mark: false }];
  // The first passage would be in the cut part: the start is cut, a few characters of lead are kept before it.
  const start = Math.max(0, first.from - LEAD);
  const end = Math.min(text.length, start + budget - 1 - (start > 0 ? 1 : 0));
  return [...(start > 0 ? [{ text: CUT, mark: false }] : []), ...cut(text, marks, start, end), ...(end < text.length ? [{ text: CUT, mark: false }] : [])];
}

/** Whether any passage is given: a row with none is drawn as before. */
export const hasMarks = (passages: readonly Passage[] | undefined): boolean => passages !== undefined && passages.length > 0;
