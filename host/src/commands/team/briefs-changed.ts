// forge team briefs-changed <changement> (hôte) : dire au Pilote un brief qui change.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { briefsDir } from "../../services/briefs/store.ts";
import { tellChange } from "../../services/briefs/changes.ts";

// `forge team briefs-changed <n>` : le même changement, dit de nouveau.
export async function briefsChangedCommand(ctx: Context, p: ProjectConfig, raw: string | undefined): Promise<number> {
  if (raw === undefined || !/^[1-9][0-9]{0,8}$/.test(raw)) throw new ForgeError("forge team briefs-changed takes a change number");
  ctx.out(JSON.stringify({ change: Number(raw), ...await tellChange(ctx, briefsDir(p), Number(raw)) }));
  return 0;
}
