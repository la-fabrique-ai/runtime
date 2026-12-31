// The QA's captures shown large (T-233.1), as data (no Herdr): which capture is open, its place among the ones that can be opened, and its neighbours. Closing, going
// to the next or the previous one change what the screen shows and nothing of the ticket. A capture whose image the host has not given yet cannot be opened.
import type { CaptureView, CapturesView, MockupRef } from "../../engine/contract.ts";

/** The mock-up read for a capture (T-233.2): the image of the brief file in the cache of this machine, and its size. Null while it is read, or when the host gives none: the capture is then alone. */
export type MockupShown = { image: string; width: number; height: number };
export type Viewer = { item: CaptureView; index: number; total: number; prev: string | null; next: string | null; mockup: MockupShown | null };

/** The mock-up the capture `id` names (a name of the ticket's own brief files, checked by the engine), or undefined. */
export const mockupRefOf = (c: CapturesView | null, id: string): MockupRef | undefined => (c === null || c.state !== "shown" ? undefined : c.items.find((t) => t.id === id)?.mockup);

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
export function viewerOf(c: CapturesView | null, openId: string | null, mockupOf: (ref: MockupRef) => MockupShown | null = () => null): Viewer | null {
  if (openId === null) return null;
  const list = openable(c);
  const index = list.findIndex((t) => t.id === openId);
  if (index < 0) return null;
  const item = list[index]!;
  return { item, index, total: list.length, prev: index > 0 ? list[index - 1]!.id : null, next: index < list.length - 1 ? list[index + 1]!.id : null, mockup: item.mockup === undefined ? null : mockupOf(item.mockup) };
}

/** What a key does in the viewer: Escape closes, left and right step; any other key does nothing. */
export function viewerKey(keystroke: string, v: Viewer): { close: true } | { go: string } | null {
  if (keystroke === "escape") return { close: true };
  if (keystroke === "left" && v.prev !== null) return { go: v.prev };
  if (keystroke === "right" && v.next !== null) return { go: v.next };
  return null;
}
