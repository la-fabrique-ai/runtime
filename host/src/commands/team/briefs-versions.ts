// forge team briefs-versions <jeu> (hôte) : le numéro et les hashes des fichiers de chaque brief du jeu, lus
// ensemble, sur une ligne JSON. `forge briefs pull` s'en sert pour retenir la version qu'il a vue d'un brief
// dont il vient d'écrire tous les fichiers.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { briefsDir, isSetName } from "../../services/briefs/store.ts";
import { listVersions } from "../../services/briefs/receive.ts";

export async function briefsVersions(ctx: Context, p: ProjectConfig, set: string | undefined): Promise<number> {
  if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set ?? "")} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  ctx.out(JSON.stringify({ entries: listVersions(briefsDir(p), set) }));
  return 0;
}
