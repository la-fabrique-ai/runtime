// forge team briefs-send <jeu> (hôte) : le jeu en archive sur stdout (forge briefs pull).
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { briefsDir, isBriefPath } from "../../services/briefs/store.ts";
import { sendSet } from "../../services/briefs/receive.ts";

// Les briefs demandés : un tableau JSON de noms (un fichier ou un dossier de la racine du jeu), ou rien.
function parseBriefs(text: string | undefined): string[] {
  if (text === undefined) return [];
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ForgeError("briefs-send takes the briefs to send as a JSON array of brief names");
  }
  if (!Array.isArray(v) || !v.every((n) => typeof n === "string" && isBriefPath(n) && !n.includes("/"))) {
    throw new ForgeError("briefs-send takes the briefs to send as a JSON array of brief names");
  }
  return v as string[];
}

// `forge team briefs-send <set> [<briefs>]` : l'archive des fichiers du Pilote, et des briefs nommés, sur stdout.
export function briefsSend(p: ProjectConfig, set: string | undefined, briefsText: string | undefined, write: (b: Buffer) => void): number {
  const store = briefsDir(p);
  const out = join(store, `.outgoing-${randomUUID()}.tar`);
  try {
    sendSet(store, set ?? "", out, parseBriefs(briefsText));
    write(readFileSync(out));
  } finally {
    rmSync(out, { force: true });
  }
  return 0;
}
