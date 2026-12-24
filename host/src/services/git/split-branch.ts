// T-154 : un commit par-dessus la pile est la branche de la sous-tâche de résolution. La mission de replacement n'écrit que sur
// la branche de sa sous-tâche (une mission, une branche) : l'hôte publie le rendu entier, puis, à la demande de l'orchestrateur
// (qui a créé la sous-tâche de résolution), sépare les N derniers commits sur la branche de celle-ci. La branche rejouée
// retrouve ses commits rejoués seuls, et le commit par-dessus a sa pull request.
//
// Frontière : seul le miroir des agents est touché, deux réfs `refs/heads/agent/<sous-tâche>` d'un même ticket, jamais un arbre de
// travail ni une autre branche. Aucun commit n'est écrit : les commits séparés sont ceux que le contrôle du rendu a jugés. Rien
// n'est séparé hors du sommet de la pile (aucune branche publiée du ticket n'est posée sur celle-ci), ni d'une plage qui n'est pas
// faite de N commits à un parent. Rejouée, la demande ne fait rien de plus quand la séparation a déjà eu lieu.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { gitIn, isSha } from "./replay.ts";
import { repoTeamMirror } from "../project/project.ts";
import { type BranchRecord, recordBranch, setBuiltOn } from "./branch-records.ts";

const GIT_MS = 20_000;
export const SPLIT_MAX_COMMITS = 100;

export type SplitQuery = {
  repository: string;
  // La branche qui porte les commits par-dessus, sa fiche (le ticket qui la tient), la branche de la sous-tâche de résolution
  // à créer, et le nombre de commits à y séparer (celui que `done` a dit).
  branch: string; record: BranchRecord; to: string; onTop: number;
  // Une autre branche publiée de ce ticket posée sur `branch` (son nom) : `branch` n'est pas le sommet.
  above: string | null;
};
export type SplitOutcome = { kept: string; tip: string; already: boolean };

export async function splitBranch(ctx: Context, q: SplitQuery): Promise<SplitOutcome> {
  const git = gitIn(ctx, repoTeamMirror(q.repository));
  const refuse = (why: string): never => { throw new ForgeError(`split ${q.branch}: ${why}`); };
  const run = async (what: string, args: string[]) => {
    const r = await git(GIT_MS, args);
    if (r.timedOut) throw new ForgeError(`split ${q.branch}: git ${what} timed out`);
    return r;
  };
  const must = async (what: string, args: string[]): Promise<string> => {
    const r = await run(what, args);
    if (r.code !== 0) throw new ForgeError(`split ${q.branch}: git ${what} failed: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    return r.stdout.trim();
  };
  const tipOf = async (ref: string): Promise<string | null> => {
    const r = await run("rev-parse", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return r.code === 0 && isSha(r.stdout.trim()) ? r.stdout.trim() : null;
  };
  if (!Number.isInteger(q.onTop) || q.onTop < 1 || q.onTop > SPLIT_MAX_COMMITS) refuse(`the number of commits on top must be 1 to ${SPLIT_MAX_COMMITS}`);
  if (q.above !== null) refuse(`${q.above} stands on it: a commit on top goes on the top of the stack`);
  const tip = await tipOf(`refs/heads/${q.branch}`);
  if (tip === null) return refuse("the branch is not in the team mirror");
  // N commits à un parent, de la pointe vers le bas : la plage est celle-là, sans commit de fusion.
  const plain = async (from: string, to: string): Promise<boolean> =>
    (await must("rev-list", ["rev-list", "--count", `${from}..${to}`])) === String(q.onTop) &&
    (await must("rev-list", ["rev-list", "--count", "--min-parents=2", `${from}..${to}`])) === "0";
  const existing = await tipOf(`refs/heads/${q.to}`);
  if (existing !== null) {
    // Rejouée : la séparation a eu lieu (la branche rejouée n'a plus ces commits, la nouvelle les porte sur elle).
    if (existing !== tip && (await plain(tip, existing))) return { kept: tip, tip: existing, already: true };
    return refuse(`${q.to} already exists and is not the commits on top of ${q.branch}`);
  }
  const kept = await tipOf(`${tip}~${q.onTop}`);
  if (kept === null || !(await plain(kept, tip))) return refuse(`the last ${q.onTop} commits are not a plain line of commits (one parent each)`);
  const zero = "0".repeat(tip.length);
  // La nouvelle branche d'abord (créée seulement si elle n'existe pas), puis la branche rejouée recule, seulement si elle est encore là où on l'a lue.
  const made = await run("update-ref", ["update-ref", `refs/heads/${q.to}`, tip, zero]);
  if (made.code !== 0) return refuse(`${q.to} could not be created: ${made.stderr.trim().split("\n")[0] || `exit code ${made.code}`}`);
  const moved = await run("update-ref", ["update-ref", `refs/heads/${q.branch}`, kept, tip]);
  if (moved.code !== 0) {
    await run("update-ref", ["update-ref", "-d", `refs/heads/${q.to}`, tip]);
    return refuse(`the branch could not be moved: ${moved.stderr.trim().split("\n")[0] || `exit code ${moved.code}`}`);
  }
  // La fiche de la nouvelle branche : posée sur la branche rejouée, à sa pointe d'aujourd'hui (jamais une base du dépôt).
  recordBranch({ branch: q.to, repository: q.repository, ticket: q.record.ticket, subtask: q.to.slice("agent/".length), base: q.branch, executor: null });
  setBuiltOn(q.repository, q.to, kept);
  return { kept, tip, already: false };
}
