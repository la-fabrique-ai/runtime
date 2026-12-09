// forge team project-read (hôte) : le projet en une ligne JSON, avec ou sans projet (forge project).
import type { Context } from "../../context.ts";
import { configPath } from "../../paths.ts";
import { readProject } from "../../project-write.ts";

export async function projectReadCommand(ctx: Context): Promise<number> {
  return void ctx.out(JSON.stringify(await readProject(ctx, configPath()))), 0;
}
