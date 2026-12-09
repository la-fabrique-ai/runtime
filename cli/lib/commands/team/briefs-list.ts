// forge team briefs-list (hôte) : les jeux de briefs, une ligne JSON.
import type { Context } from "../../context.ts";
import type { ProjectConfig } from "../../project-config.ts";
import { briefsDir } from "../../briefs.ts";
import { listSets } from "../../briefs-transfer.ts";

export async function briefsListCommand(ctx: Context, p: ProjectConfig): Promise<number> {
  return void ctx.out(JSON.stringify(listSets(briefsDir(p)))), 0;
}
