// Le contrôle de l'hôte à la fin d'une mission de replacement (la-fabrique-ai/runtime, ticket T-154) : les commits que
// l'agent rend sont ceux d'avant, rejoués, et rien d'autre n'entre que des commits par-dessus.
//
// Forme : chaque commit propre de la branche d'avant est rejoué PAR LE PROGRAMME (`merge-tree`, comme `replayBranch`) sur le
// commit que l'agent a posé juste avant lui, et l'arbre de l'agent est comparé à celui du programme. Sans conflit, les deux
// arbres sont les mêmes, à l'octet près. Avec un conflit, seuls les fichiers que `merge-tree` dit en conflit peuvent
// différer : c'est la résolution. Un fichier qui diffère ailleurs, un commit perdu (hors un commit devenu vide), un commit de
// fusion, un auteur ou un message changé refusent la fin de la mission. Tout ce qui vient après le dernier commit rejoué est
// « par-dessus » : permis seulement sur le sommet de la pile du ticket.
//
// Frontière : en lecture seule dans le miroir des agents (aucune réf, aucun arbre de travail, aucun fichier extrait),
// la configuration de git de l'hôte coupée (`gitIn`), les attributs des arbres comparés ignorés (`GIT_ATTR_SOURCE` = arbre
// vide : un `merge=union` posé par un agent ne résout rien en silence). Les commits de l'agent sont des données : aucun
// message, aucun nom de branche, aucun compte rendu n'est une preuve.
//
// Ce que le contrôle ne voit pas : (1) le contenu d'une résolution, dans les fichiers en conflit : l'hôte sait qu'il est
// libre, pas qu'il est juste (c'est la relecture et la CI qui le jugent) ; (2) une branche d'avant qu'il ne peut pas rejouer
// (aucune fiche de sa base, la base plus dans son historique, plus de cent commits, un commit de fusion, un commit
// à l'en-tête inhabituel) : il rend `unchecked` avec la raison, et la fin est acceptée comme avant, sans preuve ; (3) un conflit
// de renommage dont la résolution touche d'autres chemins que ceux que `merge-tree` nomme : il le refuse, à tort peut-être ;
// (4) le contenu des commits par-dessus, que la QA et l'humain relisent dans leur propre pull request.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { gitIn, isSha, parseCommit, REPLAY_MAX_COMMITS } from "./replay.ts";
import { repoTeamMirror } from "../project/project.ts";

const GIT_MS = 20_000;
const CHECK_BUDGET_MS = 90_000;
// Au-delà, une branche rendue est refusée : aucun replacement n'en demande autant.
export const REPLACEMENT_MAX_COMMITS = 500;

export type ReplacementCheck =
  | { kind: "checked"; replayed: number; onTop: number }
  | { kind: "unchecked"; why: string };

export type ReplacementQuery = {
  repository: string; branch: string;
  // La pointe rendue par l'agent (déjà dans le miroir des agents, sous une réf d'attente), et la pointe de la base dans
  // les miroirs de l'hôte : le rendu doit en descendre.
  candidate: string; onto: string;
  // La branche d'avant : sa pointe dans le miroir des agents, et le commit de sa base sur lequel elle était posée.
  oldTip: string | null; builtOn: string | null;
  // La branche est le sommet de la pile de son ticket : seul endroit où un commit par-dessus peut entrer.
  topAllowed: boolean;
  // Une branche qui en porte une autre au-dessus (son nom), pour le dire dans le refus.
  above?: string | null;
};

const short = (sha: string) => sha.slice(0, 12);
const names = (paths: string[]) => `${paths.slice(0, 5).join(", ")}${paths.length > 5 ? `, … (${paths.length} files)` : ""}`;

export async function checkReplacement(ctx: Context, q: ReplacementQuery): Promise<ReplacementCheck> {
  if (!isSha(q.candidate) || !isSha(q.onto)) throw new ForgeError(`${q.branch}: the host could not read the tip of the branch or of its base`);
  const git = gitIn(ctx, repoTeamMirror(q.repository));
  const started = Date.now();
  const refuse = (why: string): never => { throw new ForgeError(`${q.branch}: ${why}`); };
  // Un git qui échoue ou qu'un délai coupe n'est jamais « bon » : le rendu est refusé, et se rend de nouveau.
  const must = async (what: string, args: string[], extra: Parameters<typeof git>[2] = {}): Promise<string> => {
    const left = Math.min(GIT_MS, CHECK_BUDGET_MS - (Date.now() - started));
    if (left <= 0) throw new ForgeError(`${q.branch}: the host could not check the replacement in time (${what}): report done again`);
    const r = await git(left, args, extra);
    if (r.timedOut) throw new ForgeError(`${q.branch}: the host's check of the replacement timed out (${what}): report done again`);
    if (r.code !== 0) throw new ForgeError(`${q.branch}: the host's check of the replacement failed (${what}): ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    return r.stdout;
  };
  const ok = async (args: string[]): Promise<boolean> => {
    const r = await git(GIT_MS, args);
    if (r.timedOut) throw new ForgeError(`${q.branch}: the host's check of the replacement timed out: report done again`);
    return r.code === 0;
  };
  // Les commits d'une plage, du plus ancien au plus récent, un parent chacun : `[sha, parent]`. Un commit de fusion n'entre jamais.
  const list = async (what: string, range: string[], max: number): Promise<{ sha: string; parent: string }[] | "merge" | "long"> => {
    const lines = (await must(what, ["rev-list", "--reverse", "--topo-order", "--parents", `--max-count=${max + 1}`, ...range])).split("\n").filter((l) => l !== "");
    if (lines.length > max) return "long";
    const out: { sha: string; parent: string }[] = [];
    for (const line of lines) {
      const [sha, ...parents] = line.split(" ");
      if (!isSha(sha!)) throw new ForgeError(`${q.branch}: git answered with something that is not a commit id`);
      if (parents.length !== 1 || !isSha(parents[0]!)) return "merge";
      out.push({ sha: sha!, parent: parents[0]! });
    }
    return out;
  };

  // Le rendu descend de la pointe de la base, par un seul fil de commits à un parent.
  if (!(await ok(["merge-base", "--is-ancestor", q.onto, q.candidate]))) refuse(`does not stand on the tip of its base (${short(q.onto)}): rebase it, then report done again`);
  const given = await list("rev-list of the branch", [q.candidate, "--not", q.onto], REPLACEMENT_MAX_COMMITS);
  if (given === "merge") return refuse("a merge commit entered the branch: a replacement replays commits, it never merges (rebase, do not merge)");
  if (given === "long") return refuse(`the branch has more than ${REPLACEMENT_MAX_COMMITS} commits beyond its base`);
  given.forEach((c, i) => {
    if (c.parent !== (i === 0 ? q.onto : given[i - 1]!.sha)) refuse(`${short(c.sha)} does not follow ${short(i === 0 ? q.onto : given[i - 1]!.sha)}: the branch is not one line of commits on its base`);
  });

  // La branche d'avant : ses commits propres. Ce que le programme ne sait pas rejouer, il ne le compare pas.
  const unchecked = (why: string): ReplacementCheck => ({ kind: "unchecked", why });
  if (q.oldTip === null || !isSha(q.oldTip)) return unchecked("the branch has no earlier version in the team mirror");
  if (q.builtOn === null || !isSha(q.builtOn)) return unchecked("the branch has no record of the base it was built on");
  if (!(await ok(["merge-base", "--is-ancestor", q.builtOn, q.oldTip]))) return unchecked("the earlier branch no longer holds the base it was built on");
  const before = await list("rev-list of the earlier branch", [q.oldTip, "--not", q.builtOn, q.onto], REPLAY_MAX_COMMITS);
  if (before === "merge") return unchecked("the earlier branch has a commit that is not a one-parent commit");
  if (before === "long") return unchecked(`the earlier branch has more than ${REPLAY_MAX_COMMITS} commits of its own`);
  if (before.length === 0) return unchecked("the earlier branch has no commit of its own");

  const head = async (sha: string) => {
    const c = parseCommit(await must(`reading ${short(sha)}`, ["cat-file", "commit", sha]));
    return typeof c === "object" && c !== null ? c : null;
  };
  const treeOf = async (sha: string) => (await must(`reading ${short(sha)}`, ["rev-parse", `${sha}^{tree}`])).trim();
  const emptyTree = (await must("empty tree", ["hash-object", "-t", "tree", "--stdin"], { input: "" })).trim();
  const env = { GIT_ATTR_SOURCE: emptyTree };

  // Le commit d'avant rejoué par le programme sur `onto` : l'arbre, et les fichiers en conflit (vide : sans conflit).
  const replayed = async (old: { sha: string; parent: string }, onto: string): Promise<{ tree: string; conflicts: Set<string> | null }> => {
    const left = Math.min(GIT_MS, CHECK_BUDGET_MS - (Date.now() - started));
    if (left <= 0) throw new ForgeError(`${q.branch}: the host could not check the replacement in time: report done again`);
    const r = await git(left, ["merge-tree", "--write-tree", "--name-only", "-z", "--no-messages", `--merge-base=${old.parent}`, onto, old.sha], { env });
    if (r.timedOut) throw new ForgeError(`${q.branch}: the host's check of the replacement timed out: report done again`);
    if (r.code !== 0 && r.code !== 1) throw new ForgeError(`${q.branch}: the host's check of the replacement failed (merge-tree): ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    const [tree, ...rest] = r.stdout.split("\0");
    if (!isSha(tree ?? "")) throw new ForgeError(`${q.branch}: git answered with something that is not a tree id`);
    return { tree: tree!, conflicts: r.code === 1 ? new Set(rest.filter((p) => p !== "")) : null };
  };

  let at = 0; // le prochain commit rendu à apparier
  let parent = q.onto;
  let paired = 0;
  for (const old of before) {
    const oldHead = await head(old.sha);
    if (oldHead === null) return unchecked(`${short(old.sha)} has a header that is not replayed as it is`);
    const next = at < given.length ? given[at]! : null;
    const nextHead = next === null ? null : await head(next.sha);
    const same = nextHead !== null && nextHead.author[0] === oldHead.author[0] && nextHead.message === oldHead.message;
    const program = await replayed(old, parent);
    if (!same) {
      // Un commit qui manque au rendu : permis seulement s'il est devenu vide sur ce qui le précède (ce que `git rebase` lâche).
      if (program.conflicts !== null || program.tree !== (await treeOf(parent))) {
        return refuse(`${short(old.sha)} (${JSON.stringify(oldHead.message.split("\n")[0]!.slice(0, 80))}) of the earlier branch is not in the replay: replay every commit of the sub-task, in its order`);
      }
      continue;
    }
    const got = next!;
    const gotTree = await treeOf(got.sha);
    if (gotTree !== program.tree) {
      const differing = (await must(`diff of ${short(got.sha)}`, ["diff-tree", "-r", "--name-only", "-z", "--no-renames", "--no-ext-diff", gotTree, program.tree], { env })).split("\0").filter((p) => p !== "");
      const outside = differing.filter((p) => program.conflicts === null || !program.conflicts.has(p));
      if (outside.length > 0) {
        return refuse(`${short(got.sha)} (${JSON.stringify(oldHead.message.split("\n")[0]!.slice(0, 80))}) differs from the same commit replayed by the host in ${names(outside)}` +
          `${program.conflicts === null ? ", and it had no conflict" : `, which are not among the files in conflict (${names([...program.conflicts])})`}: ` +
          "a replayed commit carries only the resolution of its conflicts; anything beyond is a new commit on top of the stack");
      }
    }
    parent = got.sha;
    at++;
    paired++;
  }
  const onTop = given.length - at;
  if (onTop > 0 && !q.topAllowed) {
    return refuse(`${onTop} commit${onTop === 1 ? "" : "s"} beyond the replayed ones, but ${q.above ?? "another sub-task"} stands on this branch: a commit on top goes on the top of the stack, ` +
      "never in the middle. Remove it, and say in the report what the move of the base asks for: the sub-task above is replayed after this one");
  }
  return { kind: "checked", replayed: paired, onTop };
}
