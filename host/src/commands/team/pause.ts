// forge team pause <exécuteur> (hôte) : attend son repos, puis l'arrête sans
// rien détruire (container-api/pause.ts).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { Journal, journalPath } from "../../container-api/journal.ts";
import { humanPause, type PauseOptions } from "../../container-api/pause.ts";
import type { ForgeConfig } from "../../services/config/config.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { TEAM_USAGE } from "../../services/project/project.ts";

export async function pauseCommand(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, to: string | undefined, opts: PauseOptions = {}): Promise<number> {
  if (to === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  await humanPause(ctx, p, Journal.open(journalPath()), to, { cfg, ...opts });
  return 0;
}
