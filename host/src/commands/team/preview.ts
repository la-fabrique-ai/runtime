// forge team preview start|run|stop (hôte) : le container d'aperçu du projet
// (spec 2026-12-14-host-preview-design.md). `start` le construit s'il le faut,
// le remet à son état propre, le démarre et lui donne le fichier d'environnement
// des exécuteurs ; `run <ticket|--main>` y lance en plus la liste de lancement
// sur le commit, attaché au terminal ; `stop` l'arrête. Le relais vers le Mac
// vient ensuite (forge preview).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ForgeConfig } from "../../services/config/config.ts";
import { PREVIEW, preparePreview, stopPreview } from "../../services/project/provision.ts";
import { previewPipe, previewRun } from "../../services/project/preview-run.ts";
import { TEAM_USAGE, type TeamOptions } from "../../services/project/project.ts";

export async function previewCommand(
  ctx: Context, cfg: ForgeConfig, action: string | undefined, what: string | undefined,
  opts: TeamOptions = {},
): Promise<number> {
  if (action !== "run" && (opts.main || opts.ports !== undefined)) throw new ForgeError(`--main and --ports only go with preview run\n${TEAM_USAGE}`);
  if (action === "run") {
    if ((what === undefined) === (opts.main !== true)) throw new ForgeError(`forge team preview run takes a ticket or --main, one of them\n${TEAM_USAGE}`);
    return previewRun(ctx, cfg, what ?? "--main", opts.ports, opts.run);
  }
  if (action === "pipe") return previewPipe(ctx, what);
  if (what !== undefined) throw new ForgeError(`forge team preview ${action} takes nothing more\n${TEAM_USAGE}`);
  if (action === "start") {
    await preparePreview(ctx, cfg);
    ctx.out(`${PREVIEW} is running, from its clean state.`);
    return 0;
  }
  if (action === "stop") {
    ctx.out(await stopPreview(ctx) ? `${PREVIEW} stopped.` : `${PREVIEW} is not running.`);
    return 0;
  }
  throw new ForgeError(`forge team preview takes start, run, pipe or stop.\n${TEAM_USAGE}`);
}
