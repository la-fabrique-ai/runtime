import { run, setShared } from "herdr";
import { OPEN_OLD } from "../shared-keys.ts";
import { OLD_LAYOUT } from "./layouts.ts";
import { parseOldTarget, type OldTarget } from "./old-target.ts";

/**
 * "Ancienne console": the app switches to the old layout (`layout.switch`, the command launch.sh already sends from outside).
 * A target, if one is given and is on the closed list, is written first; without one the old console opens where it left off.
 */
export function switchToOld(target?: OldTarget): void {
  if (target !== undefined && parseOldTarget(target) !== null) setShared(OPEN_OLD, target);
  run("layout.switch", { name: OLD_LAYOUT });
}
