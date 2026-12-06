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
// Un verrou dont le pid ne vit plus est abandonné. Un verrou sans `owner`
// lisible, lui, ne se reprend jamais : un verrou vivant arrive toujours en place
// avec son `owner`, et une lecture qui tombe pendant un échange de verrou ne doit
// pas faire prendre le nouveau, vivant, pour abandonné. Il compte comme tenu, et
// le refus, au bout de l'attente, nomme son chemin, à retirer à la main.
// Le reprendre se réclame d'abord par un marqueur `<verrou>.takeover-<jeton>`,
// créé par `mkdirSync` (atomique) : de deux processus qui trouvent le même
// verrou abandonné, un seul le reprend ; l'autre attend et retente. Le marqueur
// reste en place, pour qu'un retardataire qui aurait lu le même détenteur ne
// le réclame pas une seconde fois ; les marqueurs de plus d'une heure sont
// retirés à la prise suivante. L'attente est bornée.
//
// Un arrêt brutal (#190, points 3 et 7) : le dossier du verrou survit au
// redémarrage de l'hôte, et un pid se réutilise. `owner` porte donc aussi
// l'identifiant du démarrage de l'hôte et l'heure de début du processus : un
// détenteur d'un autre démarrage, ou dont le pid vit sous un autre processus,
// est mort. Un marqueur de reprise laissé par un processus mort pendant sa
// reprise (entre le marqueur et le renommage) bloquerait tout : plus vieux que
// MARKER_STALE_MS, et le verrou toujours au même détenteur mort, il est retiré.
// `target`, écrit avec `owner`, nomme l'exécuteur dont la mission change :
// `status` le lit (#190, point 11).
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { ForgeError } from "../context.ts";
import { apiDataDir } from "../paths.ts";

export const LOCK_WAIT_MS = 150_000;
const STEP_MS = 200;
const MARKER_TTL_MS = 3_600_000;
const MARKER_STALE_MS = 10_000;
const BOOT_ID = "/proc/sys/kernel/random/boot_id";

export const missionLockPath = (): string => join(apiDataDir(), "mission.lock");

export type LockOptions = {
  path?: string; waitMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number;
  // Pour les tests seulement : appelé quand un détenteur abandonné vient d'être
  // lu, juste avant de réclamer sa reprise (deux appels qui voient le même), et
  // juste avant d'écrire `owner` dans le dossier préparé (une écriture qui échoue).
  beforeTakeover?: () => void | Promise<void>;
  beforeOwnerWrite?: (dir: string) => void;
  // L'exécuteur dont la mission change, lu par `status` pendant le changement.
  target?: string;
};

// L'identifiant du démarrage de l'hôte ; null hors de Linux.
function bootId(): string | null {
  try {
    return readFileSync(BOOT_ID, "utf8").trim();
  } catch {
    return null;
  }
}
// L'heure de début d'un processus (champ 22 de /proc/<pid>/stat, après le nom
// entre parenthèses, qui peut contenir des espaces) ; null si illisible.
function startOf(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(") ") + 2).split(" ")[19] ?? null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM : le processus existe, il appartient à un autre utilisateur.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

// « <pid> <jeton> <démarrage> <début> » ; l'ancienne forme, « <pid> <jeton> », se lit encore.
const OWNER = /^([1-9][0-9]*) ([0-9a-f-]{36})(?: ([0-9a-f-]{36}) ([0-9]+))?\n?$/;

// Le détenteur du verrou en place : son jeton s'il est mort, `held` s'il vit,
// `unowned` si son `owner` est absent, illisible ou malformé (ou si le verrou
// vient de partir : la prochaine tentative de prise le dira).
function holder(path: string): { dead: string } | "held" | "unowned" {
  let content: string;
  try {
    content = readFileSync(join(path, "owner"), "utf8");
  } catch {
    return "unowned";
  }
  const m = OWNER.exec(content);
  if (!m) return "unowned";
  const pid = Number(m[1]);
  const dead = { dead: m[2]! };
  if (m[3] !== undefined) {
    const boot = bootId();
    if (boot !== null && boot !== m[3]) return dead;
  }
  if (!alive(pid)) return dead;
  if (m[4] !== undefined) {
    const start = startOf(pid);
    if (start !== null && start !== m[4]) return dead;
  }
  return "held";
}

// L'exécuteur dont la mission change en ce moment : celui du verrou, tenu par un
// processus vivant ; null sinon.
export function missionChangeTarget(path: string = missionLockPath()): string | null {
  if (holder(path) !== "held") return null;
  try {
    const t = readFileSync(join(path, "target"), "utf8").trim();
    return /^[A-Za-z0-9._-]{1,64}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}

// Au mieux : retirer les marqueurs de reprise de plus d'une heure.
function cleanMarkers(path: string): void {
  try {
    const prefix = `${basename(path)}.takeover-`;
    const limit = Date.now() - MARKER_TTL_MS;
    for (const name of readdirSync(dirname(path))) {
      if (!name.startsWith(prefix)) continue;
      const marker = join(dirname(path), name);
      try {
        if (statSync(marker).mtimeMs < limit) rmSync(marker, { recursive: true, force: true });
      } catch {
        // Déjà retiré par un autre.
      }
    }
  } catch {
    // Rien à nettoyer.
  }
}

// Un autre a réclamé ce détenteur-là : il le reprend, on attend. Sauf si ce
// réclamant est mort pendant sa reprise (ou, pour un marqueur d'avant, sans
// détenteur, s'il est vieux) et que le verrou montre encore ce même détenteur
// mort : son marqueur part, et on retente. Un verrou qui a changé dit que la
// reprise a eu lieu : le marqueur reste, pour qu'un retardataire qui a lu le
// même détenteur mort ne reprenne pas le verrou vivant qui a suivi. Jamais
// l'âge seul d'un réclamant vivant, même lent. Le retrait est un renommage, qu'un seul
// gagne ; s'il a emporté le marqueur frais d'un vivant (un autre attendant l'a
// remplacé entre-temps), il le remet en place.
function dropAbandonedMarker(marker: string, token: string, path: string, dead: string): boolean {
  let claimer: ReturnType<typeof holder>;
  try {
    claimer = holder(marker);
    if (claimer === "held") return false;
    if (claimer === "unowned" && Date.now() - statSync(marker).mtimeMs <= MARKER_STALE_MS) return false;
  } catch {
    return true; // Déjà retiré : on retente.
  }
  const now = holder(path);
  if (typeof now !== "object" || now.dead !== dead) return false;
  const gone = `${marker}.gone-${token.split(" ")[1]}`;
  try {
    renameSync(marker, gone);
  } catch {
    return true;
  }
  if (holder(gone) === "held") {
    try {
      renameSync(gone, marker);
    } catch {
      // Sa place est reprise : il a déjà réclamé, il n'en a plus besoin.
    }
    return false;
  }
  rmSync(gone, { recursive: true, force: true });
  return true;
}

// Une tentative de prise : vrai si le verrou est à ce processus.
function tryAcquire(path: string, token: string, opts: LockOptions): boolean {
  const tmp = `${path}.new-${randomUUID()}`;
  try {
    mkdirSync(tmp, { mode: 0o700 });
    opts.beforeOwnerWrite?.(tmp);
    writeFileSync(join(tmp, "owner"), token, { mode: 0o600 });
    if (opts.target !== undefined) writeFileSync(join(tmp, "target"), opts.target, { mode: 0o600 });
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
  const boot = bootId();
  const start = startOf(process.pid);
  const token = boot !== null && start !== null ? `${process.pid} ${uuid} ${boot} ${start}\n` : `${process.pid} ${uuid}\n`;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  for (;;) {
    if (tryAcquire(path, token, opts)) break;
    const h = holder(path);
    if (typeof h === "object") {
      const dead = h.dead;
      await opts.beforeTakeover?.();
      const marker = `${path}.takeover-${dead}`;
      // La réclamation porte son détenteur, posée d'un coup comme le verrou.
      const claimed = tryAcquire(marker, token, {});
      if (!claimed && dropAbandonedMarker(marker, token, path, dead)) continue;
      if (claimed) {
        try {
          renameSync(path, `${path}.dead-${dead}`);
          rmSync(`${path}.dead-${dead}`, { recursive: true, force: true });
        } catch {
          // Déjà parti : la prochaine tentative le dira.
        }
        continue;
      }
    }
    if (now() >= deadline) {
      if (h === "unowned" && existsSync(path)) {
        throw new ForgeError(`the mission lock ${path} has no valid owner: remove it if no forge command is running, then try again`);
      }
      throw new ForgeError("the host is busy with another mission change: try again in a moment");
    }
    await sleep(STEP_MS);
  }
  try {
    cleanMarkers(path);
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
