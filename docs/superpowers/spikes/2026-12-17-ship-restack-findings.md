# T-60.1 — why `forge ship` cannot re-ship a restacked stack

Finding only, no product code. The cause is the one in the brief.

## The trial

Real git layout (`tests/lib/git-layout.ts`): a two-branch stack `t.1` (adds `doc`) and `t.2` (edits `README`) shipped
and recorded under `refs/forge/shipped/…`; `main` then moves on GitHub (edits `README`); the team replays both
branches on the new `main` (`t.1` has the identical change, `t.2` carries the resolution). `planTask`, then the
replay `ship` does:

- `t.1`: `rewrite: false`, `commits: []` (reported as "nothing new"); GitHub's `agent/t.1` stays on the old base.
- `t.2`: `rewrite: true`, `commits: [resolution]`, `onto: refs/remotes/origin/agent/t.1` (the old base).
- `git cherry-pick <t.2 commit>` there: exit 1, `CONFLICT (content): Merge conflict in README`, `CHERRY_PICK_HEAD` set.
- The same pick onto the team's new `t.1`: clean.

## Where

- `ship-plan.ts:174-181` — the only base check of `needsRewrite` is guarded by `p.base.kind === "task"`: it compares
  the branch with the branch below. A bottom branch (`base.kind === "branch"`) skips it.
- `ship-plan.ts:182-185` — then only `git cherry <tip> <own> <limit>`: a commit-by-commit patch comparison.
  Identical patches on a new base: nothing "missing", so `false` (`:185`). `planTask` then goes to `git cherry`
  at `:141`: no commits, `rewrite: false`; `replayAndPush` returns `"nothing"` (`replay.ts:46`).
- `ship.ts:134` — `changes: plan.commits.length > 0 || plan.rewrite` is false for `t.1`, so `t.2` takes no
  "below changed" shortcut either; it is a rewrite on its own patches, and `onto = githubRef(prBase)`
  (`ship-plan.ts:128`) is the old `origin/agent/t.1`.

## How forge can tell the base moved

For a branch-based task, `git merge-base <limit> <tip>` (already computed at `ship-plan.ts:128`) is the team's base.
GitHub's branch rides the old base when that merge base is no longer an ancestor of `refs/remotes/origin/agent/<t>`
(`git merge-base --is-ancestor <teamBase> <own>` fails), or equivalently `merge-base(own, limit) !== merge-base(tip,
limit)`. A branch that did not move keeps the same merge base: untouched. For a task-based branch the existing
check (`:176-180`) already is this test, against the branch below.

## Trial merge before the questions

Yes. `git merge-tree --write-tree --name-only --merge-base=<commit>^ <onto> <commit>` writes objects only, touches
no worktree or ref, and gives exit 1, the tree id then the conflicted file names (`README`) on conflict; exit 0
and a tree when clean. Per commit, chained (the tree of the previous result as `<onto>`), it says branch, commit
and files before `confirmSigning`; the host already does this (`host/src/services/git/replay.ts:160`). The base
must be the commit's own parent, not the merge base of the branches (the wrong base reported "clean" in the first
try). The `onto` of a not-yet-pushed upper branch is the result of the one below's trial, not a ref.

## Exit code and output for "conflict, or the signing failed"

`replay.ts:77-81` runs the pick with `attach` (terminal inherited): only the exit code is seen, not the output.
- Conflict: exit 1, `CHERRY_PICK_HEAD` present, unmerged paths (`git diff --name-only --diff-filter=U` in the worktree).
- Signing failure (`gpg.program=/bin/false`): exit 128, `error: gpg failed to sign the data`, `CHERRY_PICK_HEAD`
  **also present**. The comment of `stoppedAt` (`replay.ts:151`, "without a CHERRY_PICK_HEAD (a signing failure)")
  is not true here.
So the code tells them apart (1 against 128), and unmerged paths confirm a conflict; `stoppedAt` (`:154-164`)
looks at neither. `"nothing was pushed"` (`:163`, `:43`, `:56`, `:147`) is said without knowing whether the lower
branches of the same run were already pushed (`ship.ts:150`, bottom first).

## Connector or protocol

No change needed: everything is in the laptop's clone and its git. No `forge-team ask`.
