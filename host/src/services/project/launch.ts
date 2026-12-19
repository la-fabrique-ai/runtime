// Les listes de lancement du projet (launch.json, à côté de agents.json), une par dépôt (T-46) : ce que
// forge-host team preview run lance dans le container d'aperçu de l'hôte, jamais sur la machine de
// l'humain. Lues et écrites par le protocole (launch.read, launch.write), par l'humain seul ; aucun
// container ne l'atteint. Un dépôt sans liste ne se prévisualise pas.
// Le fichier d'avant (T-46) était la liste du projet, sans dépôt : `readLaunch` la range sous le premier
// dépôt du projet, sans geste, et réécrit le fichier au nouveau format.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { parseLaunch, type Launch } from "../../../../shared/src/workstation-api/launch.ts";
import { configPath } from "../config/paths.ts";

export const launchPath = (): string => join(dirname(configPath()), "launch.json");

// Les listes telles que le fichier les porte : une liste n'est lue (et refusée) que pour son dépôt. Une liste mal formée
// ne refuse donc que la sienne ; celles des autres dépôts se lisent, et une écriture les garde comme elles sont.
type Lists = Record<string, unknown>;

// Un temporaire renommé : un lecteur ne voit jamais un fichier à moitié écrit.
function writeLists(lists: Lists, path: string): void {
  if (Object.keys(lists).length === 0) return void rmSync(path, { force: true });
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.new-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(lists, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

// Les listes de chaque dépôt ; le fichier d'avant (`setup` et `services` à la racine) devient celle du premier dépôt.
// Un fichier qui n'en est pas un (JSON invalide, pas un objet) est une erreur, jamais « aucune liste » : il n'a pas de dépôts à isoler.
function readLists(p: ProjectConfig, path: string): Lists {
  if (!existsSync(path)) return {};
  let v: unknown;
  try { v = JSON.parse(readFileSync(path, "utf8")); } catch (e) { throw new ForgeError(`${path}: invalid JSON: ${(e as Error).message}`); }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ForgeError(`${path}: not an object`);
  const record = v as Record<string, unknown>;
  // Une liste de dépôt est un objet : `setup` et `services` en tableaux à la racine ne peuvent être que le fichier d'avant
  // (un dépôt nommé setup ou services garde son objet).
  if (Array.isArray(record.setup) || Array.isArray(record.services)) {
    const parsed = parseLaunch(record);
    if ("error" in parsed) throw new ForgeError(`${path}: ${parsed.error}`);
    const first = Object.keys(p.repositories)[0];
    if (first === undefined) throw new ForgeError(`${path}: the project has no repository to give the list to`);
    const migrated = { [first]: parsed.launch };
    writeLists(migrated, path);
    return migrated;
  }
  return record;
}

/** A repository's launch list; null when it has none. A list that is malformed is an error for its repository only. */
export function readLaunch(p: ProjectConfig, repository: string, path = launchPath()): Launch | null {
  const lists = readLists(p, path);
  // Un nom de dépôt comme `constructor` n'est pas une liste : seule une clé propre en est une.
  if (!Object.hasOwn(lists, repository)) return null;
  const parsed = parseLaunch(lists[repository]);
  if ("error" in parsed) throw new ForgeError(`${path}: ${repository}: ${parsed.error}`);
  return parsed.launch;
}

/** Whether a repository has a launch list (an unreadable file counts as one: the caller asks, it does not fall). */
export function hasLaunch(p: ProjectConfig, repository: string, path = launchPath()): boolean {
  try { return Object.hasOwn(readLists(p, path), repository); } catch { return true; }
}

/** Replaces one repository's list (null removes it); the other repositories' lists are kept as they are. */
export function writeLaunch(p: ProjectConfig, repository: string, launch: Launch | null, path = launchPath()): void {
  // Les autres listes sont gardées telles quelles, même mal formées : écrire un dépôt ne répare ni n'efface un autre.
  const lists = readLists(p, path);
  if (launch === null) delete lists[repository]; else lists[repository] = launch;
  writeLists(lists, path);
}

/** Puts the launch list of before (one per project) under the project's first repository; an unreadable file is left, and said. */
export function migrateLaunch(p: ProjectConfig, path = launchPath()): string | null {
  try { readLists(p, path); return null; } catch (e) { return (e as Error).message; }
}
