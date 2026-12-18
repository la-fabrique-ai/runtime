// Replays a task's commits in a temporary worktree of the developer's clone,
// signs them with the developer's own git configuration, and pushes
// agent/<task> to GitHub. The developer's checkout is never touched. Signing
// and pushing are two steps: signStack signs every branch of the ship in one
// run (nothing leaves the clone), pushSigned then pushes what was signed. A
// push never forces, but a rewrite (a branch the cascade rebased), of a branch
// of the ticket being shipped only, under a lease on the exact commit the last
// ship pushed: if GitHub's branch moved, it is refused.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { githubRef, shippedRef, shortRef, type TaskPlan } from "./ship-plan.ts";

// No hook runs in or around the temporary worktree: its tree is the agent's.
// A relative core.hooksPath (.githooks, husky's .husky/_) resolves inside it,
// a hook manager in .git/hooks (lefthook, pre-commit) runs what that tree
// configures, and a pre-push running the tests runs the agent's code. So every
// git command here runs without hooks, which also skips git-lfs's pre-push:
// the LFS write path is designed separately.
const gitIn = (dir: string, ...args: string[]): string[] => ["git", "-C", dir, "-c", "core.hooksPath=/dev/null", ...args];

// No git command of the replay needs the content of a Git LFS file: the
// worktree, the cherry-picks and the push keep the pointers as they are. With
// GIT_LFS_SKIP_SMUDGE=1, git-lfs fetches nothing, so a repository whose LFS
// objects are not in the clone ships all the same (recette of PR 206).
const LFS_ENV = { GIT_LFS_SKIP_SMUDGE: "1" };
const gitExec = (ctx: Context, argv: string[]) => ctx.exec(argv, { env: LFS_ENV });
const gitAttach = (ctx: Context, argv: string[]) => ctx.attach(argv, { env: LFS_ENV });

// The spec the ship commits on the top branch: `path` in the repository,
// `text` the file's whole content (the laptop holds it, from the ticket base).
export type SpecFile = { ticket: string; path: string; text: string };

// A replay that stopped, with what forge knows: `conflict` (the pick left
// unmerged files), `empty` (the pick left nothing to commit: the target
// already has the changes), or `signature` (the pick failed with changes ready
// to commit, in practice git could not sign). Said apart from the message,
// which is not read.
export class ReplayStop extends ForgeError {
  kind: "conflict" | "empty" | "signature" | "after-push";
  branch: string;
  commit: string | null;
  files: string[];
  constructor(message: string, kind: "conflict" | "empty" | "signature" | "after-push", branch: string, commit: string | null, files: string[]) {
    super(message);
    this.kind = kind;
    this.branch = branch;
    this.commit = commit;
    this.files = files;
  }
}

// Before anything is signed: replays every commit of the plans in memory
// (git merge-tree, objects only: no worktree, no ref, no signature) and says
// the first one that would conflict, with the files in conflict. The commits
// are tried as the replay will, chained on their own parent as merge base; a
// branch on a branch that is replayed in this ship goes onto its result.
// null: every replay passes (as far as a content merge shows).
export type ReplayConflict = { branch: string; commit: string; files: string[] };
export async function findReplayConflict(ctx: Context, root: string, plans: TaskPlan[]): Promise<ReplayConflict | null> {
  const results = new Map<string, string>();
  for (const plan of plans) {
    if (plan.commits.length === 0 && !plan.rewrite) continue;
    const branch = `agent/${plan.task}`;
    const lower = [...results.entries()].find(([b]) => b === plan.prBase);
    let at: string | null = lower ? lower[1] : null;
    if (at === null) {
      if (/^[0-9a-f]{40,64}$/.test(plan.onto)) at = plan.onto;
      else {
        const r = await gitExec(ctx, gitIn(root, "show-ref", "--verify", "--hash", plan.onto));
        if (r.code !== 0) return null; // The replay itself says a missing base.
        at = r.stdout.trim();
      }
    }
    for (const c of plan.commits) {
      const m = await gitExec(ctx, gitIn(root, "merge-tree", "--write-tree", "--name-only", `--merge-base=${c}^`, at, c));
      const [tree, ...rest] = m.stdout.split("\n");
      // Only an output that starts with a tree id is merge-tree's answer. An
      // older git (2.40 to 2.44, Ubuntu 24.04's 2.43 checked) refuses a tree as
      // a side with the same exit 1 and no output: that is "I do not know".
      if (!/^[0-9a-f]{40,64}$/.test(tree)) return null; // Not decidable here: the replay decides.
      if (m.code === 1) {
        const files = rest.slice(0, rest.indexOf("") < 0 ? rest.length : rest.indexOf("")).filter(Boolean);
        return { branch, commit: c, files };
      }
      if (m.code !== 0) return null;
      at = tree;
    }
    results.set(branch, at);
  }
  return null;
}

// What a signed branch of this ship is: the commit its replay ended on, in the
// clone's object store only (no ref, nothing on GitHub).
export type SignedTips = Map<string, string>;

// `ticket`: the ticket being shipped and its branches, the only ones a rewrite
// may replace. `spec`: for the top branch, the spec to commit on top of it,
// unless the file already holds that exact text.
type ReplayOpts = { sign: boolean; ticket?: { id: string; branches: string[] }; spec?: SpecFile };

// Replays and signs every plan of the ship, bottom first, before anything
// leaves the clone: the signing key is asked in one run, and a failure leaves
// GitHub as it was. A branch on one replayed in this run goes onto that one's
// signed tip, which GitHub does not have yet. The result holds a tip for each
// branch that has something to push. `spec` goes on the last plan.
export async function signStack(ctx: Context, root: string, plans: TaskPlan[], opts: ReplayOpts): Promise<SignedTips> {
  const tips: SignedTips = new Map();
  for (const [i, plan] of plans.entries()) {
    const spec = i === plans.length - 1 ? opts.spec : undefined;
    const tip = await signOne(ctx, root, plan, { ...opts, spec }, tips);
    if (tip !== null) tips.set(`agent/${plan.task}`, tip);
  }
  return tips;
}

async function signOne(ctx: Context, root: string, plan: TaskPlan, opts: ReplayOpts, tips: SignedTips): Promise<string | null> {
  const branch = `agent/${plan.task}`;
  if (plan.rewrite) {
    if (!opts.ticket) throw new ForgeError(`${branch} was rewritten by a cascade: forge ship <ticket> replaces it`);
    if (!opts.ticket.branches.includes(branch)) throw new ForgeError(`${branch} is not a branch of ${opts.ticket.id}: not forced`);
    if (plan.lease === null) throw new ForgeError(`${branch}: no lease on GitHub's branch: not forced`);
  } else if (plan.commits.length === 0 && (!opts.spec || await specUnchanged(ctx, root, plan.onto, opts.spec))) {
    return null;
  }

  // onto is a merge-base SHA or a full ref name, the latter read exactly: a
  // missing ref (origin/agent/<below> not fetched, a base gone) must not fall
  // back to a tag of that name. The branch below, signed in this run, is not
  // on GitHub yet: its signed tip is what this one goes onto.
  let start = plan.onto;
  const below = tips.get(plan.prBase);
  if (below !== undefined && plan.onto === githubRef(plan.prBase)) start = below;
  else if (!/^[0-9a-f]{40,64}$/.test(start)) {
    const r = await gitExec(ctx, gitIn(root, "show-ref", "--verify", "--hash", plan.onto));
    if (r.code !== 0) throw new ForgeError(`agent/${plan.task}: ${shortRef(plan.onto)} is not in this clone`);
    start = r.stdout.trim();
  }

  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "forge-ship-")), "wt");
  // Ctrl-C is the natural way out of a signing prompt (a terminal pinentry, a
  // touch on a hardware key): a no-op handler keeps node alive, so the signal
  // still reaches git (same process group), which exits non-zero, and the
  // abort and cleanup below run instead of leaking the worktree.
  const ignoreSigint = () => {};
  process.on("SIGINT", ignoreSigint);
  try {
    await mustSucceed("git worktree add", gitExec(ctx, gitIn(root, "worktree", "add", "--detach", tmp, start)));

    // attach, not exec: a signing key may need a terminal pinentry or a touch
    // on a hardware key, which only an inherited terminal can show.
    // --allow-empty keeps an originally empty commit; a commit that becomes
    // empty on `onto` still stops, as `empty`.
    // The advice texts tell how to continue a pick in a worktree about to be deleted.
    if (plan.commits.length > 0) {
      const code = await gitAttach(ctx, gitIn(tmp,
        "-c", "advice.mergeConflict=false", "-c", "advice.resolveConflict=false",
        "cherry-pick", "--allow-empty", ...(opts.sign ? ["-S"] : []), ...plan.commits,
      ));
      if (code !== 0) throw await stoppedAt(ctx, tmp, plan);
    }
    if (opts.spec) await commitSpec(ctx, tmp, branch, opts.spec, opts.sign);
    const head = await mustSucceed("git rev-parse", gitExec(ctx, gitIn(tmp, "rev-parse", "HEAD")));
    return head.stdout.trim();
  } finally {
    // --force only discards the temporary worktree, which may be mid cherry-pick.
    const removed = await gitExec(ctx, gitIn(root, "worktree", "remove", "--force", tmp));
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
    // Never a repository-wide prune: it would also drop the developer's other worktrees.
    if (removed.code !== 0) await gitExec(ctx, gitIn(root, "worktree", "remove", "--force", tmp));
    process.off("SIGINT", ignoreSigint);
  }
}

// Pushes the signed tip of `plan` to GitHub, under its lease when it is a
// rewrite, and records what was pushed (the lease of the next rewrite).
export async function pushSigned(
  ctx: Context, root: string, plan: TaskPlan, tip: string, opts: { ticket?: { id: string } },
): Promise<void> {
  const branch = `agent/${plan.task}`;
  // The push's output is captured to read a rejection: an SSH key's touch
  // prompt would go unseen, so this line says what is waiting. Ctrl-C is held
  // as for the signing: git and ssh get it, node stays to say what happened.
  const ignoreSigint = () => {};
  process.on("SIGINT", ignoreSigint);
  try {
    ctx.out(`Pushing ${branch}${plan.rewrite ? " (rewritten)" : ""}…`);
    const lease = plan.rewrite ? [`--force-with-lease=refs/heads/${branch}:${plan.lease}`] : [];
    const push = await gitExec(ctx, gitIn(root, "push", ...lease, "origin", `${tip}:refs/heads/${branch}`));
    if (push.code !== 0) {
      if (plan.rewrite && /\[rejected\][^\n]*\((stale info|fetch first|non-fast-forward)\)/.test(push.stderr)) {
        throw new ForgeError(`GitHub's ${branch} moved since the last ship: nothing was overwritten. ` +
          `Run forge fetch ${opts.ticket!.id} and look at it.`);
      }
      throw new ForgeError(/\[rejected\][^\n]*\((fetch first|non-fast-forward)\)/.test(push.stderr)
        ? `GitHub's ${branch} moved since the fetch: run forge ship again.`
        : `git push failed: ${push.stderr.trim() || push.stdout.trim()}`);
    }
    // The push is done: a failure here still left the branch on GitHub, and says so.
    try {
      await mustSucceed("record the ship", gitExec(ctx, gitIn(root, "update-ref", shippedRef(plan.task), tip)));
    } catch (e) {
      throw new ReplayStop(`${branch} was pushed, but this clone could not record it: ${e instanceof Error ? e.message : String(e)}`, "after-push", branch, null, []);
    }
  } finally {
    process.off("SIGINT", ignoreSigint);
  }
}

// One branch, signed then pushed: the composition of the two steps, for a
// ship of one branch.
export async function replayAndPush(ctx: Context, root: string, plan: TaskPlan, opts: ReplayOpts): Promise<"pushed" | "nothing"> {
  const tips = await signStack(ctx, root, [plan], opts);
  const tip = tips.get(`agent/${plan.task}`);
  if (tip === undefined) return "nothing";
  await pushSigned(ctx, root, plan, tip, { ...(opts.ticket ? { ticket: opts.ticket } : {}) });
  return "pushed";
}

// The spec file at `at` (a full ref or a commit) already holds `spec.text`.
async function specUnchanged(ctx: Context, root: string, at: string, spec: SpecFile): Promise<boolean> {
  const r = await gitExec(ctx, gitIn(root, "cat-file", "blob", `${at}:${spec.path}`));
  return r.code === 0 && r.stdout === spec.text;
}

// Writes the spec in the replay's worktree, by Node, never through a shell,
// then one commit of that file alone with its trailer, signed like the others.
// A folder of the path that is a file or a symbolic link in the agent's tree is
// refused: Node would write through a link, out of the worktree.
async function commitSpec(ctx: Context, tmp: string, branch: string, spec: SpecFile, sign: boolean): Promise<void> {
  const parts = spec.path.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const rel = parts.slice(0, i).join("/");
    let st: fs.Stats;
    try {
      st = fs.lstatSync(path.join(tmp, rel));
    } catch {
      break;
    }
    const last = i === parts.length;
    if (st.isSymbolicLink() || (!last && !st.isDirectory()) || (last && !st.isFile())) {
      throw new ForgeError(`${branch}: ${rel} is ${st.isSymbolicLink() ? "a symbolic link" : last ? "not a file" : "a file"} ` +
        `in the tree: the spec cannot go to ${spec.path}`);
    }
  }
  const file = path.join(tmp, spec.path);
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === spec.text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, spec.text);
  await mustSucceed("git add", gitExec(ctx, gitIn(tmp, "add", "--", spec.path)));
  const code = await gitAttach(ctx, gitIn(tmp, "commit", "--no-verify", ...(sign ? ["-S"] : []),
    "-m", `docs: spec of ${spec.ticket}`, "-m", `Forge-Spec: ${spec.ticket}`));
  if (code !== 0) throw new ReplayStop(`${branch}: the commit of the spec stopped (the signing failed?)`, "signature", branch, null, []);
}

// Names the commit the cherry-pick stopped on, then abandons the pick. A
// conflict leaves unmerged paths; a signing failure leaves none (the pick
// exits 128 and still sets CHERRY_PICK_HEAD, T-60.1), so the paths tell which
// it was. Only one of the commits being replayed is named: its subject is the
// agent's, no control character reaches the error message. The file names are
// the agent's too.
async function stoppedAt(ctx: Context, tmp: string, plan: TaskPlan): Promise<ReplayStop> {
  const head = await gitExec(ctx, gitIn(tmp, "rev-parse", "-q", "--verify", "CHERRY_PICK_HEAD"));
  let what = "a commit";
  let commit: string | null = null;
  if (head.code === 0 && plan.commits.includes(head.stdout.trim())) {
    commit = head.stdout.trim();
    const subject = await gitExec(ctx, gitIn(tmp, "log", "-1", "--format=%h %s", commit));
    if (subject.code === 0) what = printable(subject.stdout.trim());
  }
  const unmerged = await gitExec(ctx, gitIn(tmp, "diff", "--name-only", "--diff-filter=U"));
  const files = unmerged.code === 0 ? unmerged.stdout.split("\n").filter(Boolean) : [];
  // No conflict and nothing staged: the pick has nothing to commit. Staged
  // changes and no commit: git could not make it (the signature).
  const staged = files.length > 0 ? null : await gitExec(ctx, gitIn(tmp, "diff", "--cached", "--quiet"));
  await gitExec(ctx, gitIn(tmp, "cherry-pick", "--abort"));
  const branch = `agent/${plan.task}`;
  const where = `${branch}: replaying ${what} onto ${shortRef(plan.onto)}`;
  if (files.length > 0) {
    return new ReplayStop(`${where} stopped on a conflict in ${files.slice(0, 5).map(printable).join(", ")}`, "conflict", branch, commit, files);
  }
  return staged?.code === 0
    ? new ReplayStop(`${where} stopped: it becomes empty there, its changes are already in it; nothing was signed for it`, "empty", branch, commit, [])
    : new ReplayStop(`${where} stopped: git did not make the commit (the signing failed?), no conflict`, "signature", branch, commit, []);
}
