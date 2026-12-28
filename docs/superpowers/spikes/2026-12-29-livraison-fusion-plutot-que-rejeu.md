# Findings: delivery and restacking — "merge rather than replay"

Ticket T-219, brief `livraison-constats-fusion-plutot-que-rejeu.md` (brief 1 of
the design `livraison-et-replacement-design.md`, section 7). A findings
document, no product code: nothing of the product changes here. This is the
complete document. Sub-task 1 wrote the versions of git and points 1 to 3 (the
cascade, merging the stack into `main`, the view of a merge's resolution);
sub-task 2 adds points 4 to 7 (signed merge commits, adopting a rewritten
branch, an admitted merge, and what the design must change, with the number of
the finding for each decision).

Everything was tried on throwaway repositories, created by the script next to
this file, `2026-12-29-livraison-fusion-plutot-que-rejeu.sh` (it builds everything
from nothing in a `mktemp -d` folder, prints each command with its output and
removes the folder; the commit dates are fixed, so every run gives the same
commit ids, except those of signed commits, which carry the time of the
signing). It ran from nothing, end to end, in **28 to 42 seconds** (two runs)
(`time bash …sh`, executor below; 17 to 23 s for sections 0 to 3 alone). The
outputs quoted here come from one of those runs; ids are the ones of the run. The script switches the user's
and the system's git configuration off (`GIT_CONFIG_GLOBAL=/dev/null`,
`GIT_CONFIG_SYSTEM=/dev/null`) and never touches the project's clone. Points 1 to 3
need no key; point 4 creates a gpg key and an SSH key inside the throwaway
folder (`$W/keys`) at each run, uses them there, and removes them with the
folder: no key and no private part is in the project or in this document.
Run `ONLY_NEW=1 bash …sh` to skip sections 0 to 3.

Everything that needs GitHub (what a pull request shows, "Update branch",
`gh pr update-branch`, branch protection, GitHub's signature) is outside this
ticket: an executor has no access to GitHub; the maintainer tries it from their
machine.

**Where the trials contradict or qualify the design (read this first)**

- **Qualifies 6.7** ("fusionné", one proof; "elle tient pour une fusion
  classique, un squash et un rebase"): the proof "merging the branch into the
  base does not change the base's tree" holds in the three ways **as long as
  the base did not touch, afterwards, a line the branch changed**. After a
  squash or a rebase, a later commit of `main` on a line that branch 1 changed
  makes the trial merge **conflict** (exit 1): the proof says "not merged"
  although branch 1 was merged. After a classic merge it still says "merged"
  (ancestry). See finding 2.4.
- **Confirms 6.2** (after a squash or a rebase of the bottom branch, the branch
  above keeps the old commits and a pull request shows changes already
  merged), and confirms that a merge of `main` into the branch fixes it with no
  conflict (2.2, 2.3). It shows also that **a classic merge needs no such
  update**: the diff against `main` is already only the branch's own work.
- **Nuances 6.6** (`--remerge-diff`): the result is the same as comparing the
  commit's tree with `merge-tree --write-tree` of its parents, byte for byte
  without conflict, and up to the conflict-marker labels with a conflict. But
  `--remerge-diff` **fails silently** (error message, exit code 0, empty
  output) when the object store is not writable, and skips an octopus merge
  (a warning, no diff); `merge-tree` exits 128 in the first case, and 0/1 otherwise.
  For a program, `merge-tree` is the one to use (3.6).
- **Qualifies 6.5, the admitted merge** (finding 6.1): "second parent in
  `origin/<base>`" refuses the ordinary cascade merge before the delivery,
  because the second parent of M2 is the team's new b1, which GitHub does not
  have yet. The base to look at is the team's branch of the sub-task below.
- **Corrects the tool of 6.5 step 2** (findings 4.2, 4.3): recreating a merge
  signed is `git commit-tree -S -p <parent 1> -p <parent 2> <tree>`, with the
  recreated parents (4.4). `git cherry-pick -S -m 1` makes a one-parent commit
  (`main` is lost from its history) and without `-m` it refuses a merge (exit 128).
- **Qualifies 6.4, "ce qui est neuf"** (finding 5.2): against the team's branch,
  when the team has its own commit, the test shows that commit reversed; it
  must run against the last known tip of GitHub's branch.
- **Confirms 6.4** (adopt a rewritten branch as it is, or merge it into the
  team's: no conflict for a plain replay, the result descends from GitHub's
  branch, 5.1 and 5.2). No trial contradicts the design.
- Nothing in points 1 to 3 contradicts 6.1 (never rewrite a commit) or the
  cascade of 6.2/6.3: merges keep every id, and a second update stays simple.

## Quick reading

| Question | What is true | Status |
|---|---|---|
| 1. The cascade `main → 1 → 2 → 3` by merges | Without conflict: three merge commits, no original id changes, `git diff main...<branch>` is the same before and after for the three branches. Conflict in 1: it is resolved in 1's merge commit, and 2 and 3 then merge without conflict. Conflict in 3 only: the first two merges are clean and the conflict appears on the last one. Two updates in a row: six merge commits (two per branch), the second stays simple, also after a first update that had a conflict. A cascade run again with nothing new creates nothing | Answered (section 1) |
| 2. The stack into `main` by merge, squash, rebase | After any of the three: branch 2 is neither in conflict with `main` (same trial-merge tree in the three cases) nor "up to date". After a classic merge, `git diff main...<2>` shows only 2's work; after a squash or a rebase it shows 1's work too (changes already merged), until `main` is merged into 2 (no conflict in the three cases), after which only 2's work shows. The "already merged" proof says merged in the three cases, and says **not merged after a squash or a rebase when `main` later changes a line branch 1 changed** | Answered (section 2) |
| 3. The view of a merge's resolution | On four merges, `git show --remerge-diff` and "tree of the commit against `git merge-tree --write-tree` of its parents" give the same files and the same diff (empty without conflict; the resolved lines; the extra change; both). With a conflict the two differ only in the marker labels and one header line. `merge-tree` is the one for a program (exit code 0/1, stable lines, `-z`); `--remerge-diff` returns exit 0 with an error and no output when objects cannot be written. The conflicted files of a merge are listed after the fact by `git merge-tree --write-tree --name-only --no-messages -z <p1> <p2>` | Answered (section 3) |
| 4. A signed merge commit | `git cherry-pick -S -m 1` gives a signed **one-parent** commit with the same tree (`main` is not in its history); without `-m` it refuses a merge (exit 128). `git commit-tree -S -p <p1> -p <p2> <tree>` gives a signed **merge**, same tree, author, date and message, with gpg and with SSH. The cascade recreated bottom up on recreated parents works (M2's second parent is the new M1). Signatures: 6 for a first delivery, 3 for one update of a stack of three, 4 with a fix, 6 after two updates | Answered (section 4) |
| 5. Adopting a rewritten branch | Team with nothing new: take it as it is, merge it into b2: no conflict, both old and new commits in b2's history, the merge's resolution is empty. Team with one more commit: merging GitHub's branch: no conflict, the result descends from it. "What is new": equal when the rebase is plain (against the last GitHub tip), exactly the edited line when the rebase changed one; against the team's own branch it shows the team's commit reversed | Answered (section 5) |
| 6. An admitted merge | `rev-list --parents -n1 M \| wc -w` (parents) and `merge-base --is-ancestor M^2 <base>` (exit 0 admits; 1 and 128 refuse), about 7 ms each. Refused: another branch, an octopus, a parent in no base, `main`'s newest commit not taken by the base. Against GitHub's `origin/<base>` the ordinary cascade merge is refused | Answered (section 6) |
| 7. What the design must change | A table of 6.1 to 6.8 with the finding of each | Answered (section 7) |

## 0. Versions of git

What was done: read the version in the executor, what the `agent-base` image
installs, and which version the other targets would get.

What was seen:

```
$ git --version
git version 2.53.0
$ grep -E 'PRETTY_NAME' /etc/os-release
PRETTY_NAME="Ubuntu 26.04.1 LTS"
$ apt-cache policy git | sed -n 1,3p
git:
  Installed: 1:2.53.0-1ubuntu1.2
  Candidate: 1:2.53.0-1ubuntu1.2
```

- **The executor of this trial** is a VM (Ubuntu 26.04.1, git 2.53.0 from the
  distribution's package, `1:2.53.0-1ubuntu1.2`).
- **The `agent-base` image** takes no version of git by itself: the role
  `host/ansible/roles/forge_image/tasks/base.yml` installs the distribution's
  `git` package (no version pinned) on the source image
  `images:ubuntu/26.04` (`SOURCE_IMAGE` in
  `host/src/commands/runtime/image-build.ts:37`):

  ```
  $ grep -n -B1 -A3 'Install the base packages' host/ansible/roles/forge_image/tasks/base.yml | head -8
  12:- name: Install the base packages
  13-  ansible.builtin.apt:
  14-    name:
  15-      - git
  $ grep -rn 'SOURCE_IMAGE = ' host/src/commands/runtime/image-build.ts
  37:export const SOURCE_IMAGE = "images:ubuntu/26.04";
  ```

  So an executor, container or VM, gets the git of the Ubuntu 26.04 archive
  **at the time the image is built**: 2.53.0 today. **Not tried**: a container
  executor (a container needs Incus, and an executor must not initialise it,
  see the instructions), so the version in `agent-base` was read from the files
  that build it, not from a running image.
- **The host**: `host/ansible/roles/base/defaults/main.yml:7` installs the
  distribution's `git` and `host/ansible/lima/forge.yaml:14` uses the
  `ubuntu-26.04` template (local mode). The distribution of a *remote* host is
  not constrained by what was read here and was not checked: a host on another
  distribution may have another git. **Not tried**: a real host.
- **The minimum version** of `git show --remerge-diff` and of
  `git merge-tree --write-tree` was **not measured**: only 2.53.0 was
  available, and no older git could be installed in this trial. Both work in
  2.53.0 (sections 2 and 3). The question matters only for a host or an
  executor with an older git than the one the repository's playbook installs.

What it changes for the design: nothing to change on 2.53.0; the design should
state that the commands used (`merge-tree --write-tree`, `--remerge-diff`) are
checked by a capability or a version test at the host if a host on another
distribution is allowed, since the minimum was not measured here.

## 1. The cascade `main → 1 → 2 → 3` by merges

What was done: a stack of three branches (`b1` from `main`, `b2` from `b1`, `b3`
from `b2`), two commits each, each branch changing its own file (`f1.txt`,
`f2.txt`, `f3.txt`); then `main` moves, and the cascade is `git merge main` in
`b1`, `git merge b1` in `b2`, `git merge b2` in `b3`. `b1` and `main` are
named `1` and `main` in the brief. Four scenarios, one repository each
(`c1`–`c5`). `git rev-list main..b3` is saved before to check, by id, that the
six original commits stay.

### 1.1 Without conflict

`main` changes `m.txt`; nothing else touches it.

```
before: main=c27eed6 b1=bff43c7 b2=50d3f98 b3=caff6a3
git checkout b1 && git merge main : clean (8449d13)
git checkout b2 && git merge b1 : clean (fd00af6)
git checkout b3 && git merge b2 : clean (1dd74f5)
after:  main=c27eed6 b1=8449d13 b2=fd00af6 b3=1dd74f5
```

```
$ git rev-list --merges --format=%s main..b3 | grep -v '^commit'
Merge branch 'b2' into b3
Merge branch 'b1' into b2
Merge branch 'main' into b1
```

- **Identifiers**: no id of an original commit changed. Each branch holds the
  original commits that were its own and the ones below
  (`b1 holds 2 of the 6 original commits (by id)`, `b2 … 4 of the 6`,
  `b3 … 6 of the 6`), tested with `git merge-base --is-ancestor <id> <branch>`.
- **Merge commits**: three, one per branch.
- **`git diff --stat main...<branch>`** (what a pull request against `main`
  shows), before and after, is the same:

  ```
  main...b1   f1.txt                    2 insertions, 2 deletions
  main...b2   f1.txt, f2.txt            4 insertions, 4 deletions
  main...b3   f1.txt, f2.txt, f3.txt    6 insertions, 6 deletions
  ```

  Before the cascade (a fresh stack, `main` moved, nothing merged):
  `git rev-list --left-right --count main...b2` is `1	4` (one commit
  behind, four ahead) and `git diff --stat main...b2` is the table above.
  `main...b2` includes the work of `b1`: it is the stack's own diff, not 2's alone,
  as long as `b1` is not in `main`.

### 1.2 Conflict in 1 only

`main` changes `f1.txt` line 2, a line `b1` changed too.

```
git checkout b1 && git merge main : CONFLICT in f1.txt
the cascade stopped on: b1
$ git status --short
UU f1.txt
```

Resolved by hand in `b1` and committed as the merge commit (`git commit
--no-edit`), then the cascade goes on:

```
b1 resolved: a103d6d Merge branch 'main' into b1
git checkout b2 && git merge b1 : clean (dd7df82)
git checkout b3 && git merge b2 : clean (8a906dd)
$ git rev-list --merges --count main..b3
3
```

- The conflict is met, and resolved, **in `b1` only**; `b2` and `b3` merge
  without conflict afterwards (they take `b1`'s resolution with the merge).
- Original ids: all six kept (same counts as 1.1).
- `git diff --stat main...b1` after: `f1.txt | 4 ++--` (`b1`'s two changed
  lines, one of them now the resolved line), `main...b2` and `main...b3` as in
  1.1.
- The resolution is visible in `b1`'s merge commit and not in `b2`'s:

  ```
  $ git show --remerge-diff --format=%s b1 | head -20
  Merge branch 'main' into b1

  diff --git a/f1.txt b/f1.txt
  remerge CONFLICT (content): Merge conflict in f1.txt
  index 5805ef0..346a03e 100644
  --- a/f1.txt
  +++ b/f1.txt
  @@ -1,9 +1,5 @@
   f1 line 1
  -<<<<<<< bff43c7 (b1: second)
  -f1 line 2 by b1
  -=======
  -f1 line 2 by main
  ->>>>>>> 7146fa5 (main: change f1 line 2)
  +f1 line 2 resolved
   f1 line 3
   f1 line 4 by b1
  $ git show --remerge-diff --format=%s b2 | head -20
  Merge branch 'b1' into b2
  ```

### 1.3 Conflict in 3 only

`main` changes `f3.txt` line 2; only `b3` changes `f3.txt`.

```
git checkout b1 && git merge main : clean (8b7c7a6)
git checkout b2 && git merge b1 : clean (d599332)
git checkout b3 && git merge b2 : CONFLICT in f3.txt
the cascade stopped on: b3
```

Resolved in `b3` (merge commit `e3178c2`).

- The two first merges are clean, the conflict shows only at the last step,
  although `main`'s change entered the stack at the bottom: the file the
  conflict is in belongs to `b3` only.
- After the resolution: three merge commits, six original ids kept,
  `main...b1` and `main...b2` unchanged, `main...b3` shows `f3.txt | 4 ++--`.
- **Where the conflict is resolved** is where the file is the branch's, not
  where `main` entered: an agent for this conflict works on `b3` only, as the
  design's 6.3 says ("la seule branche qui bloque").

### 1.4 Two updates in a row

`main` changes `m.txt` (first change), the cascade runs; `main` changes
`m.txt` again (another line), the cascade runs again.

```
after the first update:  main=950529a b1=3c985b1 b2=34fc561 b3=3e16697
$ git rev-list --merges --count main..b3
3
after the second update: main=75ce689 b1=4fee756 b2=9e1f271 b3=11c6132
$ git rev-list --merges --count main..b3
6
$ git rev-list --merges --count main..b1; git rev-list --merges --count b1..b2; git rev-list --merges --count b2..b3
2
2
2
```

- **Merge commits**: three per update, six in all, two per branch. Each
  update adds one merge commit per branch, and the history of the top branch
  grows by `3 × the number of updates`.
- **The second update stays simple**: no conflict, the three merges clean, no
  original id changed (six of six), the three `git diff --stat main...<branch>`
  unchanged from 1.1.
- A third cascade with `main` unchanged creates nothing:
  `main=75ce689 b1=4fee756 b2=9e1f271 b3=11c6132` before and after.
- **After a first update that had a conflict** (scenario of 1.2, then
  `main` changes `m.txt`, `c5`): the second update is clean in the three
  merges and gives six merge commits in all:

  ```
  git checkout b1 && git merge main : CONFLICT in f1.txt     (first update, resolved)
  git checkout b1 && git merge main : clean (486d45a)        (second update)
  git checkout b2 && git merge b1 : clean (c8d896e)
  git checkout b3 && git merge b2 : clean (bf97143)
  $ git rev-list --merges --count main..b3
  6
  ```

What it changes for the design (6.1, 6.2, 6.3):

- 6.1/6.2 are **confirmed**: the cascade never changes an original id and
  needs no force; "suivre une base, c'est la fusionner" gives, per update, one
  merge commit per branch of the stack, without a conflict unless the same
  lines are changed.
- 6.3 is **confirmed and made precise**: a conflict is met on the branch that
  owns the file, which is not always the bottom one (1.3: only the top), and
  the merges below and above it stay clean, so one agent on one branch is
  enough in these two cases. The design should say that a conflict can appear
  at any step of the cascade and that the cascade **stops there**; the programme
  must be able to resume it from the step after the resolution (what was done
  in 1.2: `b2` then `b3` merged without a conflict).
- Growth: `3 × updates` merge commits for a stack of three. The design (6.9)
  may want a limit or a note on a ticket that waits long on a moving `main`.

## 2. Merging branch 1 into `main`, three ways

What was done: one updated stack (the stack of 1.1, `main` merged all the way
up), copied three times, one `main` per try. `b1` landed on `main` by:
a classic merge (`git merge --no-ff b1`), a squash (`git merge --squash b1`
then a commit), a rebase (`git rebase main` on a copy of `b1`, which drops the
merge commits and replays the six non-merge commits, then `git merge
--ff-only` — this is what GitHub's "Rebase and merge" does, simulated here
with git itself; GitHub's own button was not tried).

`main` after each way:

```
classic merge                     squash                          rebase
*   06827cd Merge b1              * 76a88ae b1 (squashed)         * a519d20 b1: second
|\                                * c27eed6 main: change m.txt    * 51ea203 b1: first
| *   8449d13 (b1) Merge main …   * 029a6a1 main: initial         * c27eed6 main: change m.txt
…                                                                  * 029a6a1 main: initial
```

### 2.1 Is branch 2 up to date, behind, in conflict?

| | classic merge | squash | rebase |
|---|---|---|---|
| `git merge-base --is-ancestor b1 main` | yes | no | no |
| `git merge-base --is-ancestor main b2` | no | no | no |
| `git rev-list --left-right --count main...b2` | `1	3` | `1	6` | `2	6` |
| `git merge-tree --write-tree --name-only main b2` | exit 0, tree `9f0d4b4` | exit 0, same tree | exit 0, same tree |

So in none of the three is 2 "up to date" (`main` is not in it), 2 is
**behind** in all three (by one, one and two commits), and **none is in
conflict**: the trial merge of `main` and `b2` is clean, and **gives the same
tree** (`9f0d4b4ec7def6086a1bd2e2d4da365b8c15e579`) whichever way `b1` landed:
the content is the same, only the history differs.

### 2.2 What `git diff main...b2` shows

```
classic merge:                   squash / rebase:
$ git diff --stat main...b2      $ git diff --stat main...b2
 f2.txt | 4 ++--                  f1.txt | 4 ++--
 1 file changed                   f2.txt | 4 ++--
                                  2 files changed
$ git log --oneline main..b2     $ git log --oneline main..b2  (squash)
fd00af6 Merge branch 'b1' into b2   fd00af6 Merge branch 'b1' into b2
50d3f98 b2: second               50d3f98 b2: second
ca23ba8 b2: first                8449d13 Merge branch 'main' into b1
                                  ca23ba8 b2: first
                                  bff43c7 b1: second
                                  b6dee9f b1: first
```

- After a **classic merge**, the diff against `main` is **only 2's work**
  (`f2.txt`): `b1`'s commits are in `main`, git excludes them.
- After a **squash** or a **rebase**, `main...b2` shows `f1.txt` as well: **the
  changes of `b1`, already in `main`, show up in 2's diff**, and `main..b2`
  lists `b1`'s old commits. This is the situation 6.2 describes.

### 2.3 Merging `main` into 2

```
merge main into b2: clean (de2b16e)   classic merge
merge main into b2: clean (26f2305)   squash
merge main into b2: clean (34c65fc)   rebase
$ git diff --stat main...b2      (the three)
 f2.txt | 4 ++--
 1 file changed, 2 insertions(+), 2 deletions(-)
```

- The merge is **clean in the three cases**, including after a squash and a
  rebase (both sides made the same change to `f1.txt`, and the merge ends
  without conflict).
- The diff against `main` is then **only 2's work** in the three cases.
- The history of `b2` still lists `b1`'s old commits after a squash or a
  rebase (`git log --oneline main..b2` has seven lines for the squash: 2's
  two commits and its merge of `b1`, `b1`'s two commits and its merge of
  `main`, and the new merge), but they no longer show in the diff. One merge
  commit was added to 2.

### 2.4 The proof "merging the branch into `main` does not change `main`'s tree"

The test: `T=$(git merge-tree --write-tree main b1 | head -1)`, compared with
`git rev-parse main^{tree}`; and the exit code of `merge-tree` (0 clean, 1
conflict). First with `main` as it stands after landing `b1`, then after one
more commit on `main` (three variants, each on a branch of `main`).

| | classic merge | squash | rebase |
|---|---|---|---|
| `main` as landed | merged (exit 0, tree unchanged) | merged | merged |
| later commit on another line of `f1.txt` | merged | merged | merged |
| later commit on a file `b1` did not touch (`m.txt`) | merged | merged | merged |
| **later commit on a line `b1` changed** (`f1.txt` line 4) | merged (b1 is an ancestor) | **exit 1: not merged** | **exit 1: not merged** |

```
(squash, rebase)  main later changes a line that b1 itself changed (f1 line 4)
$ T=$(git merge-tree --write-tree after_b b1 | head -1); rc=$(git merge-tree --write-tree after_b b1 >/dev/null; echo $?); …
merge-tree exit: 1
NOT merged
b1 is not an ancestor
(classic merge)
merge-tree exit: 0
tree unchanged -> merged
b1 is an ancestor
```

- The proof says "merged" in the three cases when `main` has not moved on the
  lines of the branch, and when it moved on other lines or other files.
- When `main` later changes a line the branch changed, the proof says
  **"not merged" after a squash or a rebase**, because the trial merge of the
  branch finds that `main` and the branch disagree on that line (a conflict,
  `merge-tree` exit 1). After a classic merge the branch is an ancestor of
  `main`, and the proof says merged by ancestry (the design's "ou qu'elle y
  est déjà par ses identifiants").
- Not tried: `main` later **reverting** the whole branch (the test would say
  "not merged" too, correctly or not depending on what is wanted); several
  later commits; a branch landed after it had grown past the squashed state.

What it changes for the design (6.2, 6.7):

- **6.2 confirmed**: after a squash or rebase of 1, 2's diff against `main`
  shows 1's changes again (2.2) and merging `main` into 2 clears it with no
  conflict (2.3), also because git does not conflict on the identical changes.
  The condition "the programme merges `main` into the branch above when the
  one below was squashed or rebased" is tried and works in this scenario. It
  is **not needed after a classic merge** (2.2: the diff is already only 2's
  work), so the trigger can be "the branch below is in `main` but not as
  an ancestor", which is the same as the 6.7 proof.
- **6.7 qualified** (see the head of the document): the single proof needs a
  second branch for the case the trial merge conflicts. Two points to put in
  the design, without choosing between them here: a squash or a rebase of 1
  followed by an edit of the same lines on `main` makes the proof say "not
  merged" for a branch that GitHub shows as merged; the state GitHub gives to
  the pull request (6.7 says it triggers the proof and does not replace it)
  is what could say it. The design should say what the programme does in that
  case (leave the ticket open with a signalled problem, or accept the pull
  request's state).

## 3. The view of a merge's resolution

What was done: four merges of a branch `y` into a branch `x` made from the same
base (files `f1.txt`, `f2.txt`, `f3.txt`, `e.txt`), one repository each (`v1`
to `v4`). For each, the resolution is looked at in two ways:
**A.** `git show --remerge-diff --format= <merge>`;
**B.** `T=$(git merge-tree --write-tree --no-messages <p1> <p2> | head -1)`,
then `git diff $T <merge>^{tree}`. Then A and B are compared
(`diff <(A) <(B)`, with the `index` lines left out since they carry ids).

### 3.1 Four cases (merges `v1` to `v4`)

**Case 1: Without conflict (x changes `f1.txt`, y changes `f2.txt`): expected,
nothing.**

```
$ git show --remerge-diff --format= --name-only HEAD; echo "exit: $?"
exit: 0
$ git merge-tree --write-tree --no-messages <p1> <p2>; echo "merge-tree exit: $?"
08b1f97a12047d862ac908fe2478a2b54125480c
merge-tree exit: 0
$ git diff --name-only $T HEAD^{tree}; echo "diff exit: $?"
diff exit: 0
same list of files / same diff
```

Both give nothing, exit 0. For contrast, `git diff --stat HEAD^1 HEAD` (against
the first parent) shows `f2.txt | 2 +-`: the work of the other side.

**Case 2: A conflict resolved by hand (both change `f1.txt` line 5): the resolved
lines.**

```
$ git show --remerge-diff --format= HEAD | sed 's/^index .*/index <ids>/'
diff --git a/f1.txt b/f1.txt
remerge CONFLICT (content): Merge conflict in f1.txt
index <ids>
--- a/f1.txt
+++ b/f1.txt
@@ -2,11 +2,7 @@ f1 line 1
 f1 line 2
 f1 line 3
 f1 line 4
-<<<<<<< 963f4a4 (x: f1)
-f1 line 5 by x
-=======
-f1 line 5 by y
->>>>>>> 50f6436 (y: f1)
+f1 line 5 resolved
 f1 line 6
```

The resolution is the replacement of the conflict block, markers included, by
the resolved line: that is what git considers "the automatic merge" (with the
conflict markers) against what was committed.

**Case 3: Without conflict, one more file changed by hand in the merge (a line of
`e.txt` and a new file `new.txt`): that change.**

```
$ git show --remerge-diff --format= --name-only HEAD
e.txt
new.txt
```

and the diff shows `-e line 3` / `+e line 3 changed in the merge`, then
`new.txt` as a new file. Same list and same diff on the tree comparison.

**Case 4: A conflict, and a file outside the conflict changed too (`f3.txt` line
7): both.**

```
$ git show --remerge-diff --format= --name-only HEAD
f1.txt
f3.txt
```

the conflict block of `f1.txt` as in case 2, and `-f3 line 7` / `+f3 line 7
changed in the merge`. The extra file is listed with the resolved one: **a
check "the resolution touches only the files in conflict" is the list
`--name-only` minus the conflicted files** (section 3.4).

### 3.2 Are the two ways the same?

| | no conflict (cases 1, 3) | with a conflict (cases 2, 4) |
|---|---|---|
| list of files | same | same |
| diff, without the `index` lines | **same, byte for byte** | differs in 3 places |

The three places, on cases 2 and 4:

```
2d1
< remerge CONFLICT (content): Merge conflict in f1.txt
9c8
< -<<<<<<< 963f4a4 (x: f1)
> -<<<<<<< 963f4a47de73f50349e34537a526fb3f87445dcb
…
< ->>>>>>> 50f6436 (y: f1)
> ->>>>>>> 50f6436a791927ad293afd23c11298e10a268c4d
```

`--remerge-diff` adds a `remerge CONFLICT (content): …` line (a program can
read the kind of conflict there) and labels the markers with a short id and the
subject (`963f4a4 (x: f1)`); the tree comparison labels them with the full id
of the parent. The lines of the resolution are the same.

### 3.3 Which way suits a program

A program wants a result it can test (an exit code), stable lines, and no need
to parse a patch for the files.

| | `git show --remerge-diff` | `git merge-tree --write-tree <p1> <p2>` + `git diff` |
|---|---|---|
| exit code | 0 in all four cases (with or without conflict) | 0 clean, 1 conflict, 128 on a failure |
| files | `--name-only` | `git diff --name-only $T $M^{tree}` |
| when objects cannot be written | **prints `error: unable to create temporary object directory`, exits 0, no output** | `error: insufficient permission for adding an object to repository database`, `fatal: failure to merge`, **exit 128** |
| octopus merge (3 parents, `git rev-list --parents -1 oct \| wc -w` is 4) | `diff: warning: Skipping remerge-diff for octopus merges.`, no diff, **exit 0** | takes two commits: not a merge of three |
| labels | short id + subject, `remerge CONFLICT` line | the parent's full id |
| writes objects | needs a temporary object directory (its error message), nothing kept | **writes the merged tree and the blobs with markers** into the object store (`git count-objects`: 20 → 22 objects after one call on the conflict case) |

```
$ cd <read-only copy> && git merge-tree --write-tree HEAD^1 HEAD^2 | head -1; echo "exit: ${PIPESTATUS[0]}"
error: insufficient permission for adding an object to repository database .git/objects
fatal: failure to merge
exit: 128
$ cd <read-only copy> && git show --remerge-diff --format= --name-only HEAD; echo "exit: $?"
error: unable to create temporary object directory
exit: 0
```

- **For a program: `git merge-tree --write-tree` for the exit code and the
  tree, and `git diff` of the two trees for the files and the lines.** It
  tells a conflict (exit 1) from a clean merge (0) from a failure (128); on a
  failure `--remerge-diff` looks like an empty resolution (a program that
  reads "no output, exit 0" would take a **failed** check for a **clean**
  merge, which is the worse mistake for a "résolution vide, pas de QA"
  decision of 6.6).
- **For a human** (the QA, the "Revue" tab, the tour): `--remerge-diff`, whose
  `remerge CONFLICT` line and short labels read better.
- The cost: `merge-tree` writes objects (a few, loose). Run on the host's
  mirror it needs a writable object store; the repository of the project
  has one (see the cost in 3.5).

### 3.4 Listing the conflicted files of a merge after the fact

```
$ git merge-tree --write-tree --name-only <p1> <p2>; echo "exit: $?"
476b0d6ef7aa336030442cd64f010f162c499ad9
f1.txt

Auto-merging f1.txt
CONFLICT (content): Merge conflict in f1.txt
exit: 1
$ git merge-tree --write-tree --name-only --no-messages <p1> <p2>; echo "exit: $?"
476b0d6ef7aa336030442cd64f010f162c499ad9
f1.txt
exit: 1
$ git merge-tree --write-tree --name-only --no-messages -z <p1> <p2> | tr '\0' '|'
476b0d6ef7aa336030442cd64f010f162c499ad9|f1.txt|
$ git merge-tree --write-tree --name-only <p1> <p2>      (a clean merge, case 1)
08b1f97a12047d862ac908fe2478a2b54125480c
exit: 0
```

- With `--name-only --no-messages` the output is the tree id, then **one
  conflicted path per line** (no stage lines), exit 1; clean: the tree id alone,
  exit 0. With `-z` the entries end with NUL, safe for a file name with a
  newline. Without `--name-only` the entries are `mode oid stage<TAB>path`
  lines (three per conflicted file, stages 1, 2 and 3).
- So **"the resolution touches only the files in conflict"** (6.6) is: the
  list of `git diff --name-only $T $M^{tree}` must be contained in the list
  of `merge-tree --name-only --no-messages` (case 4 gives `f1.txt`, `f3.txt`
  against the conflicted `f1.txt`: `f3.txt` is the extra file).

### 3.5 Cost on a repository of the size of the project

A bare clone of the project's repository made in the script (the figures move with the repository and the timings with the machine; another run gave 4 226 commits, 1 905 files and 5 ms for both): 4 225 commits, 1
903 files at `HEAD`, 586 merge commits. The last merge commit of `main` (11
files changed against its first parent, 325 insertions):

```
$ time (git show --remerge-diff --format= --name-only <merge> | wc -l)
0                         real 0m0.013s
$ time (git merge-tree --write-tree --name-only --no-messages <merge>^1 <merge>^2 | wc -l)
1                         real 0m0.009s
```

Both are a few milliseconds there; this merge (a GitHub pull request merge)
has an **empty** resolution in both ways (`0` file listed, the tree line only). A merge with a large conflict was not tried at this size.

### 3.6 What it changes for the design (6.6)

- **6.6 confirmed**: "ce qu'on relit d'un commit de fusion, c'est sa
  résolution" works as designed; without a conflict it is empty
  (case 1), with a conflict it is the resolved lines (case 2), a change outside the
  conflict is seen (cases 3, 4).
- **Nuance**: the programme should not use `--remerge-diff` to decide "résolution
  vide, pas de QA" (a failed run looks empty, with exit 0); it should use
  `merge-tree --write-tree` and the comparison of trees: **empty resolution =
  the tree of the commit is the tree `merge-tree` gave, with exit 0**
  (`git rev-parse $M^{tree}` equal to the first line, no need to diff). This is
  one comparison of two ids and no text to read.
- **The check "only the conflicted files"** of an agent's merge is the list of
  section 3.4 against `git diff --name-only $T $M^{tree}`.
- **The view for people** may keep `--remerge-diff` (read-only display;
  accept that a failure prints an error on stderr and nothing on stdout, and
  check stderr).
- **An octopus merge** is outside this view: `--remerge-diff` skips it with a
  warning and exit 0, and `merge-tree` takes two sides. The design's rule of 6.5 (a merge is
  accepted with a second parent in the declared base) says "second parent":
  a merge with more than two parents should be refused, which point 6 will
  look at.
- **Minimum git**: not measured (section 0).

## 4. Recreating a signed merge commit

What was done: with a gpg key (ed25519, GnuPG 2.4.8) and an SSH key (ed25519,
OpenSSH 10.2) created by the script in the throwaway folder (`$W/keys`, never
in the project, removed with the folder; only fingerprints are printed, and
none is quoted here), a stack of three is "delivered" (its six commits signed,
`origin/b1..b3` set to the signed tips, the team's branches moved onto them,
as the host does after a delivery, 6.5 step 4). Then `main` moves and the team
cascades by plain merges (M1 = `main` into b1, M2 = b1 into b2, M3 = b2 into
b3), not signed. The question: how are M1, M2, M3 recreated signed for the
relivery. Everything below ran twice, once with each key; the lines quoted are
the gpg ones, and the SSH ones say the same (the script prints both). The ids
of **signed** commits change from one run to the next (the signature carries
the time of the signing); the ids of the other commits do not.

### 4.1 The first delivery signs one commit per commit

```
$ git cherry-pick --allow-empty -S $(git rev-list --reverse main..b3) >/dev/null && git log --format=%G? main..HEAD | sort | uniq -c
    6 G
$ git log --format='%h %G? %s' main..origin/b3
    47ca6a9 G b3: second
    5db1759 G b3: first
    f22296e G b2: second
    ...
```

Six commits, six signatures, with the command line `signStack` builds today.
After the cascade the team has three more commits, none signed:

```
$ git log --format='%h %G? %p | %s' origin/b3..b3 --not origin/main
    80330e2 N 47ca6a9 3c07582 | Merge branch 'b2' into b3
    3c07582 N f22296e 02cfd00 | Merge branch 'b1' into b2
    02cfd00 N 3ae2ee8 d3d5acd | Merge branch 'main' into b1
```

### 4.2 `git cherry-pick -S -m 1` of a merge commit: not a merge any more

```
$ git cherry-pick -S -m 1 02cfd00…       # HEAD detached on origin/b1, the first parent of the merge
    [detached HEAD 57a4308] Merge branch 'main' into b1
$ git cat-file -p HEAD | grep -c '^parent'
    parents of the result: 1
    G signature, subject: Merge branch 'main' into b1
    same tree as the merge commit
    main is NOT an ancestor of the result: main's new commit is not in its history
```

With `-m 1` git replays the merge **as a simple commit**: one parent, signed,
**the same tree** as the merge, but `main`'s new commit is not in its history
any more. Pushed, it would carry the content of `main` while its history says that
`main`'s new commit was never merged (what GitHub would show of it was not
tried). It is not the recreation of a merge. Without `-m`:

```
$ git cherry-pick --allow-empty -S 02cfd00…; echo "exit: $?"
    error: commit 02cfd00… is a merge but no -m option was given.
    fatal: cherry-pick failed
    exit: 128
$ git cherry-pick --allow-empty -S $(git rev-list --reverse origin/b3..b3 --not origin/main) 2>&1 | head -3
    error: commit 02cfd00… is a merge but no -m option was given.
```

So `signStack` as written (`workstation/src/services/git/replay.ts`, read only)
fails with exit 128 on a list of commits that holds a merge.

### 4.3 `git commit-tree -S -p <first, signed> -p <second> <tree>`: a signed merge, same tree

```
$ git commit-tree -S -p $M1^1 -p $M1^2 -m "$(git log -1 --format=%B $M1)" $M1^{tree}     # author date kept
$ git log -1 --format='parents: %p%nsignature: %G? (%GS)%nsubject: %s' 2768dd0…
    parents: 3ae2ee8 d3d5acd
    signature: G (spike <spike@example.invalid>)
    subject: Merge branch 'main' into b1
    same tree as the unsigned merge
    ids: unsigned merge 02cfd00, recreated 2768dd0 (they differ: the signature is part of the commit)
    same two parents, same order
    gpgsig -----BEGIN PGP SIGNATURE-----
    lines of the resolution of the recreated merge: 0
```

It is a real merge commit (two parents), signed, with the **same tree**, same
author, same date and same message; only its id changes. The last line is
`git show --remerge-diff` of the recreated merge: empty, as it was for the
original (no conflict), so the view of 6.6 survives the recreation. With the
SSH key: `gpgsig -----BEGIN SSH SIGNATURE-----`, `%G?` is `G` (with an
`allowedSignersFile`), the rest identical. The command works on objects only:
no worktree, no checkout, no merge to redo (the tree is taken, not computed),
so there is no merge to conflict (no conflict occurred in any run).

### 4.4 The cascade recreated bottom up: the second parent is the recreated one below

The script walks `git rev-list --topo-order --reverse b3 ^origin/b1 ^origin/b2
^origin/b3 ^origin/main` (the unsigned commits of the team, parents first) and
recreates each with the parents it has already recreated:

```
    3 commit(s) recreated and signed (git commit-tree -S), parents first
    b1: 02cfd00 -> 2768dd0, parents 3ae2ee8 d3d5acd
    b2: 3c07582 -> 61cca05, parents f22296e 2768dd0
    b3: 80330e2 -> 56e59ad, parents 47ca6a9 61cca05
    same tree as the original: 3 of 3
    signature status of the new commits (git log %G?): 3 G
    M2 recreated: its second parent is the RECREATED M1
    M3 recreated: its second parent is the RECREATED M2
    first parent of M2 is the signed tip GitHub already has
    commits to push for b3: 3          (git rev-list --count N3 --not origin/b3 origin/main)
    3 G                                (git log --format=%G? N3 --not origin/b3 origin/main)
    a fast-forward of what GitHub has  (git merge-base --is-ancestor origin/b3 N3)
```

Read: **the first parent of each recreated merge is the signed tip GitHub
already has** (unchanged), and **the second parent of M2 is N1, not M1** (the
recreated one: `3c07582`'s second parent was `02cfd00`, it becomes
`2768dd0`). Trees are equal in the three cases, so the content GitHub gets is
exactly what the team had; a push of N3 is a fast-forward of GitHub's b3 with
exactly three commits, all signed. Without the mapping (M2 recreated but still
pointing at the unsigned M1):

```
$ git log --format='%h %G? %s' $WRONG --not origin/b2 origin/main
    17275cd G wrong
    02cfd00 N Merge branch 'main' into b1
```

an unsigned commit would be pushed with it. The order is not a detail: parents
first, and the parents of a recreated commit are looked up in what was
recreated (a table old id → new id) before the commit is made. Nothing else is
needed: a commit of the team that is not a merge (a fix) goes through the same
function (`commit-tree -S -p <mapped parent> <tree>`), in the same walk.
`git verify-commit N3` says `Good signature` (gpg) or `Good "git" signature …
ED25519 key` (SSH).

### 4.5 How many signatures a relivery asks (stack of three, all delivered before)

```
[main moved once] 3 commit(s) recreated and signed        (merge commits among them: 3)
[a fix on branch 1, then main moved] 4 commit(s) recreated and signed   (merge commits: 3)
[main moved twice, no delivery between] 6 commit(s) recreated and signed (merge commits: 6)
```

| What the team did since the last delivery | Signatures |
|---|---|
| First delivery of the stack (six commits) | 6 (4.1) |
| `main` moved once, cascade through three branches | 3, one merge per branch |
| A fix on branch 1, then `main` moved, cascade | 4: the fix and three merges |
| `main` moved twice, cascade twice, one delivery | 6: two merges per branch |

So the design's sentence "un commit de fusion par branche touchée, plus les
correctifs" (6.5) is exact for **one** update; for k updates between two
deliveries it is k merges per branch. With a hardware key each signature is a
touch: 3 touches for the usual relivery, not 6 and not the whole pile.
Merge commits are never combined (no squash of updates was tried: it would
rewrite the team's history, which 6.1 forbids).

### 4.6 What it changes for the design (6.5, 6.1)

- **6.5 step 2, "un commit de fusion est recréé signé, avec les mêmes parents
  (signés) et le même arbre": confirmed, with the tool named: `git commit-tree
  -S`** (4.3). **`git cherry-pick -S -m 1` is not it** (4.2: a one-parent
  commit, `main` lost from the history) and plain `cherry-pick -S` refuses a
  merge (exit 128): the cherry-pick of `signStack` must go for a walk that
  uses `commit-tree` for every commit, merge or not (4.4).
- **"Les mêmes parents" must be read "les parents recréés"**: the second
  parent of M2 is the recreated M1 (4.4). The first parent is the signed tip
  GitHub already has, unchanged.
- The recreation needs no worktree and cannot conflict (objects only): the
  worktree of `signOne` is not needed for it.
- **6.1 stands**: the only rewrite is the signature of commits never pushed;
  the recreated merge has the same tree, author, date, message and parents
  (once recreated); only its id changes.
- gpg and SSH behave the same (4.3, 4.4); the SSH check needs an
  `allowedSignersFile` to say `G` instead of `N`/`U` (a display matter).

## 5. Adopting a branch that GitHub rewrote

What was done: GitHub is a bare repository, the team a clone of it with
`b1`, `b2`, `b3` (the stack, unsigned: signing is not the question here), and
a third clone plays GitHub's button. `main` moves (another pull request
changing `f1.txt` line 8, which b1 did not touch); the "Rebase" button is
simulated in the third clone by `git rebase origin/main` on b1 and a
`git push --force` over GitHub's b1 (nobody else in git does this; it is
what the button does to the branch). New ids, the same two changes. Then the
team fetches. Three variants, one repository each: **plain** (the team has
nothing new), **team** (the team has one more commit on b1, not on GitHub),
**edit** (the rebase also changed one line: the person who pressed the
button, or a conflict resolved by hand, changed `f1.txt` line 9).

### 5.1 The team has nothing new: take the branch as it is, then merge it into b2

```
$ git rev-list --left-right --count b1...origin/b1
    team-only github-only: 2	3
    the two have diverged (not a fast-forward)
$ git log --format='  %h %s' -2 b1;  git log --format='  %h %s' origin/main..origin/b1
      bff43c7 b1: second    b6dee9f b1: first          (team, old ids)
      767a75c b1: second    658504d b1: first          (GitHub, new ids)
```

Adopting is moving the team's b1 to GitHub's (`git branch -f b1 origin/b1`, run by the script, not printed): no compare, no merge. Then b2 still
holds the old b1:

```
$ git log --format='%h %s' b1..b2
    50d3f98 b2: second   ca23ba8 b2: first   bff43c7 b1: second   b6dee9f b1: first
$ git merge --no-edit b1        # in b2
    Merge made by the 'ort' strategy.   (exit 0, no conflict)
$ git log --graph --format='%h %s' origin/main..b2
    *   1feb531 Merge branch 'b1' into b2
    |\
    | * 767a75c b1: second
    | * 658504d b1: first
    * 50d3f98 b2: second
    * ca23ba8 b2: first
    * bff43c7 b1: second
    * b6dee9f b1: first
$ git log --format=%s origin/main..b2 | sort | uniq -c | sort -rn | head -4
    2 b1: second    2 b1: first    1 b2: second    1 b2: first
$ git diff --stat origin/main...b2      →  f1.txt 4 ++--, f2.txt 4 ++--     (b1's work and b2's)
$ git diff --stat b1...b2               →  f2.txt 4 ++--                    (only b2's work)
    the merge of b1 into b2: resolution empty (tree equal to merge-tree)
```

**No conflict**: the two sides made the same two changes on the same lines
and git's merge takes identical changes once. The history of b2 holds **both**
the old and the new commits of b1 (each subject twice: the duplicates are in
the history for good), and that is the only trace of the rewrite. The merge's
resolution is empty (`git merge-tree --write-tree` gives the commit's tree).
`git diff main...b2` shows b1's work **and** b2's (b1 is not in `main`);
against its base b1 it shows b2 alone. b3 then takes b2 without conflict
(5.1 in the output: exit 0).

**The test of "what is new" (6.4)**, tried before adopting:

```
$ T=$(git merge-tree --write-tree --no-messages b1 origin/main | head -1)    # the team's old b1 + the new main
    merge-tree tree: dc5bd40c156b3a481ac813b74caa369521b4e7cd
    rewritten tree:  dc5bd40c156b3a481ac813b74caa369521b4e7cd
    equal: nothing is new
```

The rewritten branch has exactly the tree of the merge of the new `main` into
the old branch: nothing is new, as 6.4 says.

### 5.2 The team has one more commit on b1

The team's b1 is the old one plus one commit (`f1.txt` line 6); GitHub's b1 is
the rebased one: `git rev-list --left-right --count b1...origin/b1` gives `3 3`.

```
$ T=$(git merge-tree --write-tree --no-messages b1 origin/main | head -1); [ "$T" = "$(git rev-parse origin/b1^{tree})" ] || echo different
    different:   f1.txt | 2 +-
$ git diff $T origin/b1 | grep '^[-+][^-+]'
    -f1 line 6 by the team
    +f1 line 6
$ git rev-parse --short origin/b1@{1}; (the same test with that tip instead of the team's b1)
    bff43c7
    equal: nothing new from GitHub
```

**The test as 6.4 words it** ("la branche de GitHub contre la fusion de la base
de GitHub dans la branche de **l'équipe**") says "different" here and what it
shows is **the team's own commit, reversed**: nothing comes from GitHub. The
same test against **the last tip the team knew of GitHub's branch**
(`origin/b1@{1}`, the remote-tracking ref before the fetch; a clone keeps it in
its reflog) says "equal". Not tried: a bare mirror (reflogs are off by default
in a bare repository, so this reading may not exist where forge reads it); no
other memory of the last GitHub tip exists once `shipped-tips.json` and
`refs/forge/shipped/*` go (6.4).

```
$ git merge --no-edit origin/b1        # in the team's b1
    Merge made by the 'ort' strategy.   (exit 0)
$ git merge-base --is-ancestor origin/b1 b1
    the result descends from the rewritten branch (a fast-forward for GitHub)
$ git log --graph --format='%h %s' origin/main..b1
    *   51cf762 Merge remote-tracking branch 'origin/b1' into b1
    |\
    | * 767a75c b1: second
    | * 658504d b1: first
    * 08f25b6 b1: a commit only the team has
    * bff43c7 b1: second
    * b6dee9f b1: first
$ git diff --stat origin/b1 b1      →  f1.txt | 2 +-      (the team's own commit, and only it)
```

No conflict, and the result **descends from the rewritten branch**: a push of
it is a simple advance of GitHub's b1, no force. The cascade goes on (b2 takes
b1, b3 takes b2: exit 0, no conflict).

### 5.3 The rebase changed one line more

```
$ T=…(the team's old b1 + new main); [ "$T" = "$(git rev-parse origin/b1^{tree})" ] || echo different
    different: that difference is what is new
$ git diff $T origin/b1 | grep '^[-+][^-+]'
    -f1 line 9
    +f1 line 9, changed during the rebase
```

The test finds the change, and **only that change**: this is what a QA would
read. Merging the new b1 into b2: exit 0, `f1.txt` merged, `git diff --stat
b1...b2` still b2's own work. **When the team has also changed that very line
in b2** (the variant of 5.3.b in the script):

```
$ git merge --no-edit b1        # in b2, which also changed f1.txt line 9
    Auto-merging f1.txt
    CONFLICT (content): Merge conflict in f1.txt
    exit: 1
```

a conflict, as any merge: it is the agent's work of 6.3, in the branch that
blocks.

### 5.4 What it changes for the design (6.4, 6.2, 6.3)

- **6.4 "prendre celle de GitHub telle quelle" and "fusionner la branche de
  GitHub dans celle de l'équipe": confirmed** (5.1, 5.2): both end without
  conflict when the rebase is a plain replay, and the result of the merge
  descends from GitHub's branch, so the push is an advance.
- **6.4 "Adopter ne compare rien": confirmed**: no commit is matched with
  another; git's merge takes identical changes once (5.1).
- **Nuanced: the history keeps both versions of every rewritten commit**
  (5.1: each subject twice in the history of b2).
  It is correct and permanent; a reader of the journal or of a pull request
  will see doubles.
- **Nuanced: the test of "ce qui est neuf" must be run against the last
  GitHub tip the team knew, not against the team's branch** when the team has
  work of its own (5.2): on the team's branch it reports the team's own commit,
  reversed. With the previous GitHub tip it is exact, with and without a line
  changed by the rebase (5.1, 5.3). Where that tip comes from, once the
  trace of the clone is gone, is open (a reflog is not in a bare mirror: not
  tried).
- **6.3**: the team's merge of the rewrite into
  b2 conflicts only when the team touched the lines the rewrite changed
  (5.3), and then the agent resolves in that merge.
- The merge of the rewritten b1 into b2 has an **empty resolution** (5.1):
  the programme can do it alone, with no QA, per 6.6.

## 6. An admitted merge

What was done: a stack of three delivered (origin refs set), `main` moves, and
b1 merges `main` (M1, so `main`'s older commit is in b1 but the newest is not),
`main` moves again. Candidates for a merge into **b2**, whose declared base is
b1, each made as a real merge on a copy of b2, then judged by `admit`, which
runs only plain git: the number of parents with `git rev-list --parents -n1 M
| wc -w` (parents = words − 1), then the second parent `M^2` and
`git merge-base --is-ancestor M^2 <base>` (exit 0: in the base; 1: not; 128:
git does not know the object).

```
admit(M):  n = parents(M)
           n < 2     → not a merge, the rule does not apply
           n != 2    → refused (an octopus)
           for each base ref:  git merge-base --is-ancestor $(git rev-parse M^2) <ref>  → 0 : admitted
           otherwise refused
```

### 6.1 Results

| Candidate merge into b2 | Command that decided | Result |
|---|---|---|
| b1 as the team has it (M2 of the cascade) tested against the **team's b1** | `merge-base --is-ancestor 04add35 b1` → exit 0 | admitted |
| the same M2 tested against **`origin/b1`** (GitHub's copy) | `merge-base --is-ancestor 04add35 origin/b1` → exit 1 | **refused** (b1's new merge is not on GitHub yet) |
| a commit inside b1's history, not its tip (`b1^2`, a `main` commit b1 took) | `… c27eed6 b1` → exit 0 | admitted |
| another branch (`other`) | `… e7e2ba6 b1` → 1, `… origin/b2` → 1 | refused |
| `main`'s newest commit, which b1 has not taken | `… 93655b7 b1` → 1, `… origin/b2` → 1 | refused |
| an octopus (b1 and `other`) | `rev-list --parents -n1 7ed9d0f \| wc -w` → 3 parents | refused |
| a second parent in no branch (a dangling commit) | `… e101807 b1` → 1, `… origin/b2` → 1 | refused |
| GitHub's own b2 when it is ahead of the team's (`origin/b2`) | `… 94994fa b1` → 1 then `… origin/b2` → 0 | admitted (second clause) |
| an object git does not have | `merge-base --is-ancestor 0123…4567 b1` → **exit 128**, `fatal: Not a valid commit name` | must be refused: only exit 0 admits |
| an ordinary commit (one parent) | `rev-list --parents -n1 \| wc -w` → 1 parent | the rule does not look at it |

(The ids in the table are of one run; the script prints them each time.)

The two lines at the top are the finding that matters: **against
`origin/b1` the ordinary cascade merge is refused**, because the second
parent of M2 is the new head of the team's b1, which GitHub has not yet. The
rule works only if "la base déclarée" is the team's branch of the lower
sub-task (`team/agent/<base>` in a clone, the team's branch on the host), and
**not** the mirror's `origin/<base>`. Which of the two refs the host and the
poste hold at each moment (end of a mission, delivery) was not tried here: it
is what the brief of the rule has to settle.

The parents-only check is also **not** a check of content: a merge whose
second parent is in the base is admitted whatever the merge did to the tree
(the resolution is what the QA reads, 6.6; and "ne touche que les fichiers en
conflit" is the list of 3.4).

### 6.2 Cost on a repository the size of this one

Bare clone of this project (2 961 commits, 586 merges, in this run):

```
$ time (git merge-base --is-ancestor <newest merge>^2 HEAD)      real 0m0.008s
$ time (git merge-base --is-ancestor <oldest merge>^2 HEAD)      real 0m0.010s
$ time (200 newest merges, one process each)                      real 0m1.470s    (about 7 ms each)
$ time (git rev-list --merges --parents HEAD | head -200 | wc -l) real 0m0.014s    (one command, no ancestry)
with a commit-graph (git commit-graph write --reachable):
$ the oldest: 0m0.018s;   200 merges, one process each: 0m1.017s
```

A single admission is ten milliseconds; a hundred merges in one branch is a
second, about as much with a commit-graph (1.0 s; the single oldest check went from 10 to 18 ms). Not a cost to design around, and
`git rev-list --merges --parents HEAD` lists the merges with their parents in
one command (014 ms for 200; a `<base>..<tip>` range was not timed).

### 6.3 What it changes for the design (6.5)

- **Confirmed**: the rule "deux parents, le second dans la base" refuses an
  other branch, an octopus and a parent in no base, with `merge-base
  --is-ancestor` and a parent count, in milliseconds.
- **Qualified, and to say in the rule**: the base is the **team's** branch of
  the sub-task below, as it is at the time of the check (6.1): against
  GitHub's `origin/<base>` the usual cascade merge is refused before the
  delivery.
- **To write in the rule**: only exit 0 of `merge-base --is-ancestor` admits;
  exit 1 and exit 128 refuse (6.1).
- **A second parent that is any older commit of the base is admitted**
  (6.1: `b1^2`): the rule says "belongs to the base", not "is its tip".
  Nothing in git tells that the merge is a recent one; the tip can be asked
  with `rev-parse` if wanted.

## 7. What the design must change

Every decision of the design section 6, and what the trials say. "Confirmed"
means the trial did what the decision says; "Nuanced" means it holds with a
condition the design should state; "Contradicted" is not used (see the head of
the document for the two places that come closest).

| Decision | Verdict | Finding | What to write in the design |
|---|---|---|---|
| 6.1 rule 1: never rewrite a commit outside the team; the signature is the only rewrite | Confirmed | 1.1, 1.4, 4.3, 4.6 | Merges keep every id (1.1); the signed merge keeps tree, author, date, message (4.3). |
| 6.1 rule 2: following a base is merging it, bottom to top | Confirmed | 1.1 to 1.4 | Two updates in a row: two merges per branch, the second stays simple, also after a conflict (1.4). |
| 6.1 rule 3 and 4: GitHub makes foi; never a forced push | Confirmed | 4.4, 5.2 | A signed cascade is a fast-forward of GitHub (4.4); the merge of a rewrite descends from it (5.2). |
| 6.2 first trigger: conflict with the base: forge alone | Confirmed | 1.2, 1.3 | Where the conflict is: in b1 it is resolved in b1's merge and b2, b3 then merge clean; in b3 only the last merge conflicts. |
| 6.2 "after a squash or a rebase of the bottom, update the branch above by a merge of main" | Confirmed, and **nuanced** | 2.1 to 2.3 | Needed after a squash or a rebase (the diff against `main` shows already merged work); **not needed after a classic merge**, where the diff is already b2's own work (2.2). |
| 6.3 without conflict a programme, with conflict an agent in the blocking branch | Confirmed | 1.2, 1.3, 3.6, 5.3 | The agent's merge is checked with the list of 3.4. |
| 6.3 "GitHub makes the update (`gh pr update-branch`)" | **Not tried** | none | GitHub: the maintainer. |
| 6.4 adopt GitHub's branch as it is, or merge it | Confirmed | 5.1, 5.2 | No conflict when the rewrite is a plain replay; a conflict only on lines the team and the rewrite both changed (5.3): the agent. |
| 6.4 "adopter ne compare rien" | Confirmed | 5.1 | Identical changes are taken once; the history keeps both versions of the rewritten commits (5.4). |
| 6.4 test of "ce qui est neuf" | **Nuanced** | 5.1, 5.2, 5.3 | Compare against the **last known GitHub tip + new base**, not against the team's branch: with team work the latter shows the team's commit reversed (5.2). The source of that tip is open. |
| 6.5 step 2: recreate a merge signed, same parents (signed), same tree | Confirmed, **tool named** | 4.2 to 4.4 | Use `git commit-tree -S`, for every commit, merge or not; **not** `cherry-pick -S` (`-m 1` flattens, without `-m` it refuses: 4.2). "Mêmes parents" = parents **recreated** (4.4). |
| 6.5 "une relivraison ne signe que le neuf : un commit de fusion par branche touchée, plus les correctifs" | Confirmed, **nuanced** | 4.5 | Exact for one update; k updates between deliveries: k merges per branch (3, 4 and 6 signatures in the three cases). |
| 6.5 the admitted merge: second parent in `origin/<base>` or in the same branch as GitHub has it | **Nuanced** (the closest to a contradiction) | 6.1 | The base is the team's branch of the sub-task below, at the time of the check; read as GitHub's `origin/<base>` it refuses the ordinary cascade merge before delivery. Only exit 0 admits; also refuse more than two parents. |
| 6.6 the resolution of a merge (`--remerge-diff`), empty without conflict | Confirmed, **nuanced** | 3.1 to 3.6, 4.3, 5.1 | Use `merge-tree --write-tree` and the comparison of trees for the programme's decision (3.3), `--remerge-diff` only for display; the recreated signed merge keeps its (empty) resolution (4.3); the merge of a rewritten b1 into b2 is empty (5.1). Octopus merges are outside this view (3.6). |
| 6.6 "une fusion faite par un agent : forge vérifie que la résolution ne touche que les fichiers en conflit" | Confirmed | 3.4, 3.6 | The list is `git merge-tree --write-tree --name-only --no-messages -z`, against `git diff --name-only`. |
| 6.6 "des commits adoptés de GitHub : la QA lit ces commits" | Confirmed, nuanced | 5.2, 5.3 | Reading "what is new" is the test of 6.4: after a pure rebase it is empty, after an edited rebase it is exactly the edited line. |
| 6.7 "fusionné" in one proof: merging the branch into the base does not change the base's tree | **Nuanced** (head of the document) | 2.4 | Holds for the three ways while the base has not touched, afterwards, a line the branch changed; after a squash or a rebase it then conflicts and says "not merged". Ancestry still answers for a classic merge. |
| 6.8 the pull requests (one per sub-task, closed by forge) | **Not tried** | none | It is what GitHub shows: the maintainer. The diffs a pull request of b2 would show against `main` and against b1 are in 2.2 and 5.1. |
| 6.9, 6.10 | Not in scope of the brief | none | — |
| Minimum git version for `--remerge-diff` and `merge-tree --write-tree` | **Not measured** | 0 | Only 2.53.0 was available. |

## What was not tried

- Everything that needs GitHub (see the head of the document).
- A container executor and a real host (section 0): the versions were read
  from the files that build them.
- A git older than 2.53.0 (the minimum version of the two commands).
- GitHub's own "Rebase and merge" and "Squash and merge" buttons: the rebase
  was simulated with `git rebase` and `git merge --ff-only`, the squash with
  `git merge --squash`. GitHub's squash writes its own message and its
  rebase commits its own committer: the trees are the question here, and they
  do not depend on that.
- `main` later reverting a branch; a conflict that spans several files; a
  binary file; a rename.
- A real hardware key (a touch per signature): the count of signatures is
  what was measured, not the time of a touch.
- A bare mirror's reflog for "the last GitHub tip" (5.2): only a clone's was read.
- Which of `origin/<base>` or the team's base the host and the poste hold at
  each moment (6.1, 6.3).
- A rewrite by GitHub that touches a conflict (GitHub's button refuses or
  not: GitHub's), several rewritten branches in one stack, and a rewrite of
  b2 when b1 is also rewritten.
- A signed merge recreated by GitHub (`gh pr update-branch`) and its
  signature check (GitHub).
