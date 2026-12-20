// Le disque et les inodes d'un exécuteur (T-77) : à 90 % ou plus, un problème de
// l'état de l'équipe, avec le chiffre, avant que tout se bloque (le 18 décembre
// 2026, un /tmp à 100 % des inodes arrêtait un exécuteur sans rien dire).
import type { Context } from "../../../../shared/src/system/context.ts";
import { loadConfig, type ForgeConfig } from "../config/config.ts";
import { configPath } from "../config/paths.ts";
import { instanceCall, listInstances } from "../incus/incus.ts";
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

export async function diskProblems(ctx: Context, cfg: ForgeConfig): Promise<string[]> {
  if (cfg.project === null) return [];
  const running = new Set((await listInstances(ctx)).filter((i) => i.status === "Running").map((i) => i.name));
  const problems: string[] = [];
  for (const m of projectMembers(cfg.project)) {
    if (m.kind !== "executor" || !running.has(m.name)) continue;
    for (const [what, flag] of [["disk", "-P"], ["inodes", "-Pi"]] as const) {
      // Une lecture muette n'est pas un problème de disque.
      const r = await instanceCall(ctx, m.name, ["exec", m.name, "--", "df", flag, "/", "/tmp"], { timeoutMs: DF_MS }).catch(() => null);
      if (r === null || r.code !== 0 || r.timedOut) continue;
      const worst = Math.max(0, ...usedPercents(r.stdout));
      if (worst >= DISK_FULL_PERCENT) {
        problems.push(`${m.name}'s ${what} is ${worst}% full (the alarm is at ${DISK_FULL_PERCENT}%): its missions and tests fail once it is full; free space or inodes (forge removes each mission's temp folder itself)`);
      }
    }
  }
  return problems;
}

// Pour ce qui n'a pas la config en main ; une config illisible n'est pas un problème de disque.
export async function currentDiskProblems(ctx: Context): Promise<string[]> {
  let cfg: ForgeConfig;
  try { cfg = loadConfig(configPath()); } catch { return []; }
  return diskProblems(ctx, cfg);
}
