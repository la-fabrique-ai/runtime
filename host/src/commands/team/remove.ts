// forge team remove <exécuteur> (hôte, #333) : un exécuteur resté après une baisse du nombre (converge le laisse,
// « not in the config ») est supprimé, après un oui. Jamais un membre de la config, jamais le contrôle, jamais un
// exécuteur qui tient une mission (ni une mission illisible). Son workspace est un dossier de l'hôte : il reste, et un
// exécuteur du même nom le reprend.
import { dropRedone } from "../../services/project/executor-aside.ts";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, mustSucceed } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { MISSION_KEY, readHeld } from "../../container-api/missions.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { workspacesDir } from "../../services/config/paths.ts";
import { deleteInstance, listInstances } from "../../services/incus/incus.ts";
import { removeSecret } from "../../container-api/secrets.ts";
import { projectMembers, TEAM_USAGE } from "../../services/project/project.ts";
import { prepareMark } from "../../services/project/prepare-state.ts";

export async function removeCommand(ctx: Context, p: ProjectConfig, name: string | undefined, force: boolean): Promise<number> {
  if (name === undefined) throw new ForgeError(`an executor is required.\n${TEAM_USAGE}`);
  const shown = printableText(name);
  const instance = (await listInstances(ctx)).find((i) => i.name === name);
  // Un exécuteur de la config se retire seulement quand son genre n'est plus
  // celui du projet (spec 5.1 : converge ne le convertit pas).
  const kind = p.executors.kind === "vm" ? "virtual-machine" : "container";
  const inConfig = projectMembers(p).some((m) => m.name === name && m.kind === "executor");
  // Une exception : un exécuteur hors service (le script de préparation du projet a échoué sur lui) se retire même dans la config ;
  // le converge suivant le recrée et rejoue le script. C'est la seule voie pour refaire un échec dont le script n'a pas changé.
  const mark = instance === undefined ? null : prepareMark(instance.config);
  // Une marque illisible vaut hors service : prepareRefusal conseille remove, puis converge.
  const outOfService = mark === "unreadable" || (mark !== null && mark.state === "failed");
  if (inConfig && !outOfService && (instance === undefined || instance.type === kind)) {
    throw new ForgeError(`${shown} is in the config: lower executors.count first (forge project, « change the size »), then forge team up.`);
  }
  if (instance === undefined || instance.config["user.forge.role"] !== "executor" || projectMembers(p).some((m) => m.name === name && m.kind !== "executor")) {
    throw new ForgeError(`${shown} is not an executor left on this host: forge team up lists those it leaves as is.`);
  }
  const held = readHeld(instance.config[MISSION_KEY]);
  if (held === "unreadable") throw new ForgeError(`${shown}'s mission cannot be read: nothing removed.`);
  if (held !== null) throw new ForgeError(`${shown} holds a mission (${printableText(held.subtask)}): nothing removed. Release it first: forge team release ${shown}.`);
  const workspace = join(workspacesDir(), name);
  if (!force) {
    const yes = await ctx.prompt.confirm(`Remove ${shown}? Its ${instance.type === "virtual-machine" ? "VM" : "container"} goes; its workspace stays in ${workspace}.`);
    if (yes !== true) {
      ctx.out(yes === null ? `Nothing removed. Without a terminal: forge team remove ${shown} --force.` : "Nothing removed.");
      return 1;
    }
  }
  ctx.out(`Removing ${shown}...`);
  await mustSucceed("incus delete", deleteInstance(ctx, name));
  // Son secret de VM : une instance recréée sous ce nom en reçoit un neuf.
  removeSecret(name);
  // Ce que l'hôte gardait d'un exécuteur refait parce qu'il perdait ses missions (T-183) : l'instance neuve repart sans.
  dropRedone(name);
  ctx.out(`Removed ${shown}. Its workspace stays in ${workspace}: an executor of that name takes it up again.`);
  return 0;
}
