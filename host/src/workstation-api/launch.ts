// La liste de lancement (le protocole d'un écran : launch.read, launch.write), derrière la table.
// La forme est déjà vérifiée par le schéma du verbe ; un fichier illisible est internal.
import { ForgeError } from "../../../shared/src/system/context.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { readLaunch as readFile, writeLaunch as writeFile } from "../services/project/launch.ts";

const read = (): Result<"launch.read"> => {
  try {
    return { launch: readFile() };
  } catch (e) {
    throw new RpcError("internal", e instanceof ForgeError ? e.message : String(e));
  }
};

export async function readLaunch(): Promise<Result<"launch.read">> {
  return read();
}

export async function writeLaunch(params: Params<"launch.write">): Promise<Result<"launch.write">> {
  try {
    writeFile(params.launch);
  } catch (e) {
    throw new RpcError("internal", e instanceof Error ? e.message : String(e));
  }
  return read();
}
