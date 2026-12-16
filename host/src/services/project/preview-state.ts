// L'aperçu qui tourne sur l'hôte (spec 2026-12-14-host-preview-design.md, §5) : le processus de
// forge-host team preview run et les ports de la liste qu'il relaie. Écrit par le run, retiré à sa fin ;
// lu par forge-host team preview pipe, qui ne relaie qu'un port de l'aperçu qui tourne maintenant.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { previewStatePath } from "../config/paths.ts";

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
