// What the human holds back on purpose: the reasons « Ce que vous retenez » groups. The closed list is shared/src/ticket/stage-state.ts
// (`HELD_BY_HUMAN`); a module cannot import it, so it is written here and tests/console-next-shell-model.test.ts compares the two.
export const HELD_REASONS: ReadonlySet<string> = new Set(["paused", "launch"]);
