// Where each row of the list stands, as numbers with no Herdr, so a test can prove that nothing moves. The banner's place is held: an empty slot of its height is there
// when no gesture holds a ticket, so the banner appearing or leaving moves no row (and the banner is above the list, above what moves).
export const BANNER_SLOT = 64;
export const HEADER_HEIGHT = 26;
export const ROW_GAP = 8;
/** A row's height: one title line and one line under it; compact (under 1200 px) the state goes under the title, on a third line. */
export const rowHeight = (compact: boolean): number => (compact ? 84 : 62);

export type Placed = { group: "running" | "waiting" };
export type Layout = { listTop: number; tops: number[] };

/** `listTop` is where the first section header stands (below the banner slot); `tops` the top of each row, a header of a section above its first row. */
export function queueLayout(rows: readonly Placed[], _banner: boolean, compact: boolean): Layout {
  let y = BANNER_SLOT + ROW_GAP;
  const listTop = y;
  const tops: number[] = [];
  let last: string | null = null;
  for (const row of rows) {
    if (row.group !== last) { y += HEADER_HEIGHT; last = row.group; }
    tops.push(y);
    y += rowHeight(compact) + ROW_GAP;
  }
  return { listTop, tops };
}
