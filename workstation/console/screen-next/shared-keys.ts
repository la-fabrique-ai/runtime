// The shared keys (`setShared`) of the new console: one prefix of its own, `next.`. The old console owns the `console.*` keys; the new one
// never reads nor writes one (tests/console-next-boundary.test.ts). The old console reads `OPEN_OLD` once, at a switch (T-170.3).
export const KEY_PREFIX = "next.";
/** What the new console asks the old one to open when it switches to it: a value of `parseOldTarget`, or nothing. */
export const OPEN_OLD = `${KEY_PREFIX}openOld`;
