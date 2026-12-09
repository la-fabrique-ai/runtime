// forge destroy (first install, §6.2, décision 64) : désinstalle forge de
// l'ordinateur de l'humain. Chaque machine installée est proposée comme forge
// remove la propose (sa vérification, sa question) ; une machine gardée arrête
// tout. Puis la liste de ce que forge a mis sur cet ordinateur, chaque chemin
// montré, une question, la suppression. Les outils et ce checkout restent.
import { existsSync, lstatSync, readFileSync, readlinkSync, rmSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { configPath, forgeHome, herdrAppModsDir, laptopDataDir, laptopStateDir, mirrorsDir, repoRoot, sshDir } from "../../services/install/paths.ts";
import { forgeSshPaths, INCLUDE_LINE, removeInclude } from "../../services/install/ssh-config.ts";
import { loadHosts } from "../../services/host/state.ts";
import { removeHost } from "./remove.ts";

export const DESTROY_USAGE = "Usage: forge destroy [--force]";

export type DestroyOptions = { force?: boolean; checkout?: string };

const TOOLS: [string, string[]][] = [["lima", ["limactl", "--version"]], ["ansible", ["ansible-playbook", "--version"]], ["gh", ["gh", "--version"]]];

export async function cmdDestroy(ctx: Context, opts: DestroyOptions = {}): Promise<number> {
  const checkout = opts.checkout ?? repoRoot();
  // Une machine qui fait tourner forge setup sans Ansible passe pour un laptop :
  // ses dossiers portent alors un projet, que forge destroy ne supprime jamais.
  const hostData = [configPath(), mirrorsDir()].filter((p) => existsSync(p));
  if (hostData.length > 0) {
    throw new ForgeError(`this computer also holds a forge host's data (${hostData.join(", ")}): forge destroy deletes nothing here`);
  }
  // 1. Les machines, une à une, comme forge remove.
  for (const host of loadHosts()) {
    const r = await removeHost(ctx, host, { force: opts.force === true, usage: DESTROY_USAGE });
    if (r !== "removed") {
      ctx.out(`kept ${host.name}: nothing else was removed`);
      return r === "unreachable" ? 2 : 1;
    }
  }

  // 2. Ce que forge a mis sur cet ordinateur : seulement ce qui y est.
  const config = join(sshDir(), "config");
  const link = join(forgeHome(), ".local", "bin", "forge");
  const ours = linksHere(link, checkout);
  const mod = join(herdrAppModsDir(), "forge");
  const folders = [laptopStateDir(), laptopDataDir(), ...forgeSshPaths(), mod].filter((p) => existsSync(p));
  const include = hasInclude(config);
  if (folders.length === 0 && !include && !ours) {
    ctx.out("forge left nothing else on this computer.");
  } else {
    ctx.out("forge destroy deletes, on this computer:");
    for (const p of folders) ctx.out(`  ${p}`);
    if (include) ctx.out(`  the line \`${INCLUDE_LINE}\` in ${config} (that line only)`);
    if (ours) ctx.out(`  the link ${link} (to ${join(checkout, "cli", "forge")})`);
    const yes = await ctx.prompt.pick("Remove all of this from this computer?", ["yes", "no"]);
    if (yes === null) throw new ForgeError(`nothing was removed: forge destroy asks before deleting, at a terminal.\n${DESTROY_USAGE}`);
    if (yes !== 1) {
      ctx.out("Nothing of forge's own files was removed.");
      return 1;
    }
    if (include) removeInclude(config);
    if (ours) unlinkSync(link);
    for (const p of folders) rmSync(p, { recursive: true, force: true });
    ctx.out("forge is removed from this computer.");
  }

  // 3. Ce qui reste, dit.
  const found: string[] = [];
  for (const [name, argv] of TOOLS) if ((await ctx.exec(argv)).code === 0) found.push(name);
  ctx.out(found.length > 0
    ? `Not removed: the tools (${found.join(", ")}) and this checkout (${checkout}).`
    : `Not removed: this checkout (${checkout}).`);
  return 0;
}

// Le lien ~/.local/bin/forge, seulement quand il mène à ce checkout.
function linksHere(link: string, checkout: string): boolean {
  try {
    if (!lstatSync(link).isSymbolicLink()) return false;
    return resolve(join(link, ".."), readlinkSync(link)) === join(checkout, "cli", "forge");
  } catch {
    return false;
  }
}

function hasInclude(path: string): boolean {
  try {
    return readFileSync(path, "utf8").split("\n").includes(INCLUDE_LINE);
  } catch {
    return false;
  }
}
