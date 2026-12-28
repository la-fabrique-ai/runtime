// `project.ci-write` : la CI d'UN dépôt, posée ou retirée (T-206.1, capacité `project.ci-write`). Le verbe passe par la fonction
// d'écriture de `forge team project-write` (`writeProject`), avec le projet tel que la config le dit et la seule `ci` changée : ni clé
// de déploiement (`deployKey` reste vrai ou faux comme lu, jamais « create » : aucune clé n'est lue ni écrite), ni dépôt, ni exécuteurs.
// Les bornes sont celles de l'hôte (`isCiCommand`, `isCiTimeout`), vérifiées ici ; le dépôt est pris dans la config, relue à chaque appel.
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { DEFAULT_CI_TIMEOUT_SECONDS, isCiCommand, isCiTimeout, type CiSetting } from "../../../shared/src/config/project-config.ts";
import { ForgeError, type Context } from "../../../shared/src/system/context.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { configPath } from "../services/config/paths.ts";
import { readProject, writeProject, type GuideProject } from "../services/project/write.ts";

type Input = { command: string; timeoutSeconds?: number | undefined };

// Une CI telle que l'écran l'envoie, ramenée à la forme de la config (le délai par défaut posé) ; hors bornes : `usage`.
function bounded(ci: Input): CiSetting {
  if (!isCiCommand(ci.command)) throw new RpcError("usage", "the command is one line of at most 1000 bytes, without a control character");
  const timeoutSeconds = ci.timeoutSeconds ?? DEFAULT_CI_TIMEOUT_SECONDS;
  if (!isCiTimeout(timeoutSeconds)) throw new RpcError("usage", "the time is a whole number of seconds from 1 to 7200");
  return { command: ci.command, timeoutSeconds };
}

// `from` n'est comparé qu'à ce que la config dit, au même délai par défaut : une valeur hors bornes ne peut pas être la CI lue.
function sameCi(from: Input | null, now: CiSetting | undefined): boolean {
  if (from === null) return now === undefined;
  return now !== undefined && from.command === now.command && (from.timeoutSeconds ?? DEFAULT_CI_TIMEOUT_SECONDS) === now.timeoutSeconds;
}

export async function writeRepositoryCi(ctx: Context, params: Params<"project.ci-write">): Promise<Result<"project.ci-write">> {
  const { repository, from } = params;
  const next = params.ci === null ? null : bounded(params.ci);
  const path = configPath();
  try {
    const current = (await readProject(ctx, path)).project;
    if (current === null || !Object.hasOwn(current.repositories, repository)) {
      throw new RpcError("not-found", `${printableText(repository)} is not a repository of the project`);
    }
    if (!sameCi(from, current.repositories[repository]!.ci ?? undefined)) {
      throw new RpcError("stale", `the CI of ${repository} changed since it was read: read it again`);
    }
    // Le projet comme la config le dit ; seule la `ci` du dépôt change, les autres dépôts la gardent (absente).
    const project: GuideProject = {
      ...current,
      repositories: Object.fromEntries(Object.entries(current.repositories).map(([n, r]) => [n, {
        repo: r.repo, deployKey: r.deployKey, base: r.base,
        ...(n === repository ? { ci: next } : {}),
      }])),
      executors: { count: current.executors.count, memory: current.executors.memory },
    };
    await writeProject(ctx, path, JSON.stringify(project));
    const written = (await readProject(ctx, path)).project?.repositories[repository]?.ci;
    return { repository, ci: written === undefined ? null : { command: written.command, timeoutSeconds: written.timeoutSeconds ?? DEFAULT_CI_TIMEOUT_SECONDS } };
  } catch (e) {
    if (e instanceof RpcError) throw e;
    if (e instanceof ForgeError) throw new RpcError("internal", e.message);
    throw e;
  }
}
