// The wheel of a box that scrolls inside a page that scrolls (T-259). One rule, one helper: no box lays its own `on_scroll_wheel`.
// What the app's library allows (gpui-kit.d.ts): `overflow_*_scrollbar` gives a box its own scrolling, but at the top or the bottom of the box the event goes on to the handlers above, so the
// page moves under the cursor. `on_scroll_wheel` + `cx.stop_propagation()` keeps the event for the box. The scroll handle has neither position nor content height, so the decision is a pure
// function of what the model knows (`keepsWheel`), and the handler stops the event only when the box has something to scroll.
// Structural, so the pure decision loads without the app's modules (the test imports this file).
type WithWheel = { on_scroll_wheel(handler: (event: unknown, cx: { stop_propagation(): void }) => void): any };

export type WheelBox = {
  /** The direction the box scrolls in: a row of pills scrolls sideways and never keeps the vertical wheel. */
  axis: "vertical" | "horizontal";
  /** The height of the box when it is bounded (`h`, `max_h`); null when it takes what is left of its parent. */
  boxPx: number | null;
  /** The height of the content when the model knows it (rows times their height). */
  contentPx?: number;
  /** The number of rows, and the height of one (a lower bound is fine), when the content height is not known. */
  rows?: number;
  rowPx?: number;
};

/** « This box keeps the wheel »: it has something to scroll. A box whose whole content fits leaves the wheel to the page. */
export function keepsWheel(box: WheelBox): boolean {
  if (box.axis === "horizontal") return false;
  if (box.boxPx !== null && box.contentPx !== undefined) return box.contentPx > box.boxPx;
  const rows = box.rows ?? 0;
  if (box.boxPx === null) return rows > 0; // a box that fills what is left: its height is not known, any row may overflow it
  if (box.rowPx === undefined || box.rowPx <= 0) return false;
  return rows > Math.floor(box.boxPx / box.rowPx);
}

/** The box with the handler that keeps the wheel for it when `keepsWheel(box)`; the box as it is otherwise. */
export function wheelBox<T extends WithWheel>(element: T, box: WheelBox): T {
  return keepsWheel(box) ? (element.on_scroll_wheel((_event, cx) => cx.stop_propagation()) as T) : element;
}
