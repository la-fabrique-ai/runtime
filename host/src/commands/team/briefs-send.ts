// forge team briefs-send <jeu> (hôte) : le jeu en archive sur stdout (forge briefs pull).
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { briefsDir } from "../../services/briefs/store.ts";
import { sendSet } from "../../services/briefs/receive.ts";

// `forge team briefs-send <set>` : l'archive des fichiers du Pilote sur stdout.
export function briefsSend(p: ProjectConfig, set: string | undefined, write: (b: Buffer) => void): number {
  const store = briefsDir(p);
  const out = join(store, `.outgoing-${randomUUID()}.tar`);
  try {
    sendSet(store, set ?? "", out);
    write(readFileSync(out));
  } finally {
    rmSync(out, { force: true });
  }
  return 0;
}
