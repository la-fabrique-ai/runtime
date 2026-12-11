// Les briefs dans la boucle de forge (design de la petite CLI, §5) : les jeux, les fichiers d'un jeu,
// un fichier texte ; déposer un dossier ; rapporter ce que le Pilote a écrit. Déposer et rapporter sont
// forge briefs push et pull, inchangés.
import { basename, resolve } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { readBrief } from "../../services/host/reading.ts";
import type { LaptopHost } from "../../services/host/state.ts";
import { cmdBriefs } from "../briefs/index.ts";
import { readSets } from "../briefs/list.ts";
import type { Leave } from "./ticket.ts";
import { remove as removeSet } from "../briefs/remove.ts";

export async function briefsMenu(ctx: Context, host: LaptopHost): Promise<Leave> {
  for (;;) {
    const sets = await readSets(ctx, host);
    if (sets.length === 0) ctx.out(`No brief set on ${host.name} yet.`);
    const labels = [...sets.map((s) => `${s.set}  (${s.files} ${s.files === 1 ? "file" : "files"})`), "Push a folder", "Pull what the Pilot wrote", "Back"];
    const n = await ctx.prompt.pick("Briefs", labels);
    if (n === null) return "back"; // Ctrl-C or Esc: one level up
    if (n <= sets.length) {
      await setMenu(ctx, host, sets[n - 1]!.set);
      continue;
    }
    const chosen = labels[n - 1];
    if (chosen === "Back") return "back";
    // A refusal is said, and the loop stays in Briefs.
    try {
      if (chosen === "Push a folder") await push(ctx, host);
      if (chosen === "Pull what the Pilot wrote") await pull(ctx, host, sets.map((s) => s.set));
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      ctx.err(e.message);
    }
  }
}

async function setMenu(ctx: Context, host: LaptopHost, set: string): Promise<Leave> {
  const { reply } = await readBrief(ctx, host, set);
  if (!("set" in reply)) return "back";
  const labels = [...reply.files.map((f) => `${printable(f.path)}  ${f.bytes} bytes${f.text ? "" : "  (not text)"}`), "Remove it from the host", "Back"];
  const n = await ctx.prompt.pick(set, labels);
  if (n === null) return "back";
  // #329: the set removed after a yes, as forge briefs remove.
  if (n === reply.files.length + 1) {
    await removeSet(ctx, set, { host: host.name });
    return "back";
  }
  if (n > reply.files.length) return "back";
  const file = (await readBrief(ctx, host, `${set}/${reply.files[n - 1]!.path}`)).reply;
  if ("set" in file) return "back";
  if (file.text === null) ctx.out(`${printable(file.path)}: ${file.bytes} bytes, not text (pull it to open it)`);
  else for (const l of printableText(file.text).replace(/\n$/, "").split("\n")) ctx.out(l);
  return "back";
}

// The project's briefs folder (forge project) is proposed; another folder is typed.
async function folderFor(ctx: Context, host: LaptopHost, what: string): Promise<string[] | null> {
  if (host.briefs !== undefined) {
    const n = await ctx.prompt.pick(what, [`The project's briefs folder (${host.briefs.folder})`, "Another folder"]);
    if (n === null) return null;
    if (n === 1) return [];
  }
  const folder = await ctx.prompt.ask("Folder");
  return folder === null ? null : [folder];
}

async function push(ctx: Context, host: LaptopHost): Promise<void> {
  const folder = await folderFor(ctx, host, "Push which folder?");
  if (folder === null) return;
  await cmdBriefs(ctx, ["push", ...folder], { host: host.name });
}

// A pull writes into a folder named as the set it brings back: a folder of another name is said, with the sets there are.
async function pull(ctx: Context, host: LaptopHost, sets: string[]): Promise<void> {
  const folder = await folderFor(ctx, host, "Pull into which folder?");
  if (folder === null) return;
  const set = folder.length === 0 ? host.briefs!.set : basename(resolve(folder[0]!)).toLowerCase();
  if (!sets.includes(set)) {
    const there = sets.length === 0 ? `${host.name} has no brief set yet` : `the sets on ${host.name}: ${sets.join(", ")}`;
    ctx.err(`To pull, the folder must carry the name of a brief set (${there}); ${printable(folder.length === 0 ? host.briefs!.folder : folder[0]!)} does not.`);
    return;
  }
  await cmdBriefs(ctx, ["pull", ...folder], { host: host.name });
}
