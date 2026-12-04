// Le verrou des changements de mission, partagé entre processus : le service
// de l'API (assign, release, done de l'orchestrateur et des exécuteurs, déjà
// un à la fois dans sa file `exclusive()`) et `forge team assign|release`, la
// main de l'humain, qui tourne dans son propre processus. Sans lui, les deux
// verraient le même exécuteur libre avant que l'un ait écrit sa mission.
//
// Un dossier qui porte un fichier `owner`, « <pid> <jeton> », le jeton tiré au
// hasard pour chaque prise. Le dossier est préparé à côté, son `owner` écrit,
// puis renommé à sa place : le renommage est atomique, et il échoue tant
// qu'un verrou (un dossier non vide) est en place. Il n'existe donc aucun
// instant où le verrou est en place sans détenteur lisible.
//
// Sur Linux, identity-<jeton> identifie aussi le démarrage du noyau et celui
// du processus. Les versions antérieures reconnaissent toujours son owner.
// Un verrou dont le processus ne vit plus est abandonné. Un verrou sans `owner`
// lisible, lui, ne se reprend jamais : un verrou vivant arrive toujours en place
// avec son `owner`, et une lecture qui tombe pendant un échange de verrou ne doit
// pas faire prendre le nouveau, vivant, pour abandonné. Il compte comme tenu, et
// le refus, au bout de l'attente, nomme son chemin pour inspection.
// Une reprise garde le dossier abandonné dans <verrou>.dead-<jeton>/retired.
// Ce parent non vide interdit aussi à un ancien repreneur d’y renommer le
// verrou vivant. Le dossier archivé empêche une deuxième reprise du même jeton.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { ForgeError } from "../context.ts";
import { apiDataDir } from "../paths.ts";

export const LOCK_WAIT_MS = 150_000;
const STEP_MS = 200;

export const missionLockPath = (): string => join(apiDataDir(), "mission.lock");

export type LockOptions = {
  path?: string; busyError?: ForgeError; waitMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number;
  procRoot?: string;
  // Pour les tests seulement : appelé quand un détenteur abandonné vient d'être
  // lu, juste avant de réclamer sa reprise (deux appels qui voient le même), et
  // juste avant d'écrire `owner` dans le dossier préparé (une écriture qui échoue).
  beforeTakeover?: () => void | Promise<void>;
  beforeOwnerWrite?: (dir: string) => void;
};

function pidGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH";
  }
}

const OWNER = /^([1-9][0-9]*) ([0-9a-f-]{36})\n?$/;

const BOOT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function startTicks(proc: string, pid: number): string {
  const stat = readFileSync(join(proc, String(pid), "stat"), "utf8");
  // comm may itself contain spaces and closing parentheses. starttime is field 22.
  const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  if (!start || !/^\d+$/.test(start)) throw new Error(`unreadable start time for process ${pid}`);
  return start;
}

// Le détenteur du verrou en place : son jeton s'il est mort, `held` s'il vit,
// `unowned` si son `owner` est absent, illisible ou malformé (ou si le verrou
// vient de partir : la prochaine tentative de prise le dira).
function holder(path: string, proc: string | undefined, boot: string | undefined): { dead: string } | "held" | "unowned" {
  let content: string;
  try {
    content = readFileSync(join(path, "owner"), "utf8");
  } catch {
    return "unowned";
  }
  const m = OWNER.exec(content);
  if (!m) return "unowned";
  const pid = Number(m[1]);
  if (!Number.isSafeInteger(pid) || pid > 0x7fffffff) return "unowned";
  const dead = { dead: m[2] };
  if (pidGone(pid)) return dead;
  if (!proc) return "held";
  try {
    const identity = readFileSync(join(path, `identity-${m[2]}`), "utf8");
    const fields = /^(\S+) (\d+)\n$/.exec(identity);
    if (!fields || !BOOT_ID.test(fields[1])) return "unowned";
    if (fields[1] !== boot) return dead;
    // Access to another user's stat may be restricted. Only positive evidence
    // of a different owner permits takeover when the PID exists.
    try { return fields[2] === startTicks(proc, pid) ? "held" : dead; }
    catch { return "held"; }
  } catch (error) {
    // Older versions only published the PID and token.
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "held" : "unowned";
  }
}

// Publish a nonempty directory. Legacy claimants rename the lock onto this
// very path. Once it contains our guard, that rename fails atomically.
function guardRetirement(tomb: string, token: string): boolean {
  const marker = join(tomb, "claim");
  if (!existsSync(marker)) {
    const tmp = `${tomb}.new-${randomUUID()}`;
    mkdirSync(tmp, { mode: 0o700 });
    try {
      writeFileSync(join(tmp, "claim"), token, { mode: 0o600 });
      try { renameSync(tmp, tomb); }
      catch (error) {
        if (!renameCollision(error)) throw error;
      }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  try { return readFileSync(marker, "utf8") === token; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

function renameCollision(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOTEMPTY" || code === "EEXIST";
}

// Une tentative de prise : vrai si le verrou est à ce processus.
function tryAcquire(path: string, uuid: string, token: string, identity: string | undefined, opts: LockOptions): boolean {
  const tmp = `${path}.new-${randomUUID()}`;
  try {
    mkdirSync(tmp, { mode: 0o700 });
    opts.beforeOwnerWrite?.(tmp);
    writeFileSync(join(tmp, "owner"), token, { mode: 0o600 });
    if (identity) writeFileSync(join(tmp, `identity-${uuid}`), identity, { mode: 0o600 });
    // Un ancien dossier `mission.lock` vide est remplacé par le renommage même.
    renameSync(tmp, path);
    return true;
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOTEMPTY" || code === "EEXIST") return false;
    throw e;
  }
}

export async function withMissionLock<T>(fn: () => Promise<T>, opts: LockOptions = {}): Promise<T> {
  const path = opts.path ?? missionLockPath();
  const waitMs = opts.waitMs ?? LOCK_WAIT_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = opts.now ?? Date.now;
  const deadline = now() + waitMs;
  const uuid = randomUUID();
  const token = `${process.pid} ${uuid}\n`;
  const proc = opts.procRoot ?? (process.platform === "linux" ? "/proc" : undefined);
  let boot: string | undefined;
  let identity: string | undefined;
  if (proc) {
    try {
      boot = readFileSync(join(proc, "sys/kernel/random/boot_id"), "utf8").trim();
      if (!BOOT_ID.test(boot)) throw new Error("invalid boot ID");
      identity = `${boot} ${startTicks(proc, process.pid)}\n`;
    } catch (error) {
      throw new ForgeError(`cannot verify the boot and process identity for lock ${path}: ${(error as Error).message}`);
    }
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  for (;;) {
    if (tryAcquire(path, uuid, token, identity, opts)) break;
    const h = holder(path, proc, boot);
    if (typeof h === "object") {
      const dead = h.dead;
      await opts.beforeTakeover?.();
      const tomb = `${path}.dead-${dead}`;
      const guarded = guardRetirement(tomb, dead);
      const current = holder(path, proc, boot);
      if (typeof current !== "object" || current.dead !== dead) continue;
      if (!guarded) throw new ForgeError(`cannot reclaim ${path}: inspect the recovery directory ${tomb}`);
      try {
        renameSync(path, join(tomb, "retired"));
        continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !renameCollision(error)) throw error;
      }
    }
    if (now() >= deadline) {
      // The first read may have fallen between a release and a new acquisition.
      if (h === "unowned" && existsSync(path) && holder(path, proc, boot) === "unowned") {
        throw new ForgeError(`the lock ${path} has no valid owner: check its owner file and permissions on the host`);
      }
      throw opts.busyError ?? new ForgeError("the host is busy with another mission change: try again in a moment");
    }
    await sleep(STEP_MS);
  }
  try {
    return await fn();
  } finally {
    // Seulement le sien : un verrou repris entre-temps (il ne devrait pas
    // l'être, ce processus vit) n'est pas retiré. Écarté par un renommage
    // d'abord, pour que la place ne reste jamais occupée par un dossier à demi
    // supprimé.
    try {
      if (readFileSync(join(path, "owner"), "utf8") === token) {
        const done = `${path}.done-${uuid}`;
        renameSync(path, done);
        rmSync(done, { recursive: true, force: true });
      }
    } catch {
      // Rien à retirer.
    }
  }
}
