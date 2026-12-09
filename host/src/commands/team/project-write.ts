// forge team project-write (hôte) : le projet écrit depuis stdin, validé entier (forge project).
import type { Context } from "../../../../shared/src/system/context.ts";
import { configPath } from "../../services/config/paths.ts";
import { writeProject } from "../../services/project/write.ts";
import type { TeamOptions } from "../../services/project/project.ts";
import { readStdin } from "../../../../shared/src/system/context.ts";

export async function projectWriteCommand(ctx: Context, opts: TeamOptions): Promise<number> {
  const { publicKeys } = await writeProject(ctx, configPath(), await (opts.stdin ?? readStdin)());
  ctx.out(JSON.stringify({ version: 1, written: true, publicKeys }));
  return 0;
}
