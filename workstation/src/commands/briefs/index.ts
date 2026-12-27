// `forge briefs`, on the human's machine (briefs spec, §6.2): deposit a folder
// as a brief set on the host, bring back what the Pilot wrote, list the sets.
// The archive travels on SSH's stdin or stdout, never a path on a command
// line; the set's name, checked first, is the only argument.
//
// This file holds the switch over the sub-commands and the checks shared by several of them
// (the folder forge project set, the set's name); each sub-command is in its own file.
import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { selectHost } from "../../services/host/state.ts";
import { USAGE, type BriefsOptions, setName } from "../../services/briefs/local.ts";
import { push } from "./push.ts";
import { pull } from "./pull.ts";
import { show } from "./show.ts";
import { entries } from "./entries.ts";
import { remove } from "./remove.ts";
import { setColumns } from "./set-columns.ts";
import { listCommand } from "./list.ts";

export async function cmdBriefs(ctx: Context, args: string[], opts: BriefsOptions = {}): Promise<number> {
  const [sub, folder] = args;
  if (sub === undefined) return listCommand(ctx, opts);
  if (sub === "show") {
    if (folder === undefined || args.length > 2) throw new ForgeError(USAGE);
    return show(ctx, folder, opts);
  }
  if (sub === "entries") {
    if (folder === undefined || args.length > 2) throw new ForgeError(USAGE);
    return entries(ctx, folder, opts);
  }
  if (sub === "remove") {
    if (folder === undefined || args.length > 2 || opts.name !== undefined) throw new ForgeError(USAGE);
    return remove(ctx, folder, opts);
  }
  if (sub === "set-columns") {
    if (folder === undefined || args.length !== 3 || opts.name !== undefined) throw new ForgeError(USAGE);
    return setColumns(ctx, folder, args[2]!, opts);
  }
  if ((sub !== "push" && sub !== "pull") || args.length > 2) throw new ForgeError(USAGE);
  if (opts.force && sub !== "push") throw new ForgeError(`--force only goes with push: forge briefs push --brief <brief> --force\n${USAGE}`);
  if (opts.brief !== undefined && sub !== "push") throw new ForgeError(`--brief only goes with push: forge briefs push --brief <brief>\n${USAGE}`);
  // Sans dossier : celui que forge project a retenu pour l'hôte, et son jeu.
  if (folder === undefined) {
    const host = await selectHost(ctx, opts.host);
    if (host.briefs === undefined) throw new ForgeError(`${USAGE}\nor set the folder with forge project --host ${host.name}`);
    const set = opts.name === undefined ? host.briefs.set : setName(host.briefs.folder, opts.name);
    const dir = host.briefs.folder;
    if (sub === "push" && (!existsSync(dir) || !lstatSync(dir).isDirectory())) throw new ForgeError(`${dir}, the briefs folder of ${host.name}, is not a folder`);
    if (sub === "pull") mkdirSync(dir, { recursive: true });
    ctx.out(`The briefs folder of ${host.name}: ${dir}, as ${set}.`);
    return sub === "push" ? push(ctx, dir, set, { ...opts, host: host.name }) : pull(ctx, dir, set, { ...opts, host: host.name });
  }
  const dir = resolve(folder);
  // A first pull has no folder yet: pull creates it (parents too); push needs it.
  if (sub === "pull" && !existsSync(dir) && lstatSync(dir, { throwIfNoEntry: false }) === undefined) {
    mkdirSync(dir, { recursive: true });
    ctx.out(`Created the folder ${printable(folder)}.`);
  }
  if (!existsSync(dir) || !lstatSync(dir).isDirectory()) throw new ForgeError(`${printable(folder)} is not a folder`);
  const set = setName(dir, opts.name);
  return sub === "push" ? push(ctx, dir, set, opts) : pull(ctx, dir, set, opts);
}
