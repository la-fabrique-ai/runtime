// Les variables d'environnement de la prévisualisation d'un dépôt (le protocole d'un écran : preview-env.read,
// preview-env.write), derrière la table. La forme est déjà vérifiée par le schéma du verbe ; le dépôt doit être un
// dépôt déclaré du projet. Les valeurs ne sont rendues qu'à l'humain, par ce canal ; aucun container ne l'atteint.
import { ForgeError } from "../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { forgetEnvChecks, readEnvChecks, readPreviewEnv, storedPreviewEnvs, writePreviewEnv } from "../services/project/preview-env.ts";

const declared = (p: ProjectConfig, repository: string): void => {
  if (!Object.hasOwn(p.repositories, repository)) throw new RpcError("not-found", `${repository} is not a repository of the project`);
};

function read(repository: string): Result<"preview-env.read"> {
  try {
    const env = readPreviewEnv(repository);
    const checks = readEnvChecks()[repository]?.ignored ?? {};
    // Seuls les emplacements d'aujourd'hui : un constat d'un emplacement retiré ne se montre pas.
    const ignored = Object.fromEntries((env?.files ?? []).flatMap((f) => (Object.hasOwn(checks, f.path) ? [[f.path, checks[f.path]!]] : [])));
    return { repository, env, ignored };
  } catch (e) {
    throw new RpcError("internal", e instanceof ForgeError ? e.message : String(e));
  }
}

export async function readPreviewEnvVerb(p: ProjectConfig, params: Params<"preview-env.read">): Promise<Result<"preview-env.read">> {
  declared(p, params.repository);
  return read(params.repository);
}

export async function writePreviewEnvVerb(p: ProjectConfig, params: Params<"preview-env.write">): Promise<Result<"preview-env.write">> {
  declared(p, params.repository);
  try {
    writePreviewEnv(params.repository, params.env);
    forgetEnvChecks(params.repository, (params.env?.files ?? []).map((f) => f.path));
  } catch (e) {
    throw new RpcError("internal", e instanceof Error ? e.message : String(e));
  }
  return read(params.repository);
}

// Les dépôts qui gardent des variables sans plus être dans le projet : à nommer à l'humain avant de les retirer.
export async function orphansVerb(p: ProjectConfig): Promise<Result<"preview-env.orphans">> {
  try {
    return { orphans: storedPreviewEnvs().filter((s) => !Object.hasOwn(p.repositories, s.repository)) };
  } catch (e) {
    throw new RpcError("internal", e instanceof ForgeError ? e.message : String(e));
  }
}

// Retire les variables d'un dépôt qui n'est plus dans le projet, et rien d'autre : un dépôt déclaré se refuse (ses
// variables s'effacent par preview-env.write), un dépôt sans variables gardées est not-found. Le constat git va avec.
export async function forgetVerb(p: ProjectConfig, params: Params<"preview-env.forget">): Promise<Result<"preview-env.forget">> {
  if (Object.hasOwn(p.repositories, params.repository)) {
    throw new RpcError("refused", `${params.repository} is still a repository of the project: clear its variables from its settings`);
  }
  try {
    const held = storedPreviewEnvs().find((s) => s.repository === params.repository);
    if (held === undefined) throw new RpcError("not-found", `no preview variables are kept for ${params.repository}`);
    writePreviewEnv(params.repository, null);
    forgetEnvChecks(params.repository, []);
    return { repository: held.repository, files: held.files, vars: held.vars };
  } catch (e) {
    if (e instanceof RpcError) throw e;
    throw new RpcError("internal", e instanceof Error ? e.message : String(e));
  }
}
