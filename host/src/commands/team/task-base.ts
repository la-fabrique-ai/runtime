// forge team task-base <dépôt> (hôte) : lu par forge fetch et forge ship.
import type { Context } from "../../../../shared/src/system/context.ts";
import { readBranchRecords, safeRef } from "../../services/git/branch-records.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { requireRepository } from "../../services/project/project.ts";

export async function taskBase(ctx: Context, p: ProjectConfig, name: string | undefined): Promise<number> {
  const repo = requireRepository(p, name);
  const bases = new Map<string, string>();
  for (const r of readBranchRecords()) {
    if (r.repository !== repo || !r.branch.startsWith("agent/")) continue;
    const base = safeRef(r.base);
    if (base) bases.set(r.branch.slice("agent/".length), base);
  }
  for (const task of [...bases.keys()].sort()) ctx.out(`${task}\t${bases.get(task)}`);
  return 0;
}
