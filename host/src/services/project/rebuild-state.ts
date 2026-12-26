// La reconstruction d'un exécuteur (T-184) : où l'hôte garde « retiré, pas encore recréé » et l'étape en cours.
//
// Le seul état que les processus de l'hôte partagent est l'instance, et elle n'existe plus entre le retrait et la recréation : un fichier
// par exécuteur, dans un dossier de l'hôte (executorRebuildDir, 0700), l'écrit au retrait, l'avance à chaque étape de la création
// (`provisionExecutor`) et le retire quand la préparation finit (ou échoue : sa marque dit alors pourquoi). Ce n'est qu'un témoin : il ne
// décide d'aucune destruction ni d'aucune attribution par lui seul.
//
// Un fichier resté (l'hôte a redémarré en pleine reconstruction) ne ment pas : il se lit « en reconstruction » tant que l'instance est
// absente ou à moitié créée (la convergence ou le minuteur la reprend), et il est ignoré, puis retiré, dès que l'instance est entière et
// sans marque de création. Rien ici ne lit ni n'écrit dans /workspace.
import { chmodSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRebuildStep, REBUILD_STEPS, type RebuildStep } from "../../../../shared/src/container-api/rebuild.ts";
import { executorRebuildDir } from "../config/paths.ts";
import { PROVISIONING_KEY } from "../incus/containers.ts";
import type { Instance } from "../incus/incus.ts";

export type Rebuild = { step: RebuildStep; since: string };

const EXECUTOR = /^agent-executor-[1-9][0-9]*$/;
const fileOf = (name: string): string | null => (EXECUTOR.test(name) ? join(executorRebuildDir(), `${name}.json`) : null);

export function readRebuild(name: string): Rebuild | null {
  const file = fileOf(name);
  if (file === null) return null;
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st === undefined || !st.isFile()) return null;
  try {
    const v = JSON.parse(readFileSync(file, "utf8").slice(0, 1024)) as Record<string, unknown>;
    if (typeof v.since !== "string" || Number.isNaN(Date.parse(v.since)) || !isRebuildStep(v.step)) return null;
    return { step: v.step, since: v.since };
  } catch {
    return null;
  }
}

// Une étape de plus ; le début se garde tant que les étapes avancent (un fichier d'une reconstruction d'avant, resté plus loin, repart de `now`).
export function setRebuildStep(name: string, step: RebuildStep, now: Date = new Date()): void {
  const file = fileOf(name);
  if (file === null) return;
  const before = readRebuild(name);
  const since = before !== null && REBUILD_STEPS.indexOf(before.step) <= REBUILD_STEPS.indexOf(step) ? before.since : now.toISOString();
  // Un témoin pour l'état de l'équipe : qu'il ne s'écrive pas (disque plein) n'arrête jamais une création ni n'interrompt un retrait déjà fait.
  try {
    mkdirSync(executorRebuildDir(), { recursive: true, mode: 0o700 });
    chmodSync(executorRebuildDir(), 0o700);
    writeFileSync(file, JSON.stringify({ step, since } satisfies Rebuild), { mode: 0o600 });
  } catch {
    // L'instance dit encore sa création par sa clé ; seul le « retiré, pas encore recréé » se tait.
  }
}

export function endRebuild(name: string): void {
  const file = fileOf(name);
  if (file === null) return;
  try {
    rmSync(file, { force: true });
  } catch {
    // Un fichier qui ne part pas se lit périmé (l'instance entière l'emporte) et repart à la lecture suivante.
  }
}

// L'exécuteur est-il en reconstruction, d'après l'instance (`undefined` : absente) et le fichier ? Une instance qui porte la clé de création
// est « en reconstruction » même sans fichier (créée par un converge de l'humain) ; sans étape connue, elle se lit `created`.
export function rebuildOf(name: string, inst: Instance | undefined): Rebuild | null {
  const file = readRebuild(name);
  const creating = inst?.config[PROVISIONING_KEY] !== undefined;
  if (inst === undefined || creating) return file ?? (creating ? { step: "created", since: "" } : null);
  // Entière et sans marque de création : le fichier est d'avant (un hôte redémarré à la fin) ; il se retire.
  if (file !== null) endRebuild(name);
  return null;
}

// Ce que l'état de l'équipe dit d'un exécuteur (T-184) : en reconstruction (`rebuilding`), ou marqué à refaire et libre (`queued`) : la file n'en refait
// qu'un à la fois, il attend son tour derrière celui qui se refait (`behind`), ou son tour est venu (`behind` null). Jamais « libre ». `free` : sans
// mission, sans CI ni pause (ce que holdsWork lit) ; un marqué qui tient du travail reste à refaire, dit par sa marque de préparation seulement.
// `others` : les autres exécuteurs du projet, avec leur instance (undefined : absente).
export type RebuildView =
  | { state: "rebuilding"; step: RebuildStep | null; since: string | null }
  | { state: "queued"; behind: string | null; since: string | null };

export function rebuildView(
  name: string, inst: Instance | undefined, free: boolean, markedRedoAt: string | null, others: { name: string; inst: Instance | undefined }[],
): RebuildView | null {
  const own = rebuildOf(name, inst);
  if (own !== null) return { state: "rebuilding", step: own.step, since: own.since === "" ? null : own.since };
  if (markedRedoAt === null || !free) return null;
  const ahead = others.filter((o) => o.name !== name && rebuildOf(o.name, o.inst) !== null).map((o) => o.name).sort()[0] ?? null;
  return { state: "queued", behind: ahead, since: markedRedoAt === "" ? null : markedRedoAt };
}
