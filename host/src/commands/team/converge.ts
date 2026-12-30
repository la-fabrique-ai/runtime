// forge team converge (hôte) : un projet converge en entier, le contrôle, les exécuteurs, le Pilote.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { totalmem } from "node:os";
import { restartApiService } from "../../container-api/access.ts";
import { MISSION_KEY, readHeld } from "../../container-api/missions.ts";
import type { ForgeConfig } from "../../services/config/config.ts";
import { provisioningMarker } from "../../services/incus/containers.ts";
import { convergeStance } from "../../container-api/pause-marks.ts";
import { readEnvFile } from "../../services/project/dotenv.ts";
import { forgeProject, incus, listInstances, type Instance } from "../../services/incus/incus.ts";
import { checkDeployKey } from "../../services/project/deploy-key.ts";
import { hostPath } from "../../services/config/host-paths.ts";
import { convergeMark, type ConvergePhase } from "../../../../shared/src/steps/steps-file.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { markPilotInstructionsStale, restartPilotForUpdate } from "../../services/sessions/pilot.ts";
import { CONTROL, ensureRepoMirrors, ORCHESTRATOR, projectMembers, TEAM_USAGE, type TeamOptions, missionLabel, printTable } from "../../services/project/project.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { migrateLaunch } from "../../services/project/launch.ts";
import { executorsEnvNotice, convergeControl, convergeOrchestrator, convergeExecutor, provisionControl, provisionExecutor, requireVmRuntime } from "../../services/project/provision.ts";
import { hostReserveBytes, memoryInputs, memoryWarning, planMemory, waitingLines } from "../../services/project/team-memory.ts";
import { runPassage } from "../../services/egress/passage.ts";
import { requireHostLfs } from "../../services/project/provision-parts.ts";
import { applyPrepareChange } from "../../services/project/prepare-redo.ts";
import { PrepareFailure } from "../../services/project/prepare-run.ts";
import { readPrepareScript } from "../../services/project/prepare-script.ts";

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
  const phases = new Phases(ctx, opts.announceSteps === true);
  try {
    return await convergeAll(ctx, p, cfg, opts, phases);
  } catch (e) {
    phases.failOpen();
    throw e;
  }
}

// Les trois phases de la convergence, annoncées au poste qui la suit (`--announce-steps`), une ligne d'un format fixe
// chacune sur la sortie (shared/src/steps/steps-file.ts) : le poste ne lit aucun texte libre. Sans l'option, rien
// n'est écrit. Le contrôle passe avant les exécuteurs dans l'ordre de la convergence : un membre « contrôle » qui
// viendrait après un exécuteur serait compté dans la phase des exécuteurs.
class Phases {
  private open: ConvergePhase | null = null;
  private readonly seen = new Set<ConvergePhase>();
  private readonly ctx: Context;
  private readonly on: boolean;
  constructor(ctx: Context, on: boolean) { this.ctx = ctx; this.on = on; }
  begin(phase: ConvergePhase): void {
    if (this.open === phase) return;
    this.open = phase;
    this.seen.add(phase);
    if (this.on) this.ctx.out(convergeMark("begin", phase));
  }
  end(phase: ConvergePhase, ok = true): void {
    if (this.open !== phase) return;
    this.open = null;
    if (this.on) this.ctx.out(convergeMark(ok ? "end" : "fail", phase));
  }
  failOpen(): void { if (this.open !== null) this.end(this.open, false); }
  began(phase: ConvergePhase): boolean { return this.seen.has(phase); }
  get current(): ConvergePhase | null { return this.open; }
}

async function convergeAll(ctx: Context, p: ProjectConfig, cfg: ForgeConfig, opts: TeamOptions, phases: Phases): Promise<number> {
  phases.begin("orchestrator-control");
  // Un .env illisible, ouvert aux autres ou mal formé arrête tout, avant le premier container.
  if (p.executors.env !== null) readEnvFile(p.executors.env);
  // La liste de lancement d'avant (une par projet) devient celle du premier dépôt ; l'aperçu ne lit plus ce .env (T-46).
  const unreadable = migrateLaunch(p);
  if (unreadable !== null) ctx.err(`WARNING: the launch list is left as it is: ${printableText(unreadable)}`);
  executorsEnvNotice(ctx, p);
  if (Object.values(p.repositories).some((r) => r.lfs)) await requireHostLfs(ctx);
  // Une clé de déploiement absente ou ouverte arrête tout, avant le premier miroir.
  for (const r of Object.values(p.repositories)) if (r.deployKey !== null) checkDeployKey(hostPath(r.deployKey));
  let existing = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  const wanted = projectMembers(p);
  // Le genre des exécuteurs (spec 5.1) : converge ne convertit jamais, et
  // vérifie qu'il peut créer une VM avant de rien créer.
  const kind = p.executors.kind === "vm" ? "virtual-machine" : "container";
  const otherKind = wanted.filter((m) => m.kind === "executor" && existing.has(m.name) && existing.get(m.name)!.type !== kind).map((m) => m.name);
  if (otherKind.length > 0) {
    throw new ForgeError(`${otherKind.join(", ")} ${otherKind.length === 1 ? "is a" : "are"} ${kind === "container" ? "VM" : "container"}` +
      `${otherKind.length === 1 ? "" : "s"}, and the project now says ${p.executors.kind}: converge does not convert an executor. ` +
      `Remove ${otherKind.length === 1 ? "it" : "them"} first (forge team remove ${otherKind.join(" ")}; the workspace stays), then forge team up.`);
  }
  if (p.executors.kind === "vm" && wanted.some((m) => m.kind === "executor" && !existing.has(m.name))) await requireVmRuntime(ctx, opts.kvm);
  await ensureRepoMirrors(ctx, p);
  // Le script de préparation du projet (T-169) : un exécuteur libre qui n'a pas joué celui-ci est retiré (son dossier de travail
  // reste) et recréé plus bas, avec le script, par cette même convergence ; un occupé ou en pause est marqué, et refait par l'hôte
  // dès qu'il est libre. Avant la règle de la mémoire : ce qui est retiré compte comme absent.
  const redo = await applyPrepareChange(ctx, cfg, p, readPrepareScript(), { create: false, kvm: opts.kvm, before: () => (p.executors.kind === "vm" ? requireVmRuntime(ctx, opts.kvm) : Promise.resolve()) });
  for (const r of redo) {
    if (r.effect === "redone") ctx.out(`${r.executor}: the project's preparation script is not the one it played: removed, created again below (its workspace stays).`);
    if (r.effect === "marked") ctx.out(`NOTE: ${r.executor} holds a mission, a CI check or a pause: it is marked to be redone with the project's preparation script, takes no new mission, and the host redoes it once it is free.`);
  }
  const existing2 = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  existing.clear();
  for (const [k, v] of existing2) existing.set(k, v);

  // Le passage d'une forge en place (T-158.4) : chaque container qui a encore l'ancienne règle directe passe derrière le
  // proxy, vérifié avant chaque changement ; un en mission attend la fin de sa mission, et la commande dit ce qui reste.
  const passage = await runPassage(ctx, cfg, { uid: process.getuid!(), gid: process.getgid!() });
  if (passage.passed.length > 0) existing = new Map((await listInstances(ctx)).map((i) => [i.name, i]));

  // La règle de la mémoire (T-18) : la somme des limites en place plus la réserve
  // ne passe jamais la RAM. Ce qui rétrécit passe d'abord ; ce qui ne tient pas
  // (créer, démarrer, agrandir) attend, le contrôle jamais.
  const ram = opts.hostMemory ?? totalmem();
  const { entries, outsideBytes } = memoryInputs(cfg, wanted, [...existing.values()], ram, (i) => heldMission(i) !== null);
  const plan = planMemory(entries, outsideBytes, ram, await hostReserveBytes(ctx));
  const waiting = new Set([...plan.decisions].filter(([, d]) => d.wait).map(([n]) => n));
  const byName = new Map(wanted.map((m) => [m.name, m]));

  // L'orchestrateur, dans son conteneur (T-75), avant le contrôle : le Pilote y trouve son canal. Un contrôle
  // d'avant, qui le tient encore, le migre (T-75.4) ; une migration qui échoue est défaite, et le contrôle le garde
  // jusqu'au converge suivant : aucun second écrivain sur la base des tickets. Il ne compte pas dans la règle de
  // la mémoire comme membre : sa limite est posée.
  if (await convergeOrchestrator(ctx, cfg) === "legacy") {
    ctx.out(`NOTE: ${CONTROL} still runs the orchestrator: ${ORCHESTRATOR} could not be created, the next converge tries again.`);
  }

  // Le contrôle, prêt pour la session du Pilote ; ses instructions ont-elles changé ?
  let control: { changed: boolean } | null = null;
  let failedPreparations = redo.filter((r) => r.effect === "failed").length;
  for (const m of plan.order.map((n) => byName.get(n)!)) {
    const decision = plan.decisions.get(m.name)!;
    if (m.kind === "executor" && phases.current !== "executors") {
      phases.end("orchestrator-control");
      phases.begin("executors");
    }
    // Un instance qui tourne et dont l'agrandissement attend : le reste converge, pas sa limite.
    const growWaits = decision.wait && decision.what === "grow";
    // Une instance à créer ou à démarrer qui ne tient pas : on n'y touche pas.
    if (decision.wait && !growWaits) continue;
    if (!existing.has(m.name)) {
      if (m.kind === "control") await provisionControl(ctx, cfg, m);
      else {
        // Un exécuteur dont la préparation échoue est hors service : dit, et la convergence continue avec les autres (T-169).
        try {
          await provisionExecutor(ctx, cfg, m, { kvm: opts.kvm });
        } catch (e) {
          if (!(e instanceof PrepareFailure)) throw e;
          ctx.err(`WARNING: ${printableText(e.message).slice(0, 300)}`);
          failedPreparations++;
        }
      }
      if (m.kind === "control") control = { changed: false };
      continue;
    }
    if (await provisioningMarker(ctx, m.name) !== null) {
      ctx.err(`WARNING: ${m.name} is half-provisioned: left as is. Delete it (incus --project ${forgeProject()} delete ${m.name} --force) and run converge again.`);
      continue;
    }
    // En pause (arrêté) : converge le démarrerait, et lui rendrait la mémoire qu'il a
    // rendue ; il converge la fois suivante, une fois repris. Même règle que provision.ts : seul un exécuteur arrêté et
    // marqué est en pause. Un exécuteur qui tourne encore en attendant son repos (une marque d'attente seule) converge
    // comme les autres ; un qui tourne avec une marque de pause faite est un état à dire, et converge.
    const inst = existing.get(m.name);
    const stance = m.kind === "executor" ? convergeStance(inst?.config, inst?.status) : "free";
    if (stance === "paused") {
      ctx.out(`${m.name}: paused, left as is; forge team resume ${m.name}, then converge again, updates it`);
      continue;
    }
    if (stance === "inconsistent") ctx.out(`NOTE: ${m.name} is marked paused but runs: forge team resume ${m.name} repairs it.`);
    ctx.out(`Updating ${m.name}...`);
    const holding = m.kind === "executor" ? heldMission(existing.get(m.name)) : null;
    // Une mission illisible n'est pas libre : une VM qui la porte ne redémarre pas.
    const r = m.kind === "control" ? await convergeControl(ctx, cfg, m)
      : await convergeExecutor(ctx, cfg, m, { busy: holding !== null, holdMemory: growWaits });
    if (m.kind === "control") control = { changed: r.instructionsChanged };
    // Une session lancée ne relit pas ses instructions (#190, point 9).
    if (r.instructionsChanged && holding !== null && holding !== "unreadable") {
      ctx.out(`NOTE: ${m.name}: its instructions changed; its session on ${holding.subtask} keeps the old ones until its next mission.`);
    }
  }
  phases.end("orchestrator-control");
  // A project without executors still announces the phase, empty, so that a reader does not wait for it.
  if (!phases.began("executors")) phases.begin("executors");
  phases.end("executors", failedPreparations === 0);
  for (const line of waitingLines(plan, entries)) ctx.err(line);
  // Le service ne connaît que les membres de la config qu'il a lue au démarrage.
  await restartApiService(ctx);
  if (control !== null) {
    phases.begin("pilot");
    await pilotSession(ctx, control.changed);
    phases.end("pilot");
  }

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
  // Les limites voulues, pas celles en place : un avertissement, jamais un refus.
  const overbooked = memoryWarning(cfg, await hostReserveBytes(ctx), opts.hostMemory);
  if (overbooked !== null) ctx.err(overbooked);
  // Un exécuteur hors service ne retient pas les autres, mais la convergence ne se dit pas réussie.
  return failedPreparations > 0 ? 1 : 0;
}

// La session du Pilote : lancée si elle ne tourne pas ; si ses consignes ont changé, elle repart sur une
// session neuve (T-31), après la fin d'un tour en cours, sans question, sauf au milieu d'un échange avec l'humain
// (T-62). Toute convergence tente la reprise tant que le marqueur reste, mais seule celle qui change les consignes
// attend ; les autres regardent une fois. Un tour qui dure au-delà d'un délai court n'est pas coupé : le Pilote garde ses anciennes consignes, la note « à relancer » (pilot-stale.ts) reste, la station la lit dans
// `forge team status --json` (pilotStale) et l'hôte relance le Pilote dès qu'il est au repos (restartPilotIfDue, T-167).
// Une session qui ne démarre pas est un avertissement : le reste du projet tourne.
async function pilotSession(ctx: Context, instructionsChanged: boolean): Promise<void> {
  try {
    if (instructionsChanged) markPilotInstructionsStale();
    const outcome = await restartPilotForUpdate(ctx, { changed: instructionsChanged });
    if (outcome === "started") ctx.out(`Started the Pilot's session in ${CONTROL}.`);
    else if (outcome === "restarted") ctx.out("The Pilot restarted on a new session: it reads its new instructions.");
    else if (outcome === "gone") ctx.out("The Pilot's session is not running: the next one reads the new instructions.");
    else if (outcome === "talking") ctx.out("The Pilot did not restart: you spoke with it a short while ago, and a restart would cut that exchange. The host restarts it by itself once it is at rest and the exchange is over (forge team status says where it stands).");
    else if (outcome === "kept") ctx.out("The Pilot did not restart: it was still working. The host restarts it by itself as soon as it is at rest and nothing waits for it (forge team status says where it stands).");
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    ctx.err(`WARNING: the Pilot's session did not start: ${e.message}`);
  }
}
