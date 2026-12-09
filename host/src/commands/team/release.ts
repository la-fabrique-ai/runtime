// forge team release <exécuteur> (hôte).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { Journal, journalPath } from "../../container-api/journal.ts";
import { humanRelease } from "../../container-api/missions.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { TEAM_USAGE } from "../../services/project/project.ts";

export async function releaseCommand(ctx: Context, p: ProjectConfig, to: string | undefined): Promise<number> {
  if (to === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  await humanRelease(ctx, p, Journal.open(journalPath()), to);
  ctx.out(`Released ${to}.`);
  return 0;
}
