// forge team repo-check <dépôt>… (hôte) : plusieurs dépôts en un appel, une seule connexion transmise
// (relecture de la #234 ; forge project).
import type { Context } from "../../context.ts";
import { ForgeError } from "../../context.ts";
import { configPath } from "../../paths.ts";
import { checkRepositories } from "../../project-write.ts";
import { TEAM_USAGE } from "../../project.ts";

export async function repoCheckCommand(ctx: Context, repos: string[]): Promise<number> {
  if (repos[0] === undefined) throw new ForgeError(`a repository name is required.\n${TEAM_USAGE}`);
  ctx.out(JSON.stringify({ version: 1, repositories: await checkRepositories(ctx, configPath(), repos) }));
  return 0;
}
