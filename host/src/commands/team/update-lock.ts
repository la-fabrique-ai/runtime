// forge team update-lock take|release|read (hôte) : le verrou d'une mise à jour ou d'une installation (T-241.2, capacité
// `host.update-lock`). Lancé par SSH par la commande du poste de l'humain ; aucun conteneur, ni le Pilote, ni l'orchestrateur n'a
// de verbe qui le prenne, le rende ou le lise (voir services/project/update-lock.ts). Une ligne JSON en réponse, code 0 : un
// refus (« tenu par un autre poste ») est une réponse, pas une erreur.
//   take    stdin {"station": "<nom>", "kind": "update"|"install"} → {version:1, taken:true, token, lock} | {version:1, taken:false, held}
//   release stdin {"token": "<jeton de la prise>"}                  → {version:1, released: bool}
//   read                                                           → {version:1, lock: {...}|null}
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import type { TeamOptions } from "../../services/project/project.ts";
import { LOCK_KINDS, readUpdateLock, releaseUpdateLock, STATION, takeUpdateLock, type LockKind } from "../../services/project/update-lock.ts";

const USAGE = "Usage: forge team update-lock take|release|read (take: {\"station\",\"kind\"} on stdin; release: {\"token\"} on stdin)";

async function input(opts: TeamOptions): Promise<Record<string, unknown>> {
  let v: unknown;
  try { v = JSON.parse(await (opts.stdin ?? readStdin)()); } catch { v = null; }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ForgeError(USAGE);
  return v as Record<string, unknown>;
}

export async function updateLockCommand(ctx: Context, args: string[], opts: TeamOptions, now: () => Date = () => new Date()): Promise<number> {
  const verb = args[0];
  if (args.length !== 1 || (verb !== "take" && verb !== "release" && verb !== "read")) throw new ForgeError(USAGE);
  if (verb === "read") {
    ctx.out(JSON.stringify({ version: 1, lock: readUpdateLock(now()) }));
    return 0;
  }
  const v = await input(opts);
  if (verb === "release") {
    if (Object.keys(v).length !== 1 || typeof v.token !== "string" || !/^[0-9a-f]{32}$/.test(v.token)) throw new ForgeError(USAGE);
    ctx.out(JSON.stringify({ version: 1, released: releaseUpdateLock(v.token) }));
    return 0;
  }
  if (Object.keys(v).length !== 2 || typeof v.station !== "string" || !STATION.test(v.station) || typeof v.kind !== "string" || !(LOCK_KINDS as readonly string[]).includes(v.kind)) {
    throw new ForgeError(USAGE);
  }
  const r = takeUpdateLock(v.station, v.kind as LockKind, now());
  ctx.out(JSON.stringify({ version: 1, ...r }));
  return 0;
}
