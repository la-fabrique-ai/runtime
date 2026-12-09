// forge team release <exécuteur> (hôte).
import type { Context } from "../../context.ts";
import { ForgeError } from "../../context.ts";
import { Journal, journalPath } from "../../api/journal.ts";
import { humanRelease } from "../../api/missions.ts";
import type { ProjectConfig } from "../../project-config.ts";
import { TEAM_USAGE } from "../../project.ts";

export async function releaseCommand(ctx: Context, p: ProjectConfig, to: string | undefined): Promise<number> {
  if (to === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  await humanRelease(ctx, p, Journal.open(journalPath()), to);
  ctx.out(`Released ${to}.`);
  return 0;
}
