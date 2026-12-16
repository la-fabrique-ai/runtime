// Ce qu'un changement du projet fait à l'équipe qui tourne, dit avant l'écriture, et appliqué après, seul :
// un réglage des VM (paquets, mémoire, CPU, disque) ne demande ni un converge entier ni un autre geste
// que le sien (forge team apply, sur l'hôte) ; le reste du projet est tout converger (forge team up).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { answered, remoteAttach, remoteExec } from "../../services/host/remote.ts";
import type { LaptopHost } from "../../services/host/state.ts";
import { STATUS, up } from "../team/up.ts";

// La part du projet que ce guide compare : seulement les exécuteurs, le reste est « tout converger ».
type Shape = { repositories: unknown; executors: { count: number; memory: string | null; cpu?: number | null; kind?: string; disk?: string | null; packages?: string[] }; control: unknown };

// `restart` : les réglages d'une VM qui ne s'appliquent qu'à son redémarrage ; `install` : ses paquets ;
// `full` : autre chose que ces réglages (un dépôt, le nombre, la taille du contrôle, la mémoire d'un container…).
export type Effects = { restart: string[]; install: boolean; full: boolean };

export function effectsOf(before: Shape, after: Shape): Effects {
  const none: Effects = { restart: [], install: false, full: false };
  if (JSON.stringify(before) === JSON.stringify(after)) return none;
  const b = before.executors;
  const a = after.executors;
  const vms = b.kind === "vm" && a.kind === "vm";
  const strip = (s: Shape) => JSON.stringify({ ...s, executors: { ...s.executors, memory: 0, cpu: 0, disk: 0, packages: 0 } });
  // Le genre qui change n'est pas une affaire de converge : le guide le dit lui-même.
  if (b.kind !== a.kind) return none;
  if (!vms || strip(before) !== strip(after)) return { ...none, full: true };
  const restart = [
    ...(b.memory !== a.memory ? ["memory"] : []),
    ...((b.cpu ?? null) !== (a.cpu ?? null) ? ["CPUs"] : []),
    ...((b.disk ?? null) !== (a.disk ?? null) ? ["disk"] : []),
  ];
  return { restart, install: JSON.stringify(b.packages ?? []) !== JSON.stringify(a.packages ?? []), full: false };
}

export const hasEffects = (e: Effects) => e.full || e.install || e.restart.length > 0;

type Row = { name: string; kind?: string; present?: boolean; vm?: boolean; mission?: { subtask?: unknown } | null };

// Les exécuteurs et ce qu'ils tiennent, lus de `forge team status --json --quick` ; null quand l'hôte ne le dit pas.
async function executorRows(ctx: Context, host: LaptopHost): Promise<Row[] | null> {
  try {
    const r = answered(host, await remoteExec(ctx, host, STATUS));
    if (r.code !== 0) return null;
    const v: unknown = JSON.parse(r.stdout);
    const rows = Array.isArray(v) ? v : (v as { members?: unknown }).members;
    return Array.isArray(rows) ? (rows as Row[]).filter((m) => m.kind === "executor" && m.present === true) : null;
  } catch (e) {
    if (e instanceof ForgeError) return null;
    if (e instanceof SyntaxError) return null;
    throw e;
  }
}

// Avant l'écriture : ce que le changement fera, par exécuteur touché, et lesquels tiennent une mission.
export async function say(ctx: Context, host: LaptopHost, e: Effects): Promise<void> {
  if (e.full) {
    ctx.out("Applying it is forge team up, which converges the whole team: it creates the executors that are missing, " +
      "updates each container's files and settings, and restarts a free VM whose settings changed. A VM that holds a mission is not " +
      "restarted or installed into: it is marked, and the host does it once the mission is released.");
    return;
  }
  const does = [
    ...(e.install ? ["installs the apt packages"] : []),
    ...(e.restart.length > 0 ? [`restarts the VM (${e.restart.join(", ")})`] : []),
  ];
  if (does.length === 0) return;
  const rows = (await executorRows(ctx, host))?.filter((m) => m.vm === true);
  if (rows === null || rows === undefined) {
    ctx.err(`forge could not read which executors of ${host.name} hold a mission: a VM that does is never restarted or installed into, it waits for its mission to end.`);
    ctx.out(`This change ${does.join(" and ")} in the VMs.`);
    return;
  }
  if (rows.length === 0) { ctx.out("No VM executor exists yet: nothing runs this change; forge team up creates them."); return; }
  ctx.out(`This change ${does.join(" and ")}, for each VM executor:`);
  for (const m of rows) {
    const held = m.mission === null || m.mission === undefined ? null : typeof m.mission.subtask === "string" ? printable(m.mission.subtask) : "a mission";
    ctx.out(held === null
      ? `  ${printable(m.name)}: free, done now`
      : `  ${printable(m.name)}: holds ${held}; marked, not touched: the host does it once it is free, and it takes no new mission until then`);
  }
}

// Après l'écriture : appliquer tout de suite, seulement ce que le changement demande. Rend faux quand l'humain
// répond non (ou que l'application échoue), pour que le guide le dise.
export async function applyNow(ctx: Context, host: LaptopHost, e: Effects, ask: (q: string) => Promise<boolean>): Promise<boolean> {
  if (e.full) return false;
  if (!(await ask(`Apply it now on ${host.name}?`))) return false;
  const words = [...(e.install ? ["install"] : []), ...(e.restart.length > 0 ? ["restart"] : [])];
  const code = await remoteAttach(ctx, host, ["forge-host", "team", "apply", ...words]);
  if (code !== 0) {
    ctx.err(`${host.name}: forge team apply ${words.join(" ")} failed (exit code ${code}); the project is written, and forge team up --host ${host.name} converges it.`);
    return false;
  }
  return true;
}

// À la fin du guide, ce que `tout converger` demande : la proposition de le lancer maintenant.
export async function upNow(ctx: Context, host: LaptopHost, ask: (q: string) => Promise<boolean>): Promise<void> {
  if (await ask(`Run forge team up on ${host.name} now?`)) {
    const code = await up(ctx, host);
    if (code !== 0) ctx.err(`forge team up --host ${printableText(host.name)} stopped with exit code ${code}.`);
  } else {
    ctx.out(`Not applied yet: forge team up --host ${host.name} does it, when you want.`);
  }
}
