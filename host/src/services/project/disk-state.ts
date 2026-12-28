// Le disque et les inodes d'un exécuteur (T-77) : à 90 % ou plus, un problème de
// l'état de l'équipe, avec le chiffre, avant que tout se bloque (le 18 décembre
// 2026, un /tmp à 100 % des inodes arrêtait un exécuteur sans rien dire).
import type { Context } from "../../../../shared/src/system/context.ts";
import { loadConfig, type ForgeConfig } from "../config/config.ts";
import { configPath } from "../config/paths.ts";
import { instanceCall, listInstances, type Instance } from "../incus/incus.ts";
import { projectMembers } from "./project.ts";

export const DISK_FULL_PERCENT = 90;
const DF_MS = 8_000;

// `df -P` et `df -Pi` sur /tmp et / : la colonne « Use% » de chaque ligne.
export function usedPercents(df: string): number[] {
  const out: number[] = [];
  for (const line of df.split("\n").slice(1)) {
    const m = /\s(\d{1,3})%\s+\S+\s*$/.exec(line);
    if (m) out.push(Number(m[1]));
  }
  return out;
}

export async function diskProblems(ctx: Context, cfg: ForgeConfig, instances?: Instance[]): Promise<string[]> {
  if (cfg.project === null) return [];
  const running = new Set((instances ?? await listInstances(ctx)).filter((i) => i.status === "Running").map((i) => i.name));
  // Tous les `df` partent ensemble (un par exécuteur en marche et par option) ; les lignes se rendent dans l'ordre d'avant :
  // par exécuteur, le disque puis les inodes. Chacun garde son délai : un `df` muet n'en retient aucun autre.
  const reads = projectMembers(cfg.project).filter((m) => m.kind === "executor" && running.has(m.name)).flatMap((m) =>
    ([["disk", "-P"], ["inodes", "-Pi"]] as const).map(async ([what, flag]) => {
      // Une lecture muette n'est pas un problème de disque.
      const r = await instanceCall(ctx, m.name, ["exec", m.name, "--", "df", flag, "/", "/tmp"], { timeoutMs: DF_MS }).catch(() => null);
      if (r === null || r.code !== 0 || r.timedOut) return null;
      const worst = Math.max(0, ...usedPercents(r.stdout));
      return worst >= DISK_FULL_PERCENT
        ? `${m.name}'s ${what} is ${worst}% full (the alarm is at ${DISK_FULL_PERCENT}%): its missions and tests fail once it is full; free space or inodes (forge removes each mission's temp folder itself)`
        : null;
    }));
  return (await Promise.all(reads)).filter((l) => l !== null);
}

// Pour ce qui n'a pas la config en main ; une config illisible n'est pas un problème de disque.
export async function currentDiskProblems(ctx: Context, instances?: Instance[]): Promise<string[]> {
  let cfg: ForgeConfig;
  try { cfg = loadConfig(configPath()); } catch { return []; }
  return diskProblems(ctx, cfg, instances);
}

// Les lignes de disque gardées pour `tickets.list` (T-208.1) : DISK_STATE_TTL_MS, dans la mémoire du processus, par contexte
// (une session commune en a un ; une lecture hors session est un processus neuf et recalcule). Seules les lignes rendues se gardent,
// jamais le texte de `df`. Aucun geste ne l'invalide (ils tournent dans un autre processus) : le délai est la garantie. Cela ne
// décide d'aucun geste : seule la lecture de la liste le lit.
export const DISK_STATE_TTL_MS = 5_000;
const kept = new WeakMap<Context, { at: number; lines: string[] }>();

export async function keptDiskProblems(ctx: Context, instances?: Instance[], now: Date = new Date()): Promise<string[]> {
  const hit = kept.get(ctx);
  if (hit !== undefined && now.getTime() - hit.at < DISK_STATE_TTL_MS && now.getTime() >= hit.at) return hit.lines;
  const lines = await currentDiskProblems(ctx, instances);
  kept.set(ctx, { at: now.getTime(), lines });
  return lines;
}
