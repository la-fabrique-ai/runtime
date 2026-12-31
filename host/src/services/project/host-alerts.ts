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
  | { read: false; reason: "missing" | "unreadable" | "unknown-version"; ageMs: null }
  // Trop vieux : les dernières lignes gardées restent à côté de la ligne de non-lecture (on ne les efface pas parce qu'elles sont vieilles).
  | { read: false; reason: "stale"; ageMs: number; lines: string[]; computedAt: string };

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
  if (ageMs < 0 || ageMs > HOST_ALERTS_STALE_MS) return { read: false, reason: "stale", ageMs: Math.max(0, ageMs), lines: lines as string[], computedAt: new Date(at).toISOString() };
  return { read: true, lines: lines as string[], computedAt: new Date(at).toISOString(), ageMs };
}

// Les alertes de l'hôte que les lectures rendent (T-224.2) : le résultat gardé, jamais un calcul. Un résultat absent, illisible ou trop vieux
// ajoute une ligne de non-lecture, jamais une liste vide qui dirait « aucun problème » ; les dernières lignes gardées restent à côté.
const minutes = (ms: number): number => Math.floor(ms / 60_000);

export function hostAlertsNotRead(r: Extract<HostAlertsReading, { read: false }>): string {
  if (r.reason === "missing") return "host monitoring: not read yet (the host service has not kept a result); the host's alerts are unknown, not absent";
  if (r.reason === "stale") return `host monitoring: not read for ${minutes(r.ageMs)} minutes (is the host service running?); the alerts below are its last result`;
  return "host monitoring: its kept result is unreadable; the host's alerts are unknown, not absent";
}

export function hostAlertLines(now: Date = new Date(), path = hostAlertsPath()): { lines: string[]; ageMs: number | null } {
  const r = readHostAlerts(now, path);
  if (r.read) return { lines: r.lines, ageMs: r.ageMs };
  return { lines: [hostAlertsNotRead(r), ...(r.reason === "stale" ? r.lines : [])], ageMs: r.ageMs };
}

// Le champ `hostAlerts` de la lecture `status` (T-225.1) : les mêmes lignes que `hostAlertLines` (la ligne de non-lecture comprise, jamais une
// liste vide à sa place) et l'instant du calcul du résultat gardé, `null` quand il n'y en a pas de lisible.
export function hostAlertsField(now: Date = new Date(), path = hostAlertsPath()): { lines: string[]; computedAt: string | null } {
  const r = readHostAlerts(now, path);
  const computedAt = r.read || r.reason === "stale" ? r.computedAt : null;
  return { lines: hostAlertLines(now, path).lines, computedAt };
}
