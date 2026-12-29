// Where each row of the list stands, as numbers with no Herdr, so a test can prove it. The banner takes its place only when a gesture holds a ticket (and then its real height):
// with none, the list starts right under the title, no empty band. The banner comes with the read that gives the rows, so it moves nothing after the first drawing of them.
export const BANNER_SLOT = 64;
export const HEADER_HEIGHT = 26;
export const ROW_GAP = 8;
/** What the banner takes above the list: its height and the gap under it when one is drawn, nothing otherwise (no place is held for what will not come). */
export const bannerHeight = (banner: boolean): number => (banner ? BANNER_SLOT + ROW_GAP : 0);
/** A row's height: one title line and one line under it; compact (under 1200 px) the state goes under the title, on a third line. */
export const rowHeight = (compact: boolean): number => (compact ? 84 : 62);

export type Placed = { group: "running" | "waiting" };
export type Layout = { listTop: number; tops: number[] };

/** `banner`: a banner is drawn. `listTop` is where the first section header stands (below the banner, or the title with none); `tops` the top of each row, a header of a section above its first row. */
export function queueLayout(rows: readonly Placed[], banner: boolean, compact: boolean): Layout {
  let y = bannerHeight(banner);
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
