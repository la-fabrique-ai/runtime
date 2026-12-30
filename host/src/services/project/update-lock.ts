// Le verrou de l'hôte pour une mise à jour ou une installation en cours (T-241.2) : un petit fichier du dossier de données de
// l'hôte (0600, écrit d'un coup), qui dit quel poste a pris l'hôte, pour quelle commande, depuis quand, et jusqu'à quand (un bail
// borné : une commande tuée ne le tient pas pour toujours).
//
// FICHIER CRITIQUE : il décide si un second poste peut changer l'hôte. Qui le prend et le rend : seule la commande du poste de
// l'humain, par SSH (`forge-host team update-lock`). Il est dans le dossier de données de l'hôte, hors de tout conteneur : aucun
// verbe de l'API des conteneurs, du canal du Pilote ni de celui de l'orchestrateur ne le prend, ne le rend ni ne le lit.
// Le texte du poste (son nom) est une donnée d'un poste : une forme fermée, jamais une clé ni un chemin. L'heure est celle de l'hôte.
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { apiDataDir } from "../config/paths.ts";

export const LOCK_KINDS = ["update", "install"] as const;
export type LockKind = (typeof LOCK_KINDS)[number];

// Le bail : une mise à jour ou une installation longue tient dans deux heures ; au-delà, le verrou ne compte plus.
export const LEASE_MS = 2 * 3_600_000;

// Le nom d'un poste : des mots simples, jamais un chemin ni une clé.
export const STATION = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/;

export type UpdateLock = { station: string; kind: LockKind; since: string; until: string };
type Stored = UpdateLock & { token: string };

export const updateLockPath = (): string => join(apiDataDir(), "update.lock");

function parse(text: string): Stored | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.station !== "string" || !STATION.test(o.station)) return null;
  if (typeof o.kind !== "string" || !(LOCK_KINDS as readonly string[]).includes(o.kind)) return null;
  if (typeof o.since !== "string" || typeof o.until !== "string" || typeof o.token !== "string" || !/^[0-9a-f]{32}$/.test(o.token)) return null;
  if (Number.isNaN(Date.parse(o.since)) || Number.isNaN(Date.parse(o.until))) return null;
  return { station: o.station, kind: o.kind as LockKind, since: o.since, until: o.until, token: o.token };
}

// Ce que le fichier dit, sans le jeton ; null : aucun verrou, un fichier illisible, ou un bail passé.
export function readUpdateLock(now: Date, path = updateLockPath()): UpdateLock | null {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return null; }
  const s = parse(text);
  if (s === null || Date.parse(s.until) <= now.getTime()) return null;
  const { token: _token, ...lock } = s;
  return lock;
}

export type Taken = { taken: true; token: string; lock: UpdateLock } | { taken: false; held: UpdateLock };

// Prend le verrou. Un verrou en cours (même d'un même poste) refuse : une seule exécution à la fois. Un bail passé, ou un
// fichier illisible, est remplacé. La création est exclusive : de deux prises à la fois, une seule gagne.
export function takeUpdateLock(station: string, kind: LockKind, now: Date, path = updateLockPath()): Taken {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const token = randomBytes(16).toString("hex");
  const lock: UpdateLock = { station, kind, since: now.toISOString(), until: new Date(now.getTime() + LEASE_MS).toISOString() };
  const body = `${JSON.stringify({ ...lock, token })}\n`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = openSync(path, "wx", 0o600);
      try { writeSync(fd, body); } finally { closeSync(fd); }
      return { taken: true, token, lock };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const held = readUpdateLock(now, path);
    if (held !== null) return { taken: false, held };
    // Expiré ou illisible : retiré, puis la création exclusive décide entre les prises concurrentes. Relu juste avant de retirer :
    // un autre poste a pu poser le sien entre-temps, on ne retire jamais un verrou qui vit (la fenêtre restante est de quelques
    // microsecondes, entre cette lecture et le retrait).
    const again = readUpdateLock(now, path);
    if (again !== null) return { taken: false, held: again };
    rmSync(path, { force: true });
  }
  const held = readUpdateLock(now, path);
  if (held !== null) return { taken: false, held };
  throw new Error("the update lock could not be taken");
}

// Rend le verrou, seulement avec le jeton de la prise : un poste ne rend jamais celui d'un autre.
export function releaseUpdateLock(token: string, path = updateLockPath()): boolean {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch { return false; }
  const s = parse(text);
  if (s === null || s.token !== token) return false;
  rmSync(path, { force: true });
  return true;
}

// Pour `status` : le champ facultatif, absent quand aucun verrou ne tient.
export const updateLockField = (now: Date): { updateLock?: UpdateLock } => {
  const l = readUpdateLock(now);
  return l === null ? {} : { updateLock: l };
};
