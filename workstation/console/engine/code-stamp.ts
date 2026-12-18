// What the console's code is, as one string (T-54.3): the engine says the stamp it started with and the stamp the clone has now, and
// install.ts writes the stamp of the screens it installed (mods/console/code.json). Two stamps that differ mean a code older than the clone.
// Names, sizes and modification times of the files the console runs: cheap (a few hundred stats), and it sees a pulled commit as well
// as an edit. A file touched with the same content counts as a change: the console then asks for a restart that was not needed, no more.
import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** The folders of the clone the console's screen and engine are made of, from the clone's root. */
const FOLDERS = ["workstation/console", "workstation/src", "shared/src"];

export function codeStamp(root: string): string {
  const lines: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else if (/\.(ts|js|sh|json|svg)$/.test(e.name)) {
        try { const s = statSync(path); lines.push(`${path} ${s.size} ${Math.floor(s.mtimeMs)}`); } catch { /* gone while walking */ }
      }
    }
  };
  for (const f of FOLDERS) walk(join(root, f));
  return createHash("sha1").update(lines.sort().join("\n")).digest("hex").slice(0, 16);
}

/** The root of the clone, from a file of console/engine. */
export const cloneRoot = (engineDir: string): string => join(engineDir, "..", "..", "..");
