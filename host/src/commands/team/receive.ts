// forge team receive init|pack|default|end <dépôt> (hôte) : un dépôt de niveau 2, dont le miroir d'origine
// est poussé par la machine de l'humain (docs/commands.md). Sur le protocole git, `pack` est la commande que
// `git push --receive-pack` lance par SSH ; les règles de ce que le miroir accepte sont dans mirror.ts
// (receivePackArgv). Le dépôt est nommé par le projet, jamais par un chemin : celui que git ajoute à la
// commande est ignoré, comme pour upload-pack.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { existsSync } from "node:fs";
import { HOST_GIT_CWD, ensureEmptyMirror, pointMirrorHead, receivePackArgv } from "../../services/git/mirror.ts";
import { recordBase } from "../../services/git/repo-base.ts";
import { eligibleForPush, isPushed, markPushed, markPushReceived, unmarkPushed } from "../../services/project/pushed.ts";
import { repoOriginMirror, requireRepository } from "../../services/project/project.ts";

export const RECEIVE_USAGE = "usage: forge team receive init|pack|default|end <repository>   (pack and default read stdin: a push, a branch name)";

export async function receiveCommand(
  ctx: Context, p: ProjectConfig, args: string[], opts: { stdin?: () => Promise<string>; now?: () => Date } = {},
): Promise<number> {
  const [action, name] = args;
  if (action !== "init" && action !== "pack" && action !== "default" && action !== "end") throw new ForgeError(RECEIVE_USAGE);
  const repo = requireRepository(p, name);
  const mirror = repoOriginMirror(repo);
  const now = opts.now?.() ?? new Date();

  if (action === "init") {
    const r = p.repositories[repo];
    // Le niveau 1 l'emporte ; LFS ne passe pas par une poussée de git (les objets LFS restent aux niveaux 1 et 3).
    if (r.deployKey !== null) throw new ForgeError(`${repo} has a deploy key: the host reads it itself (level 1)`);
    if (r.lfs) throw new ForgeError(`${repo} uses Git LFS, which a push of git does not carry: it stays at levels 1 and 3`);
    const made = await ensureEmptyMirror(ctx, mirror, r.repo);
    markPushed(repo, now);
    ctx.out(JSON.stringify({ version: 1, repository: repo, mirror: made }));
    return 0;
  }
  if (action === "end") {
    unmarkPushed(repo);
    ctx.out(JSON.stringify({ version: 1, repository: repo, pushed: false }));
    return 0;
  }

  // pack et default : seulement un dépôt que l'hôte a noté (init) et que le projet laisse au niveau 2.
  if (!isPushed(p, repo)) {
    throw new ForgeError(eligibleForPush(p, repo)
      ? `${repo} is not pushed by your machine: forge team receive init ${repo} first`
      : `${repo} cannot be pushed by your machine (a deploy key or Git LFS): the host reads it itself`);
  }
  if (!existsSync(mirror)) throw new ForgeError(`${repo} has no mirror yet: forge team receive init ${repo}`);

  if (action === "pack") {
    // stdout porte le protocole git : rien n'y est écrit avant ni pendant.
    const code = await ctx.attach(receivePackArgv(mirror), { env: { GIT_TERMINAL_PROMPT: "0" }, cwd: HOST_GIT_CWD });
    if (code === 0) markPushReceived(repo, now);
    return code;
  }

  // default : la branche par défaut du dépôt distant, ou rien pour un dépôt sans commit.
  const branch = (await (opts.stdin ?? readStdin)()).trim();
  if (branch === "") {
    const heads = await ctx.exec(["git", `--git-dir=${mirror}`, "for-each-ref", "--count=1", "--format=%(refname)", "refs/heads"],
      { cwd: HOST_GIT_CWD, env: { GIT_TERMINAL_PROMPT: "0" } });
    if (heads.code !== 0 || heads.stdout.trim() !== "") throw new ForgeError("the mirror has branches: name the default branch");
    recordBase(repo, null);
  } else {
    await pointMirrorHead(ctx, mirror, branch);
    recordBase(repo, branch);
  }
  markPushReceived(repo, now);
  ctx.out(JSON.stringify({ version: 1, repository: repo, base: branch === "" ? null : branch }));
  return 0;
}
