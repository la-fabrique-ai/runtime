// forge team preview start|run|stop (hôte) : le container d'aperçu du projet
// (spec 2026-12-14-host-preview-design.md). `start` le construit s'il le faut,
// le remet à son état propre et le démarre ; `run <ticket>` y lance en plus la liste de lancement du dépôt
// du ticket sur son commit, attaché au terminal ; `stop` l'arrête. Le relais vers le Mac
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
  if (action !== "run" && opts.ports !== undefined) throw new ForgeError(`--ports only goes with preview run\n${TEAM_USAGE}`);
  if (action === "run") {
    if (what === undefined) throw new ForgeError(`forge team preview run takes a ticket or --main\n${TEAM_USAGE}`);
    return previewRun(ctx, cfg, what, opts.ports, opts.run);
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
