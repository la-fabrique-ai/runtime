// Ce que le clone d'un exécuteur porte, et le geste qui l'abandonne (le protocole d'un écran, §4 :
// executor.branch, executor.abandon). Le geste est irréversible : l'écran lit d'abord (executor.branch),
// montre ce qui sera abandonné, demande, puis envoie la pointe qu'il a vue ; un non n'envoie rien.
import { ForgeError, type Context } from "../../../shared/src/system/context.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { Journal, journalPath } from "../container-api/journal.ts";
import { AbandonError, humanAbandon, inspectBranch } from "../container-api/missions.ts";

// Un refus de l'hôte garde son code ; une autre erreur (git, incus) est `internal`, issue inconnue.
function coded(e: unknown): never {
  if (e instanceof AbandonError) throw new RpcError(e.kind, e.message);
  if (e instanceof ForgeError) throw new RpcError("internal", e.message);
  throw e;
}

export async function readExecutorBranch(ctx: Context, p: ProjectConfig, params: Params<"executor.branch">): Promise<Result<"executor.branch">> {
  try {
    return await inspectBranch(ctx, p, params.executor, params.repository, params.branch);
  } catch (e) {
    return coded(e);
  }
}

export async function abandonExecutorBranch(ctx: Context, p: ProjectConfig, params: Params<"executor.abandon">): Promise<Result<"executor.abandon">> {
  try {
    const was = await humanAbandon(ctx, p, Journal.open(journalPath()), params.executor, params.repository, params.branch, params.tip);
    return { executor: was.executor, repository: was.repository, branch: was.branch, abandoned: was.commits, tip: was.tip };
  } catch (e) {
    return coded(e);
  }
}
