// Les capacités de l'hôte que `hello` rend. Aucune liste centrale : chaque fichier
// `*.capabilities.ts` de host/src, à côté du code qui porte la capacité, exporte
// `CAPABILITIES` (des noms), et cette fonction les rassemble. Ajouter une capacité,
// c'est écrire ou compléter un tel fichier : jamais un fichier que tous les tickets touchent.
// La règle « quand en ajouter une » est dans host/CLAUDE.md.
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Un nom court et stable : `domaine.sujet`, en minuscules.
export const CAPABILITY_NAME = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/;

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let cached: Promise<string[]> | undefined;

/** Les capacités déclarées sous `root` (host/src par défaut), triées, sans doublon. Lève sur un nom mal formé. */
export async function declaredCapabilities(root: string = SRC): Promise<string[]> {
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".capabilities.ts")).sort();
  const names = new Set<string>();
  for (const file of files) {
    const mod = (await import(pathToFileURL(join(root, file)).href)) as { CAPABILITIES?: unknown };
    if (!Array.isArray(mod.CAPABILITIES)) throw new Error(`${file} does not export CAPABILITIES`);
    for (const name of mod.CAPABILITIES) {
      if (typeof name !== "string" || !CAPABILITY_NAME.test(name)) throw new Error(`${file}: ${JSON.stringify(name)} is not a capability name`);
      names.add(name);
    }
  }
  return [...names].sort();
}

/** Celles de ce forge, lues une fois par processus. */
export const hostCapabilities = (): Promise<string[]> => (cached ??= declaredCapabilities());
