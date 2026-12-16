// Un worktree détaché à part du clone de l'humain, pour forge review ({tree}).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { mustSucceed, type Context } from "../../../../shared/src/system/context.ts";

/**
 * A worktree of `clonePath` at `dir`, detached on `sha`, apart from the human's working folder (which does not move):
 * reused from one time to the next (checked out again, by force), else added. It is put in place without downloading
 * Git LFS files (GIT_LFS_SKIP_SMUDGE=1): an unreachable object failed the whole checkout (#192); lfsPull then brings
 * what it can reach. `forge review` ({tree}) puts its own this way.
 */
export async function placeWorktree(ctx: Context, clonePath: string, dir: string, sha: string): Promise<void> {
  if (existsSync(join(dir, ".git"))) {
    await mustSucceed("git checkout", ctx.exec(["git", "checkout", "--detach", "--force", sha], { cwd: dir, env: LFS_SKIP }));
  } else {
    await ctx.exec(["git", "worktree", "prune"], { cwd: clonePath });
    await mustSucceed("git worktree add", ctx.exec(["git", "worktree", "add", "--detach", "--force", dir, sha], { cwd: clonePath, env: LFS_SKIP }));
  }
  await lfsPull(ctx, dir);
}

const LFS_SKIP = { GIT_LFS_SKIP_SMUDGE: "1" };

// Une revue a besoin du contenu des fichiers Git LFS (une image, une police) : git lfs pull remplace dans le worktree
// les pointeurs dont il peut télécharger l'objet ; ceux qu'il ne peut pas joindre restent des pointeurs, et la revue
// continue. Sans git-lfs, ou sans fichier LFS au haut de la pile, rien à faire.
async function lfsPull(ctx: Context, dir: string): Promise<void> {
  const listed = await ctx.exec(["git", "lfs", "ls-files", "--name-only"], { cwd: dir });
  if (listed.code !== 0 || listed.stdout.trim() === "") return;
  const pulled = await ctx.exec(["git", "lfs", "pull"], { cwd: dir });
  if (pulled.code !== 0) ctx.err("Some Git LFS files could not be downloaded: they stay pointers in the review's worktree.");
}
