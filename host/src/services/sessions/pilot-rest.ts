// La reprise du Pilote « au repos » (T-31) : ce que l'hôte lit pour décider qu'il repart sur une
// session neuve, sans se fier à ce que le Pilote affirme. Seul le code décide ; rien ici ne parle au
// Pilote. Les fichiers sont dans le dossier de données de l'API, à côté du marqueur des consignes.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { apiDataDir } from "../config/paths.ts";
import type { SessionState } from "../../../../shared/src/workstation-api/pilot-conversation.ts";

// Pourquoi il doit repartir : ses consignes ont changé (toute cause), ou sa session a trop grossi.
export type RestReason = "instructions" | "size";

// La taille d'un contexte ne se lit pas de la même façon pour claude, codex et opencode : la mesure
// que le code lit pour tous est l'âge du terminal (`created_ms` de hc). Forge ne lance jamais `/compact`.
export const PILOT_MAX_AGE_MS = 3 * 24 * 3600_000;
// Au repos depuis assez longtemps : l'état `idle` d'hc vient du programme (ses hooks), pas du Pilote,
// mais un brouillon de l'humain ou une pause entre deux tours ne doit pas suffire.
export const PILOT_QUIET_MS = 10 * 60_000;

const file = (name: string): string => join(apiDataDir(), name);
const DUE = "pilot-restart-due";
const SINCE = "pilot-rest-since";
const RESTARTING = "pilot-restarting";
const PENDING = "pilot-pending-notices";

export type RestInput = {
  stale: boolean; ageMs: number | undefined; state: SessionState; restedForMs: number; busy: boolean; maxAgeMs?: number;
};
// `due` : la raison de repartir, ou null. `go` : repartir maintenant, parce que le Pilote est au repos.
export function restDecision(i: RestInput): { due: RestReason | null; go: boolean } {
  const due: RestReason | null = i.stale ? "instructions" : i.ageMs !== undefined && i.ageMs > (i.maxAgeMs ?? PILOT_MAX_AGE_MS) ? "size" : null;
  const resting = i.state === "idle" || i.state === "done";
  return { due, go: due !== null && resting && !i.busy && i.restedForMs >= PILOT_QUIET_MS };
}

// Depuis quand le Pilote est vu au repos (premier regard), ou 0 s'il ne l'est pas.
export function restedFor(resting: boolean, now: number): number {
  if (!resting) {
    rmSync(file(SINCE), { force: true });
    return 0;
  }
  let since = Number(existsSync(file(SINCE)) ? readFileSync(file(SINCE), "utf8") : NaN);
  if (!Number.isFinite(since) || since > now) {
    since = now;
    mkdirSync(apiDataDir(), { recursive: true });
    writeFileSync(file(SINCE), String(now));
  }
  return now - since;
}

// Ce que `forge team status` lit tant que la reprise attend.
export function pendingRestart(): RestReason | null {
  try {
    const r = readFileSync(file(DUE), "utf8");
    return r === "instructions" || r === "size" ? r : null;
  } catch {
    return null;
  }
}
export function setPendingRestart(reason: RestReason | null): void {
  if (reason === null) {
    rmSync(file(DUE), { force: true });
    return;
  }
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(DUE), reason);
}
export function clearRestState(): void {
  for (const n of [DUE, SINCE]) rmSync(file(n), { force: true });
}

// Pendant le départ, une ligne que forge veut taper au Pilote est gardée ici, puis tapée une fois
// par la session neuve : ni perdue, ni doublée.
// Un marqueur laissé par un hôte tombé en plein départ ne retient rien au-delà de RESTART_MAX_MS.
const RESTART_MAX_MS = 5 * 60_000;
export function restarting(now: number = Date.now()): boolean {
  try {
    const at = Number(readFileSync(file(RESTARTING), "utf8"));
    return Number.isFinite(at) && now - at < RESTART_MAX_MS;
  } catch {
    return false;
  }
}
export function setRestarting(on: boolean): void {
  if (!on) {
    rmSync(file(RESTARTING), { force: true });
    return;
  }
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(RESTARTING), String(Date.now()));
}
export function queueNotice(line: string): void {
  mkdirSync(apiDataDir(), { recursive: true });
  appendFileSync(file(PENDING), JSON.stringify(line) + "\n");
}
// Rend les lignes gardées et vide le fichier : ce qui n'est pas tapé se remet par `queueNotice`.
export function takeQueued(): string[] {
  // Renommé d'abord : une ligne gardée pendant la lecture va dans un fichier neuf, jamais perdue.
  const taken = file(PENDING) + ".taking";
  let text: string;
  try {
    renameSync(file(PENDING), taken);
    text = readFileSync(taken, "utf8");
  } catch { return []; }
  rmSync(taken, { force: true });
  const lines: string[] = [];
  for (const l of text.split("\n")) {
    if (l === "") continue;
    try {
      const v: unknown = JSON.parse(l);
      if (typeof v === "string") lines.push(v);
    } catch { /* ligne illisible : ignorée */ }
  }
  return lines;
}
export const hasQueued = (): boolean => existsSync(file(PENDING));

// Le dernier instant où forge a tapé une ligne au Pilote : l'état `idle` d'hc se met à jour par les
// hooks de l'outil, un instant après la ligne ; un départ trop proche d'une ligne n'a pas lieu.
const TOLD = "pilot-last-told";
export const TELL_SETTLE_MS = 60_000;
export function noteTold(now: number = Date.now()): void {
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(TOLD), String(now));
}
export function toldRecently(now: number): boolean {
  try {
    const at = Number(readFileSync(file(TOLD), "utf8"));
    return Number.isFinite(at) && now - at < TELL_SETTLE_MS;
  } catch {
    return false;
  }
}
