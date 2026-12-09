// forge team for-repo <owner/repo> (hôte) : lu par forge fetch et forge ship.
import type { Context } from "../../context.ts";
import { ForgeError } from "../../context.ts";
import type { ProjectConfig } from "../../project-config.ts";
import { TEAM_USAGE } from "../../project.ts";

// Le laptop demande quel dépôt du projet est son clone : le nom sur stdout
// (le remote forge-<nom> du clone), ou rien et 1.
export async function forRepo(ctx: Context, p: ProjectConfig, ownerRepo: string | undefined): Promise<number> {
  if (ownerRepo === undefined) throw new ForgeError(`an owner/repo is required.\n${TEAM_USAGE}`);
  const found = Object.entries(p.repositories).find(([, r]) => r.repo.toLowerCase() === ownerRepo.toLowerCase());
  if (!found) return 1;
  ctx.out(found[0]);
  return 0;
}
