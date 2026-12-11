// forge team converge (hôte) : un projet converge en entier, le contrôle, les exécuteurs, le Pilote.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { restartApiService } from "../../container-api/access.ts";
import { MISSION_KEY, readHeld } from "../../container-api/missions.ts";
import type { ForgeConfig } from "../../services/config/config.ts";
import { provisioningMarker } from "../../services/incus/containers.ts";
import { readEnvFile } from "../../services/project/dotenv.ts";
import { forgeProject, incus, listInstances, type Instance } from "../../services/incus/incus.ts";
import { checkDeployKey } from "../../services/project/deploy-key.ts";
import { hostPath } from "../../services/config/host-paths.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { ensurePilot } from "../../services/sessions/pilot.ts";
import { CONTROL, ensureRepoMirrors, projectMembers, TEAM_USAGE, type TeamOptions, missionLabel, printTable } from "../../services/project/project.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { convergeControl, convergeExecutor, provisionControl, provisionExecutor } from "../../services/project/provision.ts";
import { hostReserveBytes, memoryWarning } from "../../services/project/team-memory.ts";
import { requireHostLfs } from "../../services/project/provision-parts.ts";

// La mission que tient un exécuteur (MISSION_KEY), lue comme l'API la lit ;
// "unreadable" pour une valeur abîmée, qui n'est ni libre ni lisible.
const heldMission = (i: Instance | undefined) => readHeld(i?.config[MISSION_KEY]);

// Les miroirs de chaque dépôt (l'agent SSH transmis), puis chaque membre :
// absent, il est provisionné ; à moitié provisionné, laissé tel quel ; présent,
// il reçoit les fichiers, devices et clones de la version courante. converge ne
// supprime jamais un container, et ne remplit pas les miroirs des agents : c'est
// le `done` de l'API qui y range une branche.
export async function converge(ctx: Context, p: ProjectConfig, cfg: ForgeConfig, team: string | undefined, opts: TeamOptions): Promise<number> {
  if (team !== undefined) {
    throw new ForgeError(`a project converges as a whole: forge team converge, without a team (got ${printableText(team)}).\n${TEAM_USAGE}`);
  }
  // Un .env illisible, ouvert aux autres ou mal formé arrête tout, avant le premier container.
  if (p.executors.env !== null) readEnvFile(p.executors.env);
  if (Object.values(p.repositories).some((r) => r.lfs)) await requireHostLfs(ctx);
  // Une clé de déploiement absente ou ouverte arrête tout, avant le premier miroir.
  for (const r of Object.values(p.repositories)) if (r.deployKey !== null) checkDeployKey(hostPath(r.deployKey));
  await ensureRepoMirrors(ctx, p);

  const existing = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  const wanted = projectMembers(p);
  // Le contrôle, prêt pour la session du Pilote ; ses instructions ont-elles changé ?
  let control: { changed: boolean } | null = null;
  for (const m of wanted) {
    if (!existing.has(m.name)) {
      await (m.kind === "control" ? provisionControl : provisionExecutor)(ctx, cfg, m);
      if (m.kind === "control") control = { changed: false };
      continue;
    }
    if (await provisioningMarker(ctx, m.name) !== null) {
      ctx.err(`WARNING: ${m.name} is half-provisioned: left as is. Delete it (incus --project ${forgeProject()} delete ${m.name} --force) and run converge again.`);
      continue;
    }
    ctx.out(`Updating ${m.name}...`);
    const r = await (m.kind === "control" ? convergeControl : convergeExecutor)(ctx, cfg, m);
    if (m.kind === "control") control = { changed: r.instructionsChanged };
    // Une session lancée ne relit pas ses instructions (#190, point 9).
    const holding = m.kind === "executor" ? heldMission(existing.get(m.name)) : null;
    if (r.instructionsChanged && holding !== null && holding !== "unreadable") {
      ctx.out(`NOTE: ${m.name}: its instructions changed; its session on ${holding.subtask} keeps the old ones until its next mission.`);
    }
  }
  // Le service ne connaît que les membres de la config qu'il a lue au démarrage.
  await restartApiService(ctx);
  if (control !== null) await pilotSession(ctx, control.changed);

  const instances = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  printTable(ctx, wanted.map((m) => [m.name, m.kind, instances.get(m.name)?.status ?? "Missing", missionLabel(m, heldMission(instances.get(m.name)))]));
  // Un exécuteur en trop (count abaissé) reste : son clone peut porter du travail.
  const declared = new Set(wanted.map((m) => m.name));
  for (const i of instances.values()) {
    const role = i.config["user.forge.role"];
    if (declared.has(i.name)) continue;
    // Un exécuteur en trop se retire d'une commande (#333), qui refuse tant qu'il tient une mission.
    if (role === "executor") ctx.out(`${i.name}: not in the config, left as is; forge team remove ${i.name} removes it`);
    if (role === "control") ctx.out(`${i.name}: not in the config, left as is`);
  }
  // Un avertissement, jamais un refus : les limites ne sont pas toutes atteintes en même temps.
  const overbooked = memoryWarning(cfg, await hostReserveBytes(ctx), opts.hostMemory);
  if (overbooked !== null) ctx.err(overbooked);
  return 0;
}

// La session du Pilote : lancée si elle ne tourne pas ; une session qui parle
// avec l'humain n'est jamais coupée, un changement de ses instructions se dit.
// Une session qui ne démarre pas est un avertissement : le reste du projet tourne.
async function pilotSession(ctx: Context, instructionsChanged: boolean): Promise<void> {
  try {
    if ((await ensurePilot(ctx)) === "started") {
      ctx.out(`Started the Pilot's session in ${CONTROL}.`);
    } else if (instructionsChanged) {
      ctx.out("NOTE: the Pilot's instructions changed; its session keeps the old ones until you run forge pilot <ticket> --fresh.");
    }
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(`WARNING: the Pilot's session did not start: ${e.message}`);
  }
}
