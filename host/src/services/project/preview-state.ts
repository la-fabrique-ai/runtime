// L'aperçu qui tourne sur l'hôte (spec 2026-12-14-host-preview-design.md, §5) : le processus de
// forge-host team preview run et les ports de la liste qu'il relaie. Écrit par le run, retiré à sa fin ;
// lu par forge-host team preview pipe, qui ne relaie qu'un port de l'aperçu qui tourne maintenant. Le verrou
// tient un seul run à la fois ; l'activité, la dernière fois qu'une connexion relayée a vécu.
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { previewActivityPath, previewLockPath, previewStatePath } from "../config/paths.ts";

export type PreviewState = { pid: number; ports: number[] };

export function writePreviewState(state: PreviewState, path = previewStatePath()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.new-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

/** The state of the preview that runs now; null when none does (no file, an unreadable one, or its process gone). */
export function readPreviewState(path = previewStatePath(), alive: (pid: number) => boolean = processAlive): PreviewState | null {
  let v: unknown;
  try { v = JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
  const s = v as Partial<PreviewState>;
  if (!Number.isInteger(s.pid) || s.pid! <= 1 || !Array.isArray(s.ports) || !s.ports.every((p) => Number.isInteger(p))) return null;
  return alive(s.pid!) ? { pid: s.pid!, ports: s.ports } : null;
}

// Retiré seulement s'il désigne encore ce processus : un run suivant a pu écrire le sien.
export function clearPreviewState(pid: number, path = previewStatePath()): void {
  try {
    if ((JSON.parse(readFileSync(path, "utf8")) as PreviewState).pid !== pid) return;
  } catch { /* none */ }
  rmSync(path, { force: true });
}

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/**
 * The lock of the run: created only if absent (O_EXCL), holding its pid. Another run alive refuses this one; the
 * lock of a run that is gone is taken over.
 */
export function takePreviewLock(pid = process.pid, path = previewLockPath(), alive: (pid: number) => boolean = processAlive): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      try { writeSync(fd, `${pid}\n`); } finally { closeSync(fd); }
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    let holder = NaN;
    try { holder = Number(readFileSync(path, "utf8").trim()); } catch { /* retiré entre-temps */ }
    if (Number.isInteger(holder) && holder > 1 && holder !== pid && alive(holder)) {
      throw new ForgeError(`a preview already runs on this host (forge-host pid ${holder}): stop it first (Ctrl-C in its terminal). Nothing started.`);
    }
    rmSync(path, { force: true });
  }
  throw new ForgeError("the preview's lock could not be taken: nothing started");
}

/** The pid of the preview run that holds the lock and is alive; null when none does (no lock, or its run is gone). */
export function previewLockHolder(path = previewLockPath(), alive: (pid: number) => boolean = processAlive): number | null {
  let holder = NaN;
  try { holder = Number(readFileSync(path, "utf8").trim()); } catch { return null; }
  return Number.isInteger(holder) && holder > 1 && alive(holder) ? holder : null;
}

// Retiré seulement s'il est encore à ce processus.
export function releasePreviewLock(pid = process.pid, path = previewLockPath()): void {
  try {
    if (Number(readFileSync(path, "utf8").trim()) !== pid) return;
  } catch { return; }
  rmSync(path, { force: true });
}

/** A connection relayed now: the activity's date moves to now (the file is created if absent). */
export function touchPreviewActivity(path = previewActivityPath()): void {
  try {
    const now = new Date();
    try { utimesSync(path, now, now); } catch { mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); writeFileSync(path, "", { mode: 0o600 }); }
  } catch { /* au pire, l'aperçu s'arrête plus tôt */ }
}

/** When a relayed connection last lived, in ms since the epoch; 0 when never. */
export function previewActivity(path = previewActivityPath()): number {
  try { return statSync(path).mtimeMs; } catch { return 0; }
}
