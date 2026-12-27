// forge team briefs-push <jeu> <vus> (hôte) : l'archive des briefs d'un poste sur stdin (forge briefs push), chacun
// avec la version que ce poste en a vue. Remplace ces briefs-là et aucun autre (T-41).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { briefsDir, isSetName } from "../../services/briefs/store.ts";
import { BRIEF_BOUNDS } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { parsePushOptions, writeBriefOptions, type PushOptions } from "../../services/briefs/options.ts";
import { pushEntries, type Pushed, type Seen } from "../../services/briefs/receive.ts";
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

// `seen` : un objet JSON, le nom de chaque brief de l'archive et la version que le poste en a vue (un entier ou null).
export function parseSeen(text: string | undefined): Seen {
  let v: unknown;
  try {
    v = JSON.parse(text ?? "");
  } catch {
    throw new ForgeError("briefs-push takes the versions seen as a JSON object: update forge on your machine");
  }
  if (typeof v !== "object" || v === null || Array.isArray(v) ||
    !Object.entries(v).every(([k, n]) => k !== "" && !k.includes("/") && (n === null || (Number.isSafeInteger(n) && (n as number) >= 0)))) {
    throw new ForgeError("briefs-push takes the versions seen as a JSON object of brief names and whole numbers or null");
  }
  return Object.assign(Object.create(null) as Seen, v);
}

// Un poste d'avant les versions envoie tout le jeu à `briefs-receive` : le remplacer d'un bloc écraserait les briefs
// des autres postes, que rien ne lui permet de voir. L'hôte refuse (dans le doute, il ne remplace pas).
export function briefsReceiveRefused(): never {
  throw new ForgeError("this host keeps a version for each brief and no longer takes a whole set: update forge on your machine (forge update), then forge briefs push");
}

// `forge team briefs-push <set> <seen> [force]` : l'archive, d'abord dans un fichier du dossier des briefs, remplace les
// briefs qu'elle porte ; une ligne JSON dit ce qui a changé et la version de chacun.
export async function briefsPush(ctx: Context, p: ProjectConfig, set: string | undefined, seenText: string | undefined, flags: string[], read: () => Promise<Buffer>): Promise<number> {
  const store = briefsDir(p);
  if (!isSetName(set)) throw new ForgeError(`${JSON.stringify(set ?? "")} is not a brief set name (lower-case words and dashes, such as checkout-v2)`);
  // `force`, et `options=<json>` (T-133) : chacun une fois, dans l'ordre qu'on veut.
  let force = false;
  let given: PushOptions | null = null;
  for (const f of flags) {
    if (f === "force" && !force) force = true;
    else if (f.startsWith("options=") && given === null) given = parsePushOptions(f.slice("options=".length));
    else throw new ForgeError(`briefs-push takes no argument ${JSON.stringify(f.slice(0, 40))}: update forge on your machine`);
  }
  const seen = parseSeen(seenText);
  const archive = join(store, `.incoming-${randomUUID()}.tar`);
  let received: Pushed;
  try {
    writeFileSync(archive, await read(), { mode: 0o600, flag: "wx" });
    received = readable(() => pushEntries(store, set, archive, seen, force, p.briefs.studio?.set ?? p.tickets.studio?.briefs?.set ?? null));
  } finally {
    rmSync(archive, { force: true });
  }
  // Les options des briefs envoyés (T-133), une fois le jeu en place : un envoi donne celles de ses briefs, sans option il les décoche.
  // Un brief dont l'hôte a gardé des colonnes que l'envoi n'avait pas n'en a aucune : elles ne valent que pour ce que l'humain a envoyé.
  const unseen = received.unseen ?? [];
  writeBriefOptions(store, set, Object.keys(seen).filter((n) => !unseen.includes(n)), given);
  writeBriefOptions(store, set, unseen, null);
  if (received.change === null) {
    ctx.out(JSON.stringify(received));
    return 0;
  }
  // Le jeu est en place : un orchestrateur muet ne défait pas le dépôt.
  ctx.out(JSON.stringify({ ...received, ...await tellChange(ctx, store, received.change.number) }));
  return 0;
}
