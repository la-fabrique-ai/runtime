// forge team resume <exécuteur> (hôte) : redémarre un exécuteur en pause et
// relance son agent sur sa conversation, ou annule une pause qui attendait.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { Journal, journalPath } from "../../container-api/journal.ts";
import { humanResume } from "../../container-api/pause.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import type { ForgeConfig } from "../../services/config/config.ts";
import { TEAM_USAGE } from "../../services/project/project.ts";

export async function resumeCommand(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, to: string | undefined): Promise<number> {
  if (to === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  ctx.out(await humanResume(ctx, cfg, p, Journal.open(journalPath()), to));
  return 0;
}
