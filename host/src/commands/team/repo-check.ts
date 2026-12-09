// forge team repo-check <dépôt>… (hôte) : plusieurs dépôts en un appel, une seule connexion transmise
// (relecture de la #234 ; forge project).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { configPath } from "../../services/config/paths.ts";
import { checkRepositories } from "../../services/project/write.ts";
import { TEAM_USAGE } from "../../services/project/project.ts";

export async function repoCheckCommand(ctx: Context, repos: string[]): Promise<number> {
  if (repos[0] === undefined) throw new ForgeError(`a repository name is required.\n${TEAM_USAGE}`);
  ctx.out(JSON.stringify({ version: 1, repositories: await checkRepositories(ctx, configPath(), repos) }));
  return 0;
}
