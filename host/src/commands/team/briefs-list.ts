// forge team briefs-list (hôte) : les jeux de briefs, une ligne JSON.
import type { Context } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { briefsDir } from "../../services/briefs/store.ts";
import { listSets } from "../../services/briefs/receive.ts";

export async function briefsListCommand(ctx: Context, p: ProjectConfig): Promise<number> {
  return void ctx.out(JSON.stringify(listSets(briefsDir(p)))), 0;
}
