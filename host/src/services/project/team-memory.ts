// The memory the project's containers' limits promise, against what the host has (#143).
// A container only has to reach its limit for the host to feel it: limits that
// add up to more than the RAM leave the host to the kernel's OOM killer, which
// does not pick containers. Pure arithmetic, plus one read of the reserve.
import { totalmem } from "node:os";
import type { Context } from "../../../../shared/src/system/context.ts";
import type { ForgeConfig } from "../config/config.ts";
import type { Instance } from "../incus/incus.ts";
import { pauseMarked } from "../../container-api/pause-marks.ts";
import { projectMembers, type ProjectMember } from "./project.ts";

// The slices Ansible protects with MemoryMin (role forge_memory_watchdog): sshd
// and Incus live in system.slice, the forge user's session and `forge` in user.slice.
export const RESERVED_SLICES = ["system.slice", "user.slice"] as const;

// An Incus size ("12GiB", "512MiB", "4GB") or a percentage of the host's RAM
// ("75%"), in bytes. Config validation already refused anything else.
export function limitBytes(limit: string, ramBytes: number): number {
  const percent = limit.match(/^(\d+)%$/);
  if (percent) return Math.floor((ramBytes * Number(percent[1])) / 100);
  const m = limit.match(/^([0-9]+(?:\.[0-9]+)?)([kKMGTPE]?)(i?)B$/);
  if (!m) return 0;
  // "GiB" is 1024 cubed, "GB" 1000 cubed; no prefix, bytes.
  const power = ("kmgtpe".indexOf(m[2].toLowerCase()) + 1);
  return Math.floor(Number(m[1]) * (m[3] === "i" ? 1024 : 1000) ** power);
}

// What the Ansible role keeps for the host: the sum of the slices' MemoryMin.
// The reserve is a barrier of the memory rule (T-18): a slice whose value cannot
// be read (`infinity`, no systemctl, an error) counts for the role's default
// (forge_memory_watchdog_reserve_*), never for zero, which would let the rule
// hand the host's own memory to the VMs.
export const RESERVE_FALLBACK_BYTES: Record<(typeof RESERVED_SLICES)[number], number> = {
  "system.slice": 384 * 2 ** 20,
  "user.slice": 256 * 2 ** 20,
};

export async function hostReserveBytes(ctx: Context): Promise<number> {
  // Les deux lectures partent ensemble ; la somme ne dépend pas de l'ordre.
  const reads = await Promise.all(RESERVED_SLICES.map(async (slice) => {
    const r = await ctx.exec(["systemctl", "show", "-p", "MemoryMin", "--value", slice]);
    const value = r.stdout.trim();
    return r.code === 0 && /^[0-9]+$/.test(value) ? Number(value) : RESERVE_FALLBACK_BYTES[slice];
  }));
  return reads.reduce((a, b) => a + b, 0);
}

const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;

// What takes the profile's limit, said only for a limit the config does not set (#191).
function profileNote(executors: string | null, control: string | null, profile: string): string {
  const unset = [executors === null ? "an executor without project.executors.memory" : null,
    control === null ? "the control container without project.control.memory" : null].filter((x) => x !== null);
  return unset.length === 0 ? "" : `${unset.join(", and ")} ${unset.length === 1 ? "gets" : "get"} the profile's limit (limits.memory, ${profile}): `;
}

// The warning, or null when the limits fit. Every container of the project
// counts: an executor has `project.executors.memory`, or the profile's limit
// (limits.memory) like the control container.
export function memoryWarning(cfg: ForgeConfig, reserveBytes: number, ramBytes: number = totalmem()): string | null {
  if (cfg.project === null) return null;
  const all = projectMembers(cfg.project);
  const p = cfg.project;
  const promised = all.reduce((sum, m) => sum + memberLimitBytes(cfg, m.kind === "executor" ? "executor" : "control", ramBytes), 0);
  const room = Math.max(0, ramBytes - reserveBytes);
  if (promised <= room) return null;
  return `WARNING: the ${all.length} containers' memory limits add up to ${gib(promised)}, more than the ${gib(room)} this host ` +
    `has for them (${gib(ramBytes)} of RAM, ${gib(reserveBytes)} kept for the host). Containers that all fill their limit ` +
    `at once leave the host out of memory. ${profileNote(p.executors.memory, p.control.memory, cfg.limits.memory)}` +
    `lower one of them, lower executors.count, or use a bigger host.`;
}

// ---------------------------------------------------------------- la règle de l'état en place (T-18)
// À tout moment : la somme des limites EN PLACE des instances qui tournent, plus
// la réserve de l'hôte, ne dépasse pas la RAM. Le converge ne crée, ne démarre
// ni n'agrandit une instance si cela l'enfreint ; ce qui ne tient pas attend.
// Une VM qui tient une mission garde sa limite en place (elle attend son
// redémarrage), d'où `held`. Un seul calcul, pur : le converge le lit, et la
// reprise après le redémarrage d'une VM (restartFreeVm) aussi.
//
// Ce qu'Incus compte : une VM prend `limits.memory` (la RAM de QEMU) et finit
// par la toucher en entier ; un container est borné par son cgroup à sa limite,
// et sans limite propre il prend celle du profil. Dans les deux cas la limite
// compte, pas ce que l'instance touche ; une instance arrêtée ne compte pas.

export type MemoryEntry = {
  name: string;
  kind: "control" | "executor";
  exists: boolean;
  running: boolean;
  // La limite en place (limits.memory de l'instance, sinon celle du profil), en octets ; 0 pour une instance à créer.
  inPlace: number;
  // La limite que la config veut.
  target: number;
  // Elle ne peut pas changer maintenant : une VM qui tient une mission.
  held: boolean;
  // Une VM (existante, ou à créer dans un projet d'exécuteurs VM). Seule une VM attend.
  vm: boolean;
  // Arrêtée et marquée en pause : un seul choix partout (T-37). Elle ne compte pas (arrêtée, elle rend
  // sa mémoire) et la règle ne la démarre jamais : seule `forge team resume` le fait, et par `fitsInPlace`,
  // qui lui retrouve sa place ou dit qu'elle manque. Ni `WAITING`, ni démarrage de l'hôte.
  paused?: boolean;
};

export type MemoryDecision =
  | { wait: false; shrinks: boolean }
  | { wait: true; what: "create" | "start" | "grow"; needBytes: number; missingBytes: number };

export type MemoryPlan = {
  roomBytes: number;
  // Ce qui est promis une fois toutes les décisions « go » appliquées.
  promisedBytes: number;
  decisions: Map<string, MemoryDecision>;
  // L'ordre d'application : ce qui rétrécit d'abord, le contrôle, puis le reste.
  order: string[];
};

// La limite que la config donne à un membre, en octets.
export function memberLimitBytes(cfg: ForgeConfig, kind: "control" | "executor", ramBytes: number): number {
  const p = cfg.project;
  const set = p === null ? null : kind === "executor" ? p.executors.memory : p.control.memory;
  return limitBytes(set ?? cfg.limits.memory, ramBytes);
}

// La limite en place d'une instance : celle qu'Incus lui donne (sa clé locale, sinon celle de SES profils :
// `expanded_config`). Le proxy d'egress n'a que celle de son profil (512 MiB) : lire la seule config locale
// lui prêtait la limite du profil de l'hôte (75 % de la RAM), d'où un total de 49,1 GiB pour 26,5 (T-44.2).
// Sans aucune limite lue, la limite du profil de forge.
export function inPlaceBytes(cfg: ForgeConfig, i: Pick<Instance, "config" | "expandedConfig">, ramBytes: number): number {
  return limitBytes(i.expandedConfig["limits.memory"] || i.config["limits.memory"] || cfg.limits.memory, ramBytes);
}

// L'ordre des décisions : le contrôle, une VM arrêtée qui tient une mission, le reste (tri stable).
const queueRank = (e: MemoryEntry) => (e.kind === "control" ? 0 : e.exists && !e.running && e.held ? 1 : 2);

// `outsideBytes` : les instances qui tournent hors de la config (un exécuteur en trop).
export function planMemory(entries: MemoryEntry[], outsideBytes: number, ramBytes: number, reserveBytes: number): MemoryPlan {
  const roomBytes = Math.max(0, ramBytes - reserveBytes);
  const after = (e: MemoryEntry) => (e.held ? e.inPlace : e.target);
  let promised = outsideBytes + entries.reduce((s, e) => s + (e.exists && e.running ? e.inPlace : 0), 0);
  const decisions = new Map<string, MemoryDecision>();
  // 1. Ce qui rétrécit libère sa place avant tout le reste.
  for (const e of entries) {
    if (e.exists && e.running && after(e) < e.inPlace) promised -= e.inPlace - after(e);
  }
  // 2. Le contrôle d'abord (il n'attend jamais), puis une VM arrêtée qui tient une mission (elle reprend sa
  // place avant qu'une création ne la prenne), puis le reste dans l'ordre de la config.
  const queue = [...entries].sort((a, b) => queueRank(a) - queueRank(b));
  for (const e of queue) {
    const shrinks = e.exists && e.running && after(e) < e.inPlace;
    // Une VM en pause n'est pas démarrée par la règle : rien à attendre, rien à réserver.
    if (e.paused === true && e.exists && !e.running) { decisions.set(e.name, { wait: false, shrinks }); continue; }
    let what: "create" | "start" | "grow" | null = null;
    let need = 0;
    if (!e.exists) { what = "create"; need = e.target; }
    else if (!e.running) { what = "start"; need = after(e); }
    else if (after(e) > e.inPlace) { what = "grow"; need = after(e) - e.inPlace; }
    if (what === null) { decisions.set(e.name, { wait: false, shrinks }); continue; }
    // Un container, le contrôle compris, n'attend jamais : il est borné par son cgroup, et un
    // dépassement reste l'avertissement d'avant T-18. Il compte pourtant dans la somme.
    if (!e.vm || promised + need <= roomBytes) {
      promised += need;
      decisions.set(e.name, { wait: false, shrinks });
    } else {
      decisions.set(e.name, { wait: true, what, needBytes: need, missingBytes: promised + need - roomBytes });
    }
  }
  const rank = (e: MemoryEntry) => (e.exists && e.running && after(e) < e.inPlace ? 0 : 1 + queueRank(e));
  const order = entries.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).map((x) => x.e.name);
  return { roomBytes, promisedBytes: promised, decisions, order };
}

// Ce qui attend, dit pour l'humain : quoi, combien manque, et ce qui le débloque.
export function waitingLines(plan: MemoryPlan, entries: MemoryEntry[]): string[] {
  const lines: string[] = [];
  for (const e of entries) {
    const d = plan.decisions.get(e.name);
    if (d === undefined || !d.wait) continue;
    const verb = d.what === "create" ? "creation" : d.what === "start" ? "start" : "growth";
    lines.push(`WAITING: ${e.name}'s ${verb} needs ${gib(d.needBytes)} and ${gib(d.missingBytes)} of memory are missing ` +
      `(the limits in place plus the host's reserve would pass the host's RAM).`);
  }
  if (lines.length > 0) {
    const held = entries.filter((e) => e.held && e.inPlace !== e.target).map((e) => e.name);
    lines.push(held.length > 0
      ? `${held.join(", ")} keep${held.length === 1 ? "s" : ""} the size in place while on a mission: once free, the host restarts ${held.length === 1 ? "it" : "them"} ` +
        `with the new size and creates what waits; if that does not happen, run forge team converge again.`
      : "Lower an instance's memory (project.executors.memory, project.control.memory) or executors.count, or free memory, then run forge team converge again.");
  }
  return lines;
}

// Les entrées du calcul, lues de l'état d'Incus : les membres de la config, et
// la mémoire des instances qui tournent hors d'elle. `busy` : une VM d'exécuteur
// qui tient une mission (elle garde sa limite en place).
export function memoryInputs(cfg: ForgeConfig, members: ProjectMember[], instances: Instance[], ramBytes: number,
  busy: (i: Instance) => boolean): { entries: MemoryEntry[]; outsideBytes: number; outside: { name: string; bytes: number; vm: boolean }[] } {
  const byName = new Map(instances.map((i) => [i.name, i]));
  const declared = new Set(members.map((m) => m.name));
  const entries = members.map((m): MemoryEntry => {
    const i = byName.get(m.name);
    return {
      name: m.name, kind: m.kind === "executor" ? "executor" : "control",
      exists: i !== undefined, running: i !== undefined && i.status !== "Stopped",
      inPlace: i === undefined ? 0 : inPlaceBytes(cfg, i, ramBytes),
      target: memberLimitBytes(cfg, m.kind === "executor" ? "executor" : "control", ramBytes),
      vm: m.kind === "executor" && (i === undefined ? cfg.project?.executors.kind === "vm" : i.type === "virtual-machine"),
      held: i !== undefined && i.type === "virtual-machine" && m.kind === "executor" && busy(i),
      paused: i !== undefined && i.status === "Stopped" && m.kind === "executor" && pauseMarked(i.config),
    };
  });
  const outside = instances.filter((i) => !declared.has(i.name) && i.status !== "Stopped")
    .map((i) => ({ name: i.name, bytes: inPlaceBytes(cfg, i, ramBytes), vm: i.type === "virtual-machine" }));
  return { entries, outsideBytes: outside.reduce((sum, o) => sum + o.bytes, 0), outside };
}

// ---------------------------------------------------------------- l'état en dépassement et le démarrage de l'hôte (T-18.2)

export type Overbooking = {
  ramBytes: number; reserveBytes: number; roomBytes: number; promisedBytes: number; overBytes: number;
  // Les instances qui tournent et ce que leur limite en place promet, la plus grosse d'abord.
  running: { name: string; kind: "control" | "executor" | "outside"; bytes: number; vm: boolean }[];
};

// L'état d'aujourd'hui, sans rien de voulu : la somme des limites en place des
// instances qui tournent dépasse-t-elle ce que l'hôte a pour elles ? null si non.
// Même arithmétique que planMemory (celle des entrées de memoryInputs), lue par
// le problème affiché ; le converge, lui, ne lit que ce qui change.
export function overbooking(entries: MemoryEntry[], outside: { name: string; bytes: number; vm: boolean }[], ramBytes: number, reserveBytes: number): Overbooking | null {
  const running = [
    ...entries.filter((e) => e.exists && e.running).map((e) => ({ name: e.name, kind: e.kind, bytes: e.inPlace, vm: e.vm })),
    ...outside.map((o) => ({ name: o.name, kind: "outside" as const, bytes: o.bytes, vm: o.vm })),
  ].sort((a, b) => b.bytes - a.bytes);
  const promisedBytes = running.reduce((s, r) => s + r.bytes, 0);
  const roomBytes = Math.max(0, ramBytes - reserveBytes);
  if (promisedBytes <= roomBytes) return null;
  // Un hôte tout en containers n'a rien à lever : seul le dépassement qu'une VM tient est un problème.
  if (!running.some((r) => r.vm)) return null;
  return { ramBytes, reserveBytes, roomBytes, promisedBytes, overBytes: promisedBytes - roomBytes, running };
}

// La ligne du problème : les chiffres, et quoi faire. Rien ne s'arrête tout seul :
// une VM qui tient une mission ne se coupe pas sous l'humain.
export function overbookingLine(o: Overbooking): string {
  const biggest = o.running.find((r) => r.kind === "executor" && r.vm) ?? o.running.find((r) => r.vm)!;
  // De quoi le total est fait : une limite par instance qui tourne (celle d'`incus list`), la réserve à part.
  const parts = o.running.map((r) => `${r.name} ${gib(r.bytes)}`).join(", ");
  return `memory: the running instances' limits add up to ${gib(o.promisedBytes)} (${parts}), ${gib(o.overBytes)} more than the ${gib(o.roomBytes)} ` +
    `this host has for them (${gib(o.ramBytes)} of RAM, ${gib(o.reserveBytes)} kept for the host): the host can run out of memory. ` +
    `Free some by ending the mission of ${biggest.name} (${gib(biggest.bytes)}, the biggest) and stopping it (incus stop ${biggest.name}), ` +
    `or lower project.executors.memory or executors.count; then run forge team converge, which starts only what fits.`;
}

export type BootDecision = { start: true } | { start: false; paused: true } | { start: false; paused?: undefined; needBytes: number; missingBytes: number };

// Au démarrage de l'hôte, Incus ne relance que le contrôle (boot.autostart) ; les
// exécuteurs arrêtés repartent un à un, par le service de l'API, tant que la
// règle tient. Un contrôle pas encore revenu compte quand même (il ne reste
// jamais arrêté) : ce qu'on démarre ne lui prend pas sa place.
// `name` : l'exécuteur arrêté dont on décide ; il compte à sa limite en place,
// celle qu'il aura en repartant.
export function bootDecision(entries: MemoryEntry[], outsideBytes: number, ramBytes: number, reserveBytes: number, name: string): BootDecision {
  const e = entries.find((x) => x.name === name);
  // Seule une VM reste arrêtée : un container (Incus le relance seul) repart comme avant.
  if (e === undefined || !e.exists || e.running || !e.vm) return { start: true };
  // Une VM en pause ne repart pas avec l'hôte : `forge team resume`, par la règle (fitsInPlace).
  if (e.paused === true) return { start: false, paused: true };
  const roomBytes = Math.max(0, ramBytes - reserveBytes);
  const promised = outsideBytes + entries.reduce((s, x) => s + (x.kind === "control" && x.exists && !x.running ? x.inPlace
    : x.exists && x.running ? x.inPlace : 0), 0);
  return promised + e.inPlace <= roomBytes ? { start: true }
    : { start: false, needBytes: e.inPlace, missingBytes: promised + e.inPlace - roomBytes };
}

// Une VM qui tient une mission et reste arrêtée faute de place (au démarrage de l'hôte, à la convergence, ou
// parce que la place a été reprise depuis) : un problème de l'hôte, que l'humain voit dans `forge team status`
// et dans les problèmes de `tickets.list`. L'hôte réessaie seul (restarts.ts) : la ligne le dit.
export function missionVmStoppedLine(name: string, f: Extract<MemoryFit, { fits: false }>): string {
  return `${name} holds a mission and is stopped: its start needs ${gib(f.needBytes)} and ${gib(f.missingBytes)} of memory are missing ` +
    `(the limits in place plus the host's reserve would pass the host's RAM). The host starts it by itself once memory is free; ` +
    `free memory, or lower the executors' memory, then run forge team converge.`;
}

export function missionVmHandStoppedLine(name: string): string {
  return `${name} holds a mission and is stopped, not by the memory rule: the host does not restart it. ` +
    `Start it (forge team converge) or release its mission.`;
}

export function bootLeftLine(name: string, d: Extract<BootDecision, { needBytes: number }>): string {
  return `${name} was left stopped at the host's start: its ${gib(d.needBytes)} would pass the host by ${gib(d.missingBytes)} ` +
    `(the limits in place plus the host's reserve). The control container is never the one left stopped. ` +
    `Free memory, or lower the executors' memory, then run forge team converge.`;
}

// Ce que la VM `name` peut prendre MAINTENANT : seul compte ce qui est en place (limites des instances qui
// tournent), sans créditer une réduction qui n'a pas eu lieu. `newBytes` est la limite qu'elle aura une fois
// créée, démarrée ou agrandie ; sa limite en place sort de la somme si elle tourne. Une instance qui n'est pas
// une VM ne retient rien (elle n'attend jamais). Le même calcul pour l'attribution d'une mission, le chemin de
// T-17 (applyExecutorChange), le redémarrage d'une VM libre et la création de ce qui attendait.
export type MemoryFit = { fits: true } | { fits: false; needBytes: number; missingBytes: number };
export function fitsInPlace(entries: MemoryEntry[], outsideBytes: number, ramBytes: number, reserveBytes: number,
  name: string, newBytes: number): MemoryFit {
  const self = entries.find((e) => e.name === name);
  if (self === undefined || !self.vm) return { fits: true };
  // Une VM qui tourne et ne grandit pas ne prend rien de plus : une réduction passe toujours, même dans un hôte déjà en dépassement.
  if (self.exists && self.running && newBytes <= self.inPlace) return { fits: true };
  const room = Math.max(0, ramBytes - reserveBytes);
  const inPlace = outsideBytes + entries.reduce((s, e) => s + (e.exists && e.running && e.name !== name ? e.inPlace : 0), 0);
  const missing = inPlace + newBytes - room;
  return missing <= 0 ? { fits: true } : { fits: false, needBytes: newBytes, missingBytes: missing };
}

// La même, lue de l'état d'Incus.
export async function vmFit(ctx: Context, cfg: ForgeConfig, instances: Instance[], name: string, newBytes: (e: MemoryEntry) => number,
  ramBytes: number = totalmem()): Promise<MemoryFit> {
  if (cfg.project === null) return { fits: true };
  const { entries, outsideBytes } = memoryInputs(cfg, projectMembers(cfg.project), instances, ramBytes,
    (i) => (i.config["user.forge.mission"] ?? "").trim() !== "");
  const self = entries.find((e) => e.name === name);
  if (self === undefined) return { fits: true };
  return fitsInPlace(entries, outsideBytes, ramBytes, await hostReserveBytes(ctx), name, newBytes(self));
}

export const missingMessage = (name: string, what: string, f: Extract<MemoryFit, { fits: false }>): string =>
  `${name}'s ${what} needs ${gib(f.needBytes)} and ${gib(f.missingBytes)} of memory are missing ` +
  `(the limits in place plus the host's reserve would pass the host's RAM)`;
