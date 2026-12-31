// The QA's captures shown large (T-233.1), as data (no Herdr): which capture is open, its place among the ones that can be opened, and its neighbours. Closing, going
// to the next or the previous one change what the screen shows and nothing of the ticket. A capture whose image the host has not given yet cannot be opened.
import type { CaptureView, CapturesView } from "../../engine/contract.ts";

export type Viewer = { item: CaptureView; index: number; total: number; prev: string | null; next: string | null };

/** The captures that can be opened: those whose image is in the cache of this machine. */
export const openable = (c: CapturesView | null): CaptureView[] => (c === null || c.state !== "shown" ? [] : c.items.filter((t) => t.image !== null));

/**
 * The block « Captures » goes to the head of the page when the ticket changes a screen: some captures were taken, or the QA says it could not take them (`no-tool`, `failed`).
 * The host's own mark (« screen not looked at », T-232) is read by the sub-task that shows it; without it, the presence of captures decides.
 */
export function capturesAtHead(c: CapturesView | null): boolean {
  if (c === null) return false;
  return c.state === "shown" ? c.items.length > 0 : c.state === "none" && (c.reason === "no-tool" || c.reason === "failed");
}

/** The viewer of the capture `openId` among those of `c`; null when none is asked for or the host no longer lists it. */
export function viewerOf(c: CapturesView | null, openId: string | null): Viewer | null {
  if (openId === null) return null;
  const list = openable(c);
  const index = list.findIndex((t) => t.id === openId);
  if (index < 0) return null;
  return { item: list[index]!, index, total: list.length, prev: index > 0 ? list[index - 1]!.id : null, next: index < list.length - 1 ? list[index + 1]!.id : null };
}

/** What a key does in the viewer: Escape closes, left and right step; any other key does nothing. */
export function viewerKey(keystroke: string, v: Viewer): { close: true } | { go: string } | null {
  if (keystroke === "escape") return { close: true };
  if (keystroke === "left" && v.prev !== null) return { go: v.prev };
  if (keystroke === "right" && v.next !== null) return { go: v.next };
  return null;
}
