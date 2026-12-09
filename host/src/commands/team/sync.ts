// forge team sync <dépôt> (hôte) : rafraîchir les miroirs d'un dépôt.
import type { Context } from "../../../../shared/src/system/context.ts";
import { refreshOriginMirror, requireRepository } from "../../services/project/project.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";

// Le miroir d'origine d'un dépôt, depuis GitHub par l'agent SSH transmis.
export async function sync(ctx: Context, p: ProjectConfig, name: string | undefined): Promise<number> {
  const repo = requireRepository(p, name);
  await refreshOriginMirror(ctx, p, repo);
  ctx.out(`Synced ${repo}.`);
  return 0;
}
