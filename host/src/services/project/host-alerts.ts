// Le résultat gardé de la surveillance de l'hôte (T-224) : les lignes d'alerte déjà rendues et l'instant du calcul, rien d'autre,
// dans le dossier de données de l'API (lisible du seul utilisateur forge). Le service `forge api serve` l'écrit (container-api/host-watch.ts) ;
// une lecture le relit ici. Un fichier absent, illisible, mal formé, d'une version inconnue ou trop vieux se lit « non lu » : jamais
// une liste vide, qui dirait « aucun problème ». Le texte du fichier n'est jamais exécuté : il est analysé comme du JSON, et seules des
// chaînes en sortent.
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { apiDataDir } from "../config/paths.ts";

export const HOST_ALERTS_VERSION = 1;
// Un résultat de plus de trois calculs manqués (60 s chacun) est trop vieux.
export const HOST_ALERTS_STALE_MS = 3 * 60_000;

export const hostAlertsPath = (): string => join(apiDataDir(), "host-alerts.json");

export type HostAlertsReading =
  | { read: true; lines: string[]; computedAt: string; ageMs: number }
  | { read: false; reason: "missing" | "unreadable" | "unknown-version" | "stale"; ageMs: number | null };

// Écrit d'un coup : fichier temporaire en 0600 dans un dossier 0700, puis renommage.
export function writeHostAlerts(lines: string[], computedAt: Date, path = hostAlertsPath()): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const tmp = join(dir, `.host-alerts-${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify({ version: HOST_ALERTS_VERSION, computedAt: computedAt.toISOString(), lines })}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function readHostAlerts(now: Date = new Date(), path = hostAlertsPath()): HostAlertsReading {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    return { read: false, reason: (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable", ageMs: null };
  }
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { read: false, reason: "unreadable", ageMs: null }; }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { read: false, reason: "unreadable", ageMs: null };
  const { version, computedAt, lines } = data as Record<string, unknown>;
  if (version !== HOST_ALERTS_VERSION) return { read: false, reason: "unknown-version", ageMs: null };
  const at = typeof computedAt === "string" ? Date.parse(computedAt) : NaN;
  if (Number.isNaN(at) || !Array.isArray(lines) || !lines.every((l) => typeof l === "string")) return { read: false, reason: "unreadable", ageMs: null };
  const ageMs = now.getTime() - at;
  // Une horloge qui recule (un instant à venir) n'est pas un résultat frais : il se lit comme trop vieux.
  if (ageMs < 0 || ageMs > HOST_ALERTS_STALE_MS) return { read: false, reason: "stale", ageMs: Math.max(0, ageMs) };
  return { read: true, lines: lines as string[], computedAt: new Date(at).toISOString(), ageMs };
}
