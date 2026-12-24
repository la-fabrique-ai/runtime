// forge team briefs-sent <jeu> (hôte) : ce que forge briefs pull a écrit, sur stdin.
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { briefsDir, isBriefPath } from "../../services/briefs/store.ts";
import type { SentFile } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { BRIEF_BOUNDS } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { confirmSent } from "../../services/briefs/receive.ts";
import { readable } from "../../services/briefs/write.ts";

// `forge team briefs-sent <set>` : [{path, hash}…] sur stdin, ce que la machine
// de l'humain a écrit.
export async function briefsSent(p: ProjectConfig, set: string | undefined, read: () => Promise<string>): Promise<number> {
  let v: unknown;
  try {
    v = JSON.parse(await read());
  } catch {
    throw new ForgeError("briefs-sent reads a JSON array of {path, hash} on stdin");
  }
  if (!Array.isArray(v) || v.length > BRIEF_BOUNDS.files || !v.every((f) => typeof f === "object" && f !== null && isBriefPath((f as SentFile).path) &&
    typeof (f as SentFile).hash === "string")) {
    throw new ForgeError("briefs-sent reads a JSON array of {path, hash} on stdin");
  }
  readable(() => confirmSent(briefsDir(p), set ?? "", v as SentFile[]));
  return 0;
}
