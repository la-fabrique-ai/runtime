// forge team repositories (hôte) : appelé par forge sync et forge fetch, une ligne JSON.
import type { Context } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { pushedNote } from "../../services/project/pushed.ts";
import { repoBase } from "../../services/git/repo-base.ts";

// Niveau 2 : l'hôte note que la machine de l'humain pousse ce dépôt, et la date de la dernière poussée reçue.
function pushedFields(p: ProjectConfig, name: string): { pushed: boolean; pushedAt: string | null } {
  const note = pushedNote(p, name);
  return { pushed: note !== null, pushedAt: note?.pushedAt ?? null };
}

// `forge team repositories` : les dépôts du projet, et lesquels ont une clé de
// déploiement (jamais son chemin) ; lu par forge sync.
export function repositories(ctx: Context, p: ProjectConfig): number {
  ctx.out(JSON.stringify({
    version: 1,
    repositories: Object.entries(p.repositories).map(([name, r]) => ({ name, repo: r.repo, deployKey: r.deployKey !== null, lfs: r.lfs, contributor: r.contributor, base: repoBase(p, name), ...pushedFields(p, name) })),
  }));
  return 0;
}
