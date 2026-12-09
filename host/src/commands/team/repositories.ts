// forge team repositories (hôte) : appelé par forge sync et forge fetch, une ligne JSON.
import type { Context } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { repoBase } from "../../services/git/repo-base.ts";

// `forge team repositories` : les dépôts du projet, et lesquels ont une clé de
// déploiement (jamais son chemin) ; lu par forge sync.
export function repositories(ctx: Context, p: ProjectConfig): number {
  ctx.out(JSON.stringify({
    version: 1,
    repositories: Object.entries(p.repositories).map(([name, r]) => ({ name, repo: r.repo, deployKey: r.deployKey !== null, base: repoBase(p, name) })),
  }));
  return 0;
}
