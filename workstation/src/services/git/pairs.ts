// The one-for-one list of a delivered branch (spec T-74, point 1): which signed commit replaces which commit of the
// team, in order. Rebuilt on every delivery from what is in the clone, by position and tree, never remembered:
// the signed commits of one run are not the signed commits of the next (the date of a signature changes the id).
//
// The list is a claim of this machine: the host checks it (every signed commit in its mirror, the same trees, the
// same order and number, nothing left over) before the team's branch moves. Here the same questions are asked first,
// so that a list that cannot hold is not sent, and says why.
import { mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { githubRef, refExists, type TaskPlan } from "./ship-plan.ts";

export type PairsOutcome =
  | { kind: "pairs"; branch: string; pairs: [string, string][] }
  // Already the team's own commits (nothing signed in between): nothing to take back.
  | { kind: "aligned"; branch: string }
  | { kind: "unmatched"; branch: string; why: string };

export async function pairsOf(ctx: Context, root: string, plan: TaskPlan): Promise<PairsOutcome> {
  const branch = `agent/${plan.task}`;
  const no = (why: string): PairsOutcome => ({ kind: "unmatched", branch, why });
  const git = async (...args: string[]) => (await mustSucceed(`git ${args[0]}`, ctx.exec(["git", ...args], { cwd: root }))).stdout;
  const own = githubRef(branch);
  const signedLimit = githubRef(plan.prBase);
  if (!(await refExists(ctx, root, own))) return no("it is not on GitHub in this clone");
  if (!(await refExists(ctx, root, signedLimit))) return no(`${plan.prBase} is not on GitHub in this clone`);
  const lines = (text: string) => text.split("\n").filter((l) => l !== "").map((l) => l.split(" "));
  const team = lines(await git("rev-list", "--reverse", "--topo-order", "--parents", plan.tip, `^${plan.limit}`));
  const signed = lines(await git("rev-list", "--reverse", "--topo-order", "--parents", own, `^${signedLimit}`));
  if (team.length === 0) return no("the team's branch has no commit of its own");
  if (team.some((c) => c.length !== 2) || signed.some((c) => c.length !== 2)) return no("a commit is a merge");
  // GitHub's branch may hold more after the paired commits (forge's spec commit, a commit of someone else): never
  // paired, never taken. Fewer is not matched.
  if (signed.length < team.length) return no(`GitHub's branch has ${signed.length} commits above ${plan.prBase}, the team's ${team.length}`);
  const paired = signed.slice(0, team.length);
  const trees = async (ids: string[]) => lines(await git("log", "--no-walk=unsorted", "--format=%H %T", ...ids, "--")).map((l) => l[1]);
  const teamIds = team.map((c) => c[0]!);
  const signedIds = paired.map((c) => c[0]!);
  const [tt, st] = [await trees(teamIds), await trees(signedIds)];
  for (const [i, t] of tt.entries()) {
    if (t !== st[i]) return no(`commit ${i + 1} of ${team.length} (${teamIds[i]!.slice(0, 7)}) and GitHub's ${signedIds[i]!.slice(0, 7)} have different trees`);
  }
  if (teamIds.every((id, i) => id === signedIds[i])) return { kind: "aligned", branch };
  return { kind: "pairs", branch, pairs: teamIds.map((id, i): [string, string] => [id, signedIds[i]!]) };
}
