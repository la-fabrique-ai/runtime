// forge team upload-pack <dépôt> (hôte) : le miroir des agents servi à git fetch.
import type { Context } from "../../../../shared/src/system/context.ts";
import { repoTeamMirror, requireRepository } from "../../services/project/project.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";

// Invoqué par le `git fetch` du laptop (remote.forge-<nom>.uploadpack) : le
// miroir des agents du dépôt, tel que les `done` l'ont rempli. stdout porte le
// protocole git : rien n'y est écrit avant l'attach. Le chemin que git ajoute est ignoré.
export async function uploadPack(ctx: Context, p: ProjectConfig, name: string | undefined): Promise<number> {
  const repo = requireRepository(p, name);
  const protocol = process.env.GIT_PROTOCOL;
  const env = protocol !== undefined && /^version=[0-9]$/.test(protocol) ? { GIT_PROTOCOL: protocol } : undefined;
  return ctx.attach(["git", "-c", "core.hooksPath=/dev/null", "upload-pack", repoTeamMirror(repo)], env ? { env } : undefined);
}
