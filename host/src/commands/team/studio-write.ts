// forge team studio-write (hôte) : le pont du Studio et son jeton sur stdin, jamais en argument
// (forge connect studio).
import type { Context } from "../../../../shared/src/system/context.ts";
import { configPath } from "../../services/config/paths.ts";
import { writeStudio } from "../../services/project/studio-write.ts";
import type { TeamOptions } from "../../services/project/project.ts";
import { readStdin } from "../../../../shared/src/system/context.ts";

export async function studioWriteCommand(ctx: Context, opts: TeamOptions): Promise<number> {
  const { connected } = writeStudio(configPath(), await (opts.stdin ?? readStdin)());
  ctx.out(JSON.stringify({ version: 1, connected }));
  return 0;
}
