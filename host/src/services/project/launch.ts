// La liste de lancement du projet (launch.json, à côté de agents.json) : ce que forge-host
// team preview run lance dans le container d'aperçu de l'hôte, jamais sur la machine de
// l'humain. Lue et écrite par le protocole (launch.read, launch.write), par l'humain
// seul ; aucun container ne l'atteint.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { parseLaunch, type Launch } from "../../../../shared/src/workstation-api/launch.ts";
import { configPath } from "../config/paths.ts";

export const launchPath = (): string => join(dirname(configPath()), "launch.json");

/** The project's launch list; null when it has none. A file that is not one is an error, never an empty list. */
export function readLaunch(path = launchPath()): Launch | null {
  if (!existsSync(path)) return null;
  let v: unknown;
  try { v = JSON.parse(readFileSync(path, "utf8")); } catch (e) { throw new ForgeError(`${path}: invalid JSON: ${(e as Error).message}`); }
  const parsed = parseLaunch(v);
  if ("error" in parsed) throw new ForgeError(`${path}: ${parsed.error}`);
  return parsed.launch;
}

// Un temporaire renommé : un lecteur ne voit jamais un fichier à moitié écrit. null efface la liste.
export function writeLaunch(launch: Launch | null, path = launchPath()): void {
  if (launch === null) return void rmSync(path, { force: true });
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.new-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(launch, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}
