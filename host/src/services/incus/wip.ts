// Pré-vol avant toute opération destructrice. Le but est de faire apparaître
// du travail *oublié*, pas d'empêcher une perte de données : le workspace est
// monté depuis l'hôte et survit de toute façon. Seule la propreté se vérifie :
// un container n'a aucune credential pour avoir poussé.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { execAsAgent } from "./incus.ts";
import { worktreeDirs } from "./worktrees.ts";

export async function checkWorktree(ctx: Context, container: string, dir: string): Promise<void> {
  const dirty = await execAsAgent(ctx, container, `cd ${dir} && git --no-optional-locks status --porcelain`);
  if (dirty.stdout.trim()) {
    throw new ForgeError(
      `${container} has uncommitted changes in ${dir}:\n${dirty.stdout.trimEnd()}\n` +
      `Commit/discard them, or pass --force.`,
    );
  }
}

// Le clone principal (/workspace, sur main) ne reçoit jamais de commit : seuls
// les worktrees .trees/* sont vérifiés.
export async function checkAllWorktrees(ctx: Context, container: string): Promise<void> {
  for (const dir of await worktreeDirs(ctx, container)) {
    await checkWorktree(ctx, container, dir);
  }
}
