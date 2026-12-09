// forge team briefs-receive <jeu> (hôte) : une archive de briefs sur stdin (forge briefs push).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { briefsDir, isSetName } from "../../services/briefs/store.ts";
import { BRIEF_BOUNDS } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { receiveSet, type Received } from "../../services/briefs/receive.ts";
import { readable } from "../../services/briefs/write.ts";
import { tellChange } from "../../services/briefs/changes.ts";

// Ce que l'archive d'un jeu peut peser au plus : le jeu, et l'en-tête de chaque fichier.
const ARCHIVE_MAX = BRIEF_BOUNDS.setBytes + BRIEF_BOUNDS.files * 2048 + 16 * 1024 * 1024;

export async function stdinBytes(): Promise<Buffer> {
  if (process.stdin.isTTY) throw new ForgeError("the archive is read from stdin: forge briefs push sends it");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += (chunk as Buffer).length;
    if (size > ARCHIVE_MAX) throw new ForgeError(`the archive is larger than ${ARCHIVE_MAX} bytes`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

// `forge team briefs-receive <set>` : l'archive, d'abord dans un fichier du
// dossier des briefs, remplace le jeu ; une ligne JSON dit ce qui a changé.
export async function briefsReceive(ctx: Context, p: ProjectConfig, set: string | undefined, read: () => Promise<Buffer>): Promise<number> {
  const store = briefsDir(p);
  if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set ?? "")} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  const archive = join(store, `.incoming-${randomUUID()}.tar`);
  let received: Received;
  try {
    writeFileSync(archive, await read(), { mode: 0o600, flag: "wx" });
    received = readable(() => receiveSet(store, set, archive));
  } finally {
    rmSync(archive, { force: true });
  }
  if (received.change === null) {
    ctx.out(JSON.stringify(received));
    return 0;
  }
  // Le jeu est en place : un orchestrateur muet ne défait pas le dépôt.
  ctx.out(JSON.stringify({ ...received, ...await tellChange(ctx, store, received.change.number) }));
  return 0;
}
