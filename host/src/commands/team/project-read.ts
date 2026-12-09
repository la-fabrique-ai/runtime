// forge team project-read (hôte) : le projet en une ligne JSON, avec ou sans projet (forge project).
import type { Context } from "../../../../shared/src/system/context.ts";
import { configPath } from "../../services/config/paths.ts";
import { readProject } from "../../services/project/write.ts";

export async function projectReadCommand(ctx: Context): Promise<number> {
  return void ctx.out(JSON.stringify(await readProject(ctx, configPath()))), 0;
}
