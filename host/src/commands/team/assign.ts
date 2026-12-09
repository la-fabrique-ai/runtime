// forge team assign <exécuteur> <sous-tâche> (hôte) : la main de l'humain, sans l'orchestrateur.
import type { Context } from "../../context.ts";
import { ForgeError, readStdin } from "../../context.ts";
import { Journal, journalPath } from "../../api/journal.ts";
import { humanAssign } from "../../api/missions.ts";
import { readBranchRecords } from "../../branch-records.ts";
import { repoOriginMirror, TEAM_USAGE, type TeamOptions } from "../../project.ts";
import type { ProjectConfig } from "../../project-config.ts";
import { validateGitRef } from "../../validate.ts";
import { handedOutSecrets } from "../api.ts";
import { EMPTY_REPO, knownBase } from "../../repo-base.ts";

// La main de l'humain sur un exécuteur (spec §6.10) : une mission `dev` de la
// sous-tâche, sa consigne lue sur stdin. Le dépôt et la base viennent des
// options, sinon de la fiche de la branche (une sous-tâche déjà confiée), sinon
// du seul dépôt du projet et de origin/main. Ni l'orchestrateur ni les tickets
// ne sont consultés ; l'hôte garde ses propres refus (un exécuteur occupé, une
// sous-tâche tenue ailleurs).
export async function assignCommand(
  ctx: Context, p: ProjectConfig, to: string | undefined, subtask: string | undefined, opts: TeamOptions,
): Promise<number> {
  if (to === undefined || subtask === undefined) throw new ForgeError(`an executor and a sub-task are required.\n${TEAM_USAGE}`);
  const record = readBranchRecords().find((r) => r.branch === `agent/${subtask}`);
  const repos = Object.keys(p.repositories);
  const repository = opts.repository ?? record?.repository ?? (repos.length === 1 ? repos[0] : undefined);
  if (repository === undefined) {
    throw new ForgeError(`the project has several repositories: say which one with --repository (${repos.join(", ")})`);
  }
  // Sans --base ni fiche : la base du dépôt (sa branche par défaut), jamais `main` d'office.
  let base = opts.base ?? record?.base;
  if (base === undefined) {
    const known = await knownBase(ctx, p, repository, repoOriginMirror(repository));
    if (known === null) throw new ForgeError(EMPTY_REPO(repository, p.repositories[repository]!.repo));
    base = `origin/${known}`;
  }
  if (opts.base !== undefined) validateGitRef(base);
  const instruction = await (opts.stdin ?? readStdin)();
  const mission = {
    kind: "dev", ticket: subtask.slice(0, Math.max(0, subtask.indexOf("."))), subtask, repository,
    branch: `agent/${subtask}`, base, instruction,
    // La main de l'humain n'envoie aucun fichier de mission.
    files: { spec: null, answers: null, split: null }, briefs: [],
  };
  await humanAssign(ctx, p, Journal.open(journalPath()), handedOutSecrets(ctx), to, mission);
  ctx.out(`Assigned ${subtask} to ${to} (${repository}, from ${base}).`);
  return 0;
}
