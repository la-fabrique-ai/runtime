// Le secret d'une VM d'exécuteur (spec 5.6) : son identité sur le canal TCP de
// l'API. Un agent root dans sa VM peut tout y lire ; il ne connaît que son propre
// secret, que l'hôte a créé et lui a poussé. Un fichier par exécuteur, de mode
// 600, dans un dossier de mode 700 à côté de l'état privé de l'API ; jamais
// changé tant que l'instance vit, retiré avec elle. Le service de l'API les lit
// à son démarrage.
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { apiDataDir } from "../services/config/paths.ts";

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SECRET = /^[0-9a-f]{64}$/;

export function secretPath(name: string): string {
  if (!NAME.test(name)) throw new ForgeError(`${JSON.stringify(name)} is not an instance name`);
  return join(apiDataDir(), "secrets", name);
}

// Le secret de `name`, ou null : absent, ou d'une autre forme que celle que
// forge écrit (un fichier abîmé ne devient jamais une identité).
export function readSecret(name: string): string | null {
  let text: string;
  try {
    text = readFileSync(secretPath(name), "utf8").trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  return SECRET.test(text) ? text : null;
}

export function ensureSecret(name: string): string {
  const path = secretPath(name);
  const have = readSecret(name);
  if (have !== null) return have;
  const dir = join(apiDataDir(), "secrets");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const secret = randomBytes(32).toString("hex");
  // Un fichier abîmé (que readSecret ne lit pas) est retiré, puis récrit.
  rmSync(path, { force: true });
  writeFileSync(path, `${secret}\n`, { mode: 0o600, flag: "wx" });
  return secret;
}

// Un secret neuf, à chaque création d'instance : une VM recréée sous le même
// nom ne garde pas celui que sa vie d'avant a pu lire.
export function newSecret(name: string): string {
  removeSecret(name);
  return ensureSecret(name);
}

export function removeSecret(name: string): void {
  rmSync(secretPath(name), { force: true });
}
