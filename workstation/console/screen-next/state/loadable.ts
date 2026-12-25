// What a read of the engine is, from the screen's side: not read yet, read, or not readable. A refresh never goes back to `loading`:
// the value on screen stays until the new one arrives, and a read that fails keeps it, marked as old (`stale`).
export type Loadable<T> = { phase: "loading" } | { phase: "failed"; error: string } | { phase: "ready"; value: T; stale: boolean; error?: string };

export const LOADING: Loadable<never> = { phase: "loading" };

export function arrived<T>(value: T): Loadable<T> {
  return { phase: "ready", value, stale: false };
}

/** A read that failed: the earlier value stays (old), else the failure is what there is. */
export function missed<T>(earlier: Loadable<T> | undefined, error: string): Loadable<T> {
  if (earlier?.phase === "ready") return { phase: "ready", value: earlier.value, stale: true, error };
  return { phase: "failed", error };
}

export function valueOf<T>(loadable: Loadable<T> | undefined): T | undefined {
  return loadable?.phase === "ready" ? loadable.value : undefined;
}
