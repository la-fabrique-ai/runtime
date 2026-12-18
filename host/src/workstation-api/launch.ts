// Les listes de lancement des dépôts (le protocole d'un écran : launch.read, launch.write), derrière la table.
// La forme est déjà vérifiée par le schéma du verbe ; le dépôt doit être un dépôt déclaré du projet ; un fichier
// illisible est internal.
import { ForgeError } from "../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { readLaunch as readFile, writeLaunch as writeFile } from "../services/project/launch.ts";

const declared = (p: ProjectConfig, repository: string): void => {
  if (!Object.hasOwn(p.repositories, repository)) throw new RpcError("not-found", `${repository} is not a repository of the project`);
};

const read = (p: ProjectConfig, repository: string): Result<"launch.read"> => {
  try {
    return { repository, launch: readFile(p, repository) };
  } catch (e) {
    throw new RpcError("internal", e instanceof ForgeError ? e.message : String(e));
  }
};

export async function readLaunch(p: ProjectConfig, params: Params<"launch.read">): Promise<Result<"launch.read">> {
  declared(p, params.repository);
  return read(p, params.repository);
}

export async function writeLaunch(p: ProjectConfig, params: Params<"launch.write">): Promise<Result<"launch.write">> {
  declared(p, params.repository);
  try {
    writeFile(p, params.repository, params.launch);
  } catch (e) {
    throw new RpcError("internal", e instanceof Error ? e.message : String(e));
  }
  return read(p, params.repository);
}
