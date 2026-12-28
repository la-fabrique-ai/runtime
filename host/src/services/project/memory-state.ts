// La mémoire de l'état en place, lue de l'hôte (T-18.2) : le problème d'un état
// déjà en dépassement, ce que le guide dit attendre, et le démarrage de l'hôte.
// Le calcul est celui de team-memory.ts ; ici, seulement la lecture d'Incus.
import { totalmem, uptime } from "node:os";
import type { Context } from "../../../../shared/src/system/context.ts";
import { loadConfig, parseConfig, type ForgeConfig } from "../config/config.ts";
import { configPath } from "../config/paths.ts";
import { pauseMarked } from "../../container-api/pause-marks.ts";
import { ensureRunning } from "../incus/session.ts";
import { MEMORY_STOPPED_KEY, markMemoryStopped } from "../incus/containers.ts";
import { listInstances, listInstancesOrFail, type Instance } from "../incus/incus.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { projectMembers } from "./project.ts";
import { readRaw } from "./write.ts";
import { bootDecision, bootLeftLine, fitsInPlace, hostReserveBytes, missionVmStoppedLine, missionVmHandStoppedLine, memoryInputs, overbooking, overbookingLine, planMemory, waitingLines } from "./team-memory.ts";

// Une VM qui tient une mission garde sa limite en place (la clé que missions.ts écrit).
const holdsMission = (i: Instance) => (i.config["user.forge.mission"] ?? "").trim() !== "";

// Les problèmes de mémoire de l'état d'aujourd'hui (un dépassement, une VM avec mission restée arrêtée) : [] quand tout tient, sans
// projet, ou quand Incus ne répond pas (une lecture muette n'est pas un dépassement).
export async function memoryProblems(ctx: Context, cfg: ForgeConfig, ram: number = totalmem(), read?: Instance[]): Promise<string[]> {
  if (cfg.project === null) return [];
  const instances = read ?? await listInstances(ctx);
  const { entries, outside, outsideBytes } = memoryInputs(cfg, projectMembers(cfg.project), instances, ram, holdsMission);
  const reserve = await hostReserveBytes(ctx);
  const o = overbooking(entries, outside, ram, reserve);
  const problems = o === null ? [] : [overbookingLine(o)];
  // Une VM qui tient une mission, arrêtée et qui ne tient pas : elle se voit ici, pas seulement au journal (T-37).
  // Une VM en pause n'en est pas une : elle attend `forge team resume`.
  for (const e of entries) {
    if (!e.vm || !e.exists || e.running || !e.held || e.paused === true) continue;
    // Marquée : la règle l'a laissée arrêtée, l'hôte la réessaie. Sans marque : arrêtée à la main, l'hôte n'y touche pas.
    if (instances.find((i) => i.name === e.name)?.config[MEMORY_STOPPED_KEY] === undefined) { problems.push(missionVmHandStoppedLine(e.name)); continue; }
    const f = fitsInPlace(entries, outsideBytes, ram, reserve, e.name, e.inPlace);
    if (!f.fits) problems.push(missionVmStoppedLine(e.name, f));
  }
  return problems;
}

// Les mêmes, pour ce qui n'a pas la config en main (l'état de l'hôte, la liste des tickets).
// Une config illisible n'est pas un problème de mémoire : [].
export async function currentMemoryProblems(ctx: Context, instances?: Instance[]): Promise<string[]> {
  let cfg: ForgeConfig;
  try { cfg = loadConfig(configPath()); } catch { return []; }
  return memoryProblems(ctx, cfg, undefined, instances);
}

// Ce qu'un projet voulu ferait attendre, depuis l'état d'aujourd'hui : les lignes
// du converge (WAITING…), lues avant d'écrire. `wanted` : la forme du guide, dont
// seuls la taille et le nombre des exécuteurs, leur genre et le contrôle comptent ici.
// [] sans projet déjà écrit (aucune instance), ou quand la config voulue ne se lit pas
// (l'écriture le dira).
export async function memoryWaits(ctx: Context, path: string, wanted: { executors: Record<string, unknown>; control: Record<string, unknown> }): Promise<string[]> {
  const raw = readRaw(path).raw;
  const old = raw.project;
  if (typeof old !== "object" || old === null || Array.isArray(old)) return [];
  const o = old as Record<string, unknown>;
  const executors: Record<string, unknown> = { ...(o.executors as Record<string, unknown> | undefined), count: wanted.executors.count };
  if (wanted.executors.memory === null) delete executors.memory; else if (wanted.executors.memory !== undefined) executors.memory = wanted.executors.memory;
  if (wanted.executors.kind === "container") delete executors.kind; else if (wanted.executors.kind === "vm") executors.kind = "vm";
  const control: Record<string, unknown> = { ...(o.control as Record<string, unknown> | undefined) };
  if (wanted.control.memory === null) delete control.memory; else if (wanted.control.memory !== undefined) control.memory = wanted.control.memory;
  let next: ForgeConfig;
  try {
    next = parseConfig(path, { ...raw, project: { ...o, executors, control } });
  } catch {
    return [];
  }
  if (next.project === null) return [];
  const ram = totalmem();
  const { entries, outsideBytes } = memoryInputs(next, projectMembers(next.project), await listInstances(ctx), ram, holdsMission);
  return waitingLines(planMemory(entries, outsideBytes, ram, await hostReserveBytes(ctx)), entries);
}

// Le démarrage de l'hôte : Incus ne relance que le contrôle (`boot.autostart`,
// posé par le converge) ; les exécuteurs arrêtés repartent ici, un à un, dans cet
// ordre : ceux qui tiennent une mission, puis le reste dans l'ordre de la config.
// Chacun est décidé sur l'état relu (le contrôle compte même pas encore revenu) :
// ce qui ne tient pas reste arrêté et se dit. Jamais le contrôle. Une panne n'arrête
// pas les suivants, et le prochain `forge team converge` démarre ce qui reste.
// Seulement peu après le démarrage de l'hôte : un service relancé plus tard (un
// converge) ne rallume pas un exécuteur que l'humain a arrêté. Et seulement ce qui
// tournait avant l'arrêt de l'hôte : Incus note cet état (`volatile.last_state.power`,
// RUNNING tant que l'instance tournait à l'arrêt de l'hôte, STOPPED après un arrêt
// à la main), même si `forge-api` redémarre dans la fenêtre : un exécuteur arrêté à la main reste arrêté.
export const BOOT_WINDOW_S = 900;

const ranBeforeShutdown = (i: Instance) => i.config["volatile.last_state.power"] === "RUNNING";

// Le service peut partir avant Incus : on attend que sa liste réponde (au plus
// `waitMs`), faute de quoi rien n'est démarré et le converge s'en charge.
async function instancesWhenUp(ctx: Context, waitMs: number, stepMs: number): Promise<Instance[] | null> {
  for (let waited = 0; ; waited += stepMs) {
    try { return await listInstancesOrFail(ctx); } catch { /* Incus pas encore là */ }
    if (waited >= waitMs) return null;
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

export async function startAfterBoot(ctx: Context, cfg: ForgeConfig, opts: { uptimeS?: number; ramBytes?: number; waitMs?: number; stepMs?: number } = {}): Promise<void> {
  if (cfg.project === null || (opts.uptimeS ?? uptime()) > BOOT_WINDOW_S) return;
  const executors = projectMembers(cfg.project).filter((m) => m.kind === "executor");
  const first = await instancesWhenUp(ctx, opts.waitMs ?? 300_000, opts.stepMs ?? 5_000);
  if (first === null) {
    ctx.err("forge api: Incus did not answer after the host's start: no executor was started; forge team converge starts them");
    return;
  }
  const held = new Set(first.filter(holdsMission).map((i) => i.name));
  const order = [...executors.filter((m) => held.has(m.name)), ...executors.filter((m) => !held.has(m.name))];
  for (const m of order) {
    try {
      const instances = await listInstancesOrFail(ctx);
      const mine = instances.find((i) => i.name === m.name);
      // Un exécuteur en container garde boot.autostart d'Incus : il repart avec l'hôte comme avant.
      if (mine === undefined || mine.status !== "Stopped" || mine.type !== "virtual-machine") continue;
      // En pause : il le reste, quoi qu'Incus ait noté de son état (`forge team resume` le reprend, par la règle).
      if (pauseMarked(mine.config)) continue;
      // Arrêté à la main avant l'arrêt de l'hôte : il le reste.
      if (!ranBeforeShutdown(mine)) continue;
      const ram = opts.ramBytes ?? totalmem();
      const { entries, outsideBytes } = memoryInputs(cfg, projectMembers(cfg.project), instances, ram, holdsMission);
      const d = bootDecision(entries, outsideBytes, ram, await hostReserveBytes(ctx), m.name);
      if (!d.start) {
        if (d.paused) continue;
        // Laissée arrêtée par la règle avec une mission : marquée, le minuteur la réessaie (T-37). Arrêtée à la main, jamais.
        ctx.err(`forge api: ${bootLeftLine(m.name, d)}`);
        if (holdsMission(mine)) await markMemoryStopped(ctx, m.name);
        continue;
      }
      ctx.out(`forge api: starting ${m.name} after the host's start`);
      await ensureRunning(ctx, m.name);
    } catch (e) {
      ctx.err(`forge api: ${m.name} did not start after the host's start (${printableText(e instanceof Error ? e.message : "internal error").slice(0, 300)}): forge team converge starts it`);
    }
  }
}
