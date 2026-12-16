// forge team preview start|stop (hôte) : le container d'aperçu du projet
// (spec 2026-12-14-host-preview-design.md). `start` le construit s'il le faut,
// le remet à son état propre, le démarre et lui donne le fichier d'environnement
// des exécuteurs ; `stop` l'arrête. Lancer la liste de lancement dedans et la
// relier au Mac viennent ensuite (forge preview).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ForgeConfig } from "../../services/config/config.ts";
import { PREVIEW, preparePreview, stopPreview } from "../../services/project/provision.ts";
import { TEAM_USAGE } from "../../services/project/project.ts";

export async function previewCommand(ctx: Context, cfg: ForgeConfig, action: string | undefined): Promise<number> {
  if (action === "start") {
    await preparePreview(ctx, cfg);
    ctx.out(`${PREVIEW} is running, from its clean state.`);
    return 0;
  }
  if (action === "stop") {
    ctx.out(await stopPreview(ctx) ? `${PREVIEW} stopped.` : `${PREVIEW} is not running.`);
    return 0;
  }
  throw new ForgeError(`forge team preview takes start or stop.\n${TEAM_USAGE}`);
}
