// L'aperçu qui tourne sur l'hôte (spec 2026-12-14-host-preview-design.md, §5) : le processus de
// forge-host team preview run et les ports de la liste qu'il relaie. Écrit par le run, retiré à sa fin ;
// lu par forge-host team preview pipe, qui ne relaie qu'un port de l'aperçu qui tourne maintenant. Le verrou
// tient un seul run à la fois ; l'activité, la dernière fois qu'une connexion relayée a vécu.
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { bootId, startTicks } from "../../container-api/mission-lock.ts";
import { previewActivityPath, previewLockPath, previewStatePath } from "../config/paths.ts";

// `identity` : le démarrage de l'hôte et celui du processus (`<boot_id> <starttime>`, comme le verrou de mission) : un pid
// réutilisé après un redémarrage a une autre identité, il n'est pas l'aperçu. Absente : une marque d'avant, jugée par le pid seul.
export type PreviewState = { pid: number; ports: number[]; identity?: string };

/** `<boot_id> <starttime>` du processus ; null quand /proc ne le dit pas (hors Linux, processus parti). */
export function processIdentity(pid: number, proc = process.platform === "linux" ? "/proc" : ""): string | null {
  if (proc === "") return null;
  try { return `${bootId(proc)} ${startTicks(proc, pid)}`; } catch { return null; }
}

// Le pid vit, et son identité est celle qu'on a notée. Une identité qu'on ne peut pas relire ne prouve pas un pid changé.
function sameProcess(pid: number, noted: string | undefined, alive: (pid: number) => boolean, identityOf: (pid: number) => string | null): boolean {
  if (!alive(pid)) return false;
  if (noted === undefined) return true;
  const now = identityOf(pid);
  return now === null || now === noted;
}

export function writePreviewState(state: PreviewState, path = previewStatePath()): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.new-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

/** The state of the preview that runs now; null when none does (no file, an unreadable one, or its process gone). */
export function readPreviewState(path = previewStatePath(), alive: (pid: number) => boolean = processAlive, identityOf: (pid: number) => string | null = processIdentity): PreviewState | null {
  let v: unknown;
  try { v = JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
  const s = v as Partial<PreviewState>;
  if (!Number.isInteger(s.pid) || s.pid! <= 1 || !Array.isArray(s.ports) || !s.ports.every((p) => Number.isInteger(p))) return null;
  const identity = typeof s.identity === "string" ? s.identity : undefined;
  return sameProcess(s.pid!, identity, alive, identityOf) ? { pid: s.pid!, ports: s.ports, ...(identity === undefined ? {} : { identity }) } : null;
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

// Le verrou : `<pid>` ou `<pid> <boot_id> <starttime>`, avec ` stopping` quand le run qui le tient s'arrête
// (sa fin de terminal : il arrête son container et reprend ce qu'il a mis en pause avant de rendre le verrou).
const LOCK = /^([1-9]\d*)(?: ([0-9a-f-]{36}) (\d+))?( stopping)?$/;
function readLock(path: string): { pid: number; identity: string | undefined; stopping: boolean } | null {
  try {
    const m = LOCK.exec(readFileSync(path, "utf8").trim());
    return m === null ? null : { pid: Number(m[1]), identity: m[2] === undefined ? undefined : `${m[2]} ${m[3]}`, stopping: m[4] !== undefined };
  } catch { return null; }
}

// Le refus d'un second run, tant que le holder vit et ne s'arrête pas.
const refusal = (pid: number) => new ForgeError(`a preview already runs on this host (forge-host pid ${pid}): stop it first (Ctrl-C in its terminal). Nothing started.`);

/**
 * The lock of the run: created only if absent (O_EXCL), holding its pid and its identity. Another run alive refuses
 * this one; the lock of a run that is gone (or whose pid another process now holds) is taken over. A holder marked
 * `stopping` is waited for, up to `wait.ms`: its preview is ending (its terminal closed), and the next run takes the
 * lock as soon as it is released instead of refusing over a preview that is already on its way out.
 */
export async function takePreviewLock(pid = process.pid, path = previewLockPath(), alive: (pid: number) => boolean = processAlive, identityOf: (pid: number) => string | null = processIdentity, wait = { ms: 60_000, pollMs: 250 }): Promise<void> {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const identity = identityOf(pid);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      try { writeSync(fd, `${pid}${identity === null ? "" : ` ${identity}`}\n`); } finally { closeSync(fd); }
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const holder = readLock(path);
    if (holder !== null && holder.pid > 1 && holder.pid !== pid && sameProcess(holder.pid, holder.identity, alive, identityOf)) {
      if (!holder.stopping) throw refusal(holder.pid);
      if (!(await lockReleased(path, holder, wait, alive, identityOf))) throw refusal(holder.pid);
    }
    rmSync(path, { force: true });
  }
  throw new ForgeError("the preview's lock could not be taken: nothing started");
}

// Le verrou rendu par un run qui s'arrête : le fichier parti, un autre holder, ou son processus mort. Borné par wait.ms.
async function lockReleased(path: string, holder: { pid: number; identity: string | undefined }, wait: { ms: number; pollMs: number }, alive: (pid: number) => boolean, identityOf: (pid: number) => string | null): Promise<boolean> {
  const until = Date.now() + wait.ms;
  for (;;) {
    const now = readLock(path);
    if (now === null || now.pid !== holder.pid || !sameProcess(now.pid, now.identity, alive, identityOf)) return true;
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, wait.pollMs));
  }
}

/** Marks this run's lock `stopping`: the next run will wait for it instead of refusing. Best effort, atomically. */
export function markPreviewLockStopping(pid = process.pid, path = previewLockPath()): void {
  try {
    const holder = readLock(path);
    if (holder === null || holder.pid !== pid || holder.stopping) return;
    const tmp = `${path}.new-${process.pid}`;
    writeFileSync(tmp, `${pid}${holder.identity === undefined ? "" : ` ${holder.identity}`} stopping\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } catch { /* au mieux : le prochain run refusra */ }
}

/** The pid and identity of the preview run that holds the lock and is alive; null when none does. */
export function previewLockHolder(path = previewLockPath(), alive: (pid: number) => boolean = processAlive, identityOf: (pid: number) => string | null = processIdentity): { pid: number; identity: string | undefined } | null {
  const holder = readLock(path);
  return holder !== null && holder.pid > 1 && sameProcess(holder.pid, holder.identity, alive, identityOf) ? { pid: holder.pid, identity: holder.identity } : null;
}

// Retiré seulement s'il est encore à ce processus.
export function releasePreviewLock(pid = process.pid, path = previewLockPath()): void {
  try {
    if (readLock(path)?.pid !== pid) return;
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
