// The human's "clear" of the Pilot (forge pilot --fresh, forge start --fresh): when the Pilot works, the host
// cuts nothing and says what a new session loses (exit code PILOT_WORKING); the human is asked here, and a no
// does nothing (T-31). --yes answers yes in advance.
import type { Context } from "../../../../shared/src/system/context.ts";
import { PILOT_WORKING } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";

export const CUT_QUESTION = "Cut the Pilot's conversation in progress and start a new session?";

// `run` runs the host's command with the extra arguments and gives its exit code.
export async function askBeforeCut(ctx: Context, yes: boolean | undefined, run: (extra: string[]) => Promise<number>): Promise<number> {
  const code = await run(yes ? ["--yes"] : []);
  if (code !== PILOT_WORKING) return code;
  if (!(await ctx.prompt.confirm(CUT_QUESTION))) {
    ctx.out("Nothing was done: the Pilot keeps its session.");
    return 1;
  }
  return run(["--yes"]);
}
