// Les verbes des briefs (T-160) : le retrait, l'accusé de réception, la lecture des numéros. Chacun fait ce que sa commande de l'hôte
// fait (`forge team briefs-remove`, `briefs-sent`, `briefs-versions`), avec le même cœur, les mêmes contrôles et les mêmes bornes.
// Ce qui vient du poste est déjà vérifié par le schéma (isSetName, isBriefPath) et revérifié ici par les mêmes fonctions : un nom
// ne devient un chemin que par elles. L'envoi et la réception d'un jeu entier ne passent pas par là (leur archive dépasse la requête).
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { BRIEF_BOUNDS } from "../../../shared/src/workstation-api/briefs-archive.ts";
import { removeBriefs } from "../commands/team/briefs-remove.ts";
import { briefsDir, isBriefPath, isSetName } from "../services/briefs/store.ts";
import { confirmSent, listVersions } from "../services/briefs/receive.ts";
import { readable } from "../services/briefs/write.ts";

export async function removeBrief(ctx: Context, p: ProjectConfig, params: Params<"briefs.remove">): Promise<Result<"briefs.remove">> {
  return removeBriefs(ctx, p, params.set, params.brief);
}

export function confirmSentVerb(p: ProjectConfig, params: Params<"briefs.sent">): Result<"briefs.sent"> {
  // Revérifié : un nom de jeu et des chemins valides, un nombre de lignes borné (le schéma l'a déjà fait).
  if (!isSetName(params.set)) throw new RpcError("usage", "not a brief set name");
  if (params.files.length > BRIEF_BOUNDS.files || !params.files.every((f) => isBriefPath(f.path))) throw new RpcError("usage", "the files are not paths of a brief set");
  try {
    readable(() => confirmSent(briefsDir(p), params.set, params.files));
  } catch (e) {
    if (e instanceof ForgeError && /^no brief set /.test(e.message)) throw new RpcError("not-found", e.message);
    throw e;
  }
  return { set: params.set, files: params.files.length };
}

export function readVersions(p: ProjectConfig, params: Params<"briefs.versions">): Result<"briefs.versions"> {
  if (!isSetName(params.set)) throw new RpcError("usage", "not a brief set name");
  return { entries: listVersions(briefsDir(p), params.set) };
}
