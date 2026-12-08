// Les noms et les miroirs d'un projet (forge à tickets) : un container de
// contrôle, N exécuteurs, et par dépôt deux miroirs nus sur l'hôte (l'origine,
// copie de GitHub, et celui des branches des agents).
import { hostPath } from "./host-paths.ts";
import { join } from "node:path";
import type { Context } from "./context.ts";
import { ForgeError } from "./context.ts";
import { ensureBareTeamMirror, ensureMirror, fetchMirrorLfs } from "./mirror.ts";
import { mirrorPath, mirrorsDir } from "./paths.ts";
import { EMPTY_REPO, learnBase } from "./repo-base.ts";
import type { ProjectConfig, ProjectMember } from "./project-config.ts";
// ProjectMember vit avec la config du projet (shared) : team status le décrit à la machine de dev.
export type { ProjectMember };
import { validateContainerName } from "./validate.ts";

export const CONTROL = "agent-control";

export function executorName(n: number): string {
  const name = `agent-executor-${n}`;
  validateContainerName(name);
  return name;
}


// Le contrôle d'abord, puis les exécuteurs de 1 à count.
export function projectMembers(p: ProjectConfig): ProjectMember[] {
  const members: ProjectMember[] = [{ name: CONTROL, kind: "control", index: null }];
  for (let n = 1; n <= p.executors.count; n++) members.push({ name: executorName(n), kind: "executor", index: n });
  return members;
}

// Le membre du projet de ce nom ; refusé quand la config n'a pas de projet ou
// ne le déclare pas (forge-proxy, un container d'un autre usage).
export function projectMemberNamed(p: ProjectConfig | null, name: string): ProjectMember {
  const all = p === null ? [] : projectMembers(p);
  const found = all.find((m) => m.name === name);
  if (!found) throw new ForgeError(`${name} is not a container of the project (declared: ${all.map((m) => m.name).join(", ") || "none"})`);
  return found;
}

export const repoOriginMirror = (name: string) => mirrorPath(`repo-${name}`);
export const repoTeamMirror = (name: string) => join(mirrorsDir(), `repo-${name}.agents.git`);

// Pour chaque dépôt : le miroir d'origine (cloné depuis GitHub par l'agent SSH
// transmis, avec les objets LFS quand `lfs`) puis le miroir des agents. Git ne
// tourne que sur les miroirs, jamais dans un clone.
export async function ensureRepoMirrors(ctx: Context, p: ProjectConfig): Promise<void> {
  for (const [name, { repo, lfs, deployKey }] of Object.entries(p.repositories)) {
    const origin = repoOriginMirror(name);
    // Avec une clé de déploiement, elle seule (décision 51), dès la création.
    const key = deployKey === null ? undefined : hostPath(deployKey);
    await ensureMirror(ctx, origin, repo, undefined, key);
    // La branche par défaut, lue chez le distant seulement quand aucune n'est
    // retenue ou que celle retenue a quitté le miroir (relecture de la PR 226 :
    // aucune touche de clé matérielle par dépôt à chaque converge) ; un dépôt
    // sans commit est dit, et les autres convergent (première installation, §6.1).
    if ((await learnBase(ctx, p, name, repo, origin, { key })) === null) {
      ctx.err(`WARNING: ${EMPTY_REPO(name, repo)}`);
      await ensureBareTeamMirror(ctx, repoTeamMirror(name));
      continue;
    }
    if (lfs) {
      const r = await fetchMirrorLfs(ctx, origin, repo, undefined, key);
      if (r.code !== 0) throw new ForgeError(`fetch LFS objects of ${repo} failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
    }
    await ensureBareTeamMirror(ctx, repoTeamMirror(name));
  }
}
