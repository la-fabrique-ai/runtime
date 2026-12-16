// forge team apply install|restart… (hôte, appelé par forge project) : applique tout de suite, aux VM d'exécuteurs
// déjà là, ce qu'un changement de réglage demande, et rien d'autre : `install` (les paquets) ; `restart` (mémoire,
// CPU, disque). Un exécuteur qui tient une mission (ou dont la mission est illisible) n'est jamais dérangé : il est
// marqué, et l'hôte fait le reste dès qu'il est libre. forge team converge garde son rôle : tout converger.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { MISSION_KEY, readHeld } from "../../container-api/missions.ts";
import { pauseMarked } from "../../container-api/pause-marks.ts";
import type { ForgeConfig } from "../../services/config/config.ts";
import { listInstances } from "../../services/incus/incus.ts";
import { projectMembers, TEAM_USAGE } from "../../services/project/project.ts";
import { applyExecutorChange, type ApplyScope } from "../../services/project/provision.ts";

export async function applyCommand(ctx: Context, p: ProjectConfig, cfg: ForgeConfig, words: string[]): Promise<number> {
  const bad = words.find((w) => w !== "install" && w !== "restart");
  if (words.length === 0 || bad !== undefined) {
    throw new ForgeError(`forge team apply takes install and/or restart${bad === undefined ? "" : `, not ${printableText(bad)}`}.\n${TEAM_USAGE}`);
  }
  const scope: ApplyScope = { install: words.includes("install"), restart: words.includes("restart") };
  const instances = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  let waiting = 0;
  for (const m of projectMembers(p)) {
    if (m.kind !== "executor") continue;
    const i = instances.get(m.name);
    // Un exécuteur absent se crée par converge ; un container n'a ni paquets ni redémarrage à faire ici.
    if (i === undefined || i.type !== "virtual-machine") continue;
    const held = readHeld(i.config[MISSION_KEY]);
    // En pause : comme une VM occupée, marquée et jamais démarrée ici ; le redémarrage
    // se fait après forge team resume, au plus tard à l'attribution suivante.
    const paused = pauseMarked(i.config);
    ctx.out(`${m.name}: ${paused ? "paused" : held === null ? "free" : "holds a mission"}`);
    if (!(await applyExecutorChange(ctx, cfg, m, scope, held !== null || paused))) waiting++;
  }
  ctx.out(JSON.stringify({ version: 1, waiting }));
  return 0;
}
