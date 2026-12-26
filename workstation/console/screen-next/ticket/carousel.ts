// The row of steps of the walkthrough, as data: ONE line, always. When the pills do not fit the width the row is a carousel: it slides, the step in hand at the centre with the one before
// and the one after in view, an arrow at each end slides it without changing the step (off when there is nothing more on that side), « 3 sur 7 » says where we are. Nothing is ever put in a
// menu, a « … » or a second line: what does not fit is out of the row's window, one slide away. No Herdr here: the widths are estimates of the text, the row clips what overflows.
export const PILL_GAP = 8;
const ARROW_PX = 34;
const COUNT_PX = 64;
const PAD_PX = 28;
const CHAR_PX = 7.2;
/** A title longer than this is cut in its pill (the whole title is in the banner below). */
export const PILL_TITLE_MAX = 24;

/** What a pill takes: its number, its title as shown (cut at `PILL_TITLE_MAX`), the dot, the tick. */
export function pillWidth(title: string, tick: boolean): number {
  const shown = Math.min(PILL_TITLE_MAX, [...title].length);
  return Math.round(PAD_PX + 14 + shown * CHAR_PX + 14 + (tick ? 16 : 0));
}

export type Carousel = {
  /** The row is a carousel: the pills do not all fit, so arrows and « N sur M » are drawn. */
  overflow: boolean;
  /** The pills drawn, from `first` to `last` included (every step when there is no overflow). */
  first: number;
  last: number;
  /** An arrow can slide the row to that side (a button off when there is nothing more there). */
  canPrev: boolean;
  canNext: boolean;
  /** « 3 sur 7 »: the step in hand, from 1. */
  position: number;
  total: number;
};

/**
 * Which pills the row shows. `widths`: each pill's width; `room`: the row's width; `current`: the step in hand; `slide`: the first pill an arrow slid to, or null (centred on the step).
 * Centred: the step in hand, then its neighbours one side after the other, as long as they fit; the one before and the one after are always taken (a pill is clipped before it is hidden).
 */
export function carousel(widths: readonly number[], room: number, current: number, slide: number | null): Carousel {
  const total = widths.length;
  const all = widths.reduce((n, w) => n + w, 0) + PILL_GAP * Math.max(0, total - 1);
  const position = Math.min(Math.max(current, 0), Math.max(total - 1, 0)) + 1;
  if (total === 0 || all <= room) return { overflow: false, first: 0, last: Math.max(total - 1, 0), canPrev: false, canNext: false, position, total };
  const inner = room - 2 * (ARROW_PX + PILL_GAP) - COUNT_PX;
  const at = position - 1;
  let first: number, last: number;
  if (slide !== null) {
    first = Math.min(Math.max(slide, 0), total - 1);
    last = first;
    let used = widths[first]!;
    while (last + 1 < total && used + PILL_GAP + widths[last + 1]! <= inner) { last++; used += PILL_GAP + widths[last]!; }
  } else {
    // The step in hand and its two neighbours are always in view (a pill is clipped by the row before it is hidden); then the row grows on the lighter side while it fits.
    first = Math.max(at - 1, 0); last = Math.min(at + 1, total - 1);
    const span = (a: number, b: number) => { let n = 0; for (let k = a; k <= b; k++) n += widths[k]! + (k > a ? PILL_GAP : 0); return n; };
    for (;;) {
      const left = span(first, at), right = span(at, last);
      const sides = (left <= right ? ["l", "r"] : ["r", "l"]) as ("l" | "r")[];
      const grew = sides.some((side) => {
        if (side === "l" ? first === 0 : last === total - 1) return false;
        const [a, b] = side === "l" ? [first - 1, last] : [first, last + 1];
        if (span(a, b) > inner) return false;
        if (side === "l") first--; else last++;
        return true;
      });
      if (!grew) break;
    }
  }
  return { overflow: true, first, last, canPrev: first > 0, canNext: last < total - 1, position, total };
}
