// Ce que l'hôte garde autour du départ du Pilote sur une session neuve (T-31) : les lignes que forge veut
// lui taper pendant le départ, et le dernier instant où il en a tapé une. Seul le code décide ; rien ici
// ne parle au Pilote. Les fichiers sont dans le dossier de données de l'API, à côté du marqueur des consignes.
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { apiDataDir } from "../config/paths.ts";

const file = (name: string): string => join(apiDataDir(), name);
const RESTARTING = "pilot-restarting";
const PENDING = "pilot-pending-notices";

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
export function hasQueued(): boolean {
  try {
    return readFileSync(file(PENDING), "utf8").length > 0;
  } catch {
    return false;
  }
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

// Depuis quand la session du Pilote est au repos (`rest`) ou bloquée ou illisible (`stuck`) SANS INTERRUPTION (T-161.2) : lu
// de l'état de la session seul (jamais de ce que dit le Pilote), tenu ici (un fichier, il survit à un redémarrage de
// l'orchestrateur comme de l'hôte). Chaque regard (la demande de ligne de l'orchestrateur, à chaque tour tant que des tickets
// attendent) le prolonge ; un autre état, ou un trou entre deux regards plus long que WATCH_GAP_MS (la file était vide : rien ne
// prouve la continuité), le fait repartir de zéro.
const WATCH = "pilot-session-watch";
export const WATCH_GAP_MS = 5 * 60_000;
export type WatchKind = "rest" | "stuck";
type Watch = { kind: WatchKind; since: number; seen: number };
function readWatch(): Watch | null {
  try {
    const w = JSON.parse(readFileSync(file(WATCH), "utf8")) as Partial<Watch>;
    if ((w.kind === "rest" || w.kind === "stuck") && Number.isFinite(w.since) && Number.isFinite(w.seen)) return w as Watch;
  } catch { /* absent ou illisible : rien de continu */ }
  return null;
}
// Un regard : rend la durée continue de l'état vu (0 au premier regard), ou null quand il n'y en a pas (`kind` null).
export function watchSession(kind: WatchKind | null, now: number): number | null {
  const w = readWatch();
  if (kind === null) {
    if (w !== null) rmSync(file(WATCH), { force: true });
    return null;
  }
  const next: Watch = w !== null && w.kind === kind && now >= w.seen && now - w.seen <= WATCH_GAP_MS ? { ...w, seen: now } : { kind, since: now, seen: now };
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(WATCH), JSON.stringify(next));
  return now - next.since;
}
// Le délai d'une session bloquée ou illisible repart de zéro (la tête de la file vient de passer « à vous »).
export function restartStuckWatch(now: number): void {
  const w = readWatch();
  if (w !== null && w.kind === "stuck") writeFileSync(file(WATCH), JSON.stringify({ kind: "stuck", since: now, seen: now }));
}
