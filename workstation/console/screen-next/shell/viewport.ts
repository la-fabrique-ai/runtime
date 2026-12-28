import { WIDE } from "../state/widths.ts";

/** The window's width now: the first drawing is already at the right width, before `on_size_change` has answered. Legal from `render`. */
export function viewportWidth(): number {
  const w = (globalThis as { window?: { viewport_size?: () => { width: number } } }).window;
  return typeof w?.viewport_size === "function" ? w.viewport_size().width : WIDE;
}

/** The window's size now (0 × 0 when the app does not say). */
export function viewportSize(): { width: number; height: number } {
  const w = (globalThis as { window?: { viewport_size?: () => { width: number; height: number } } }).window;
  return typeof w?.viewport_size === "function" ? w.viewport_size() : { width: 0, height: 0 };
}
