# Findings: delivery and restacking — "merge rather than replay", points 1 to 3

Ticket T-219, brief `livraison-constats-fusion-plutot-que-rejeu.md` (brief 1 of
the design `livraison-et-replacement-design.md`, section 7). A findings
document, no product code: nothing of the product changes here. This is the
first half of the document (sub-task 1: the versions of git, then points 1, 2
and 3: the cascade, merging the stack into `main`, the view of a merge's
resolution). Points 4 to 7 (signed merge commits, adopting a rewritten branch,
an admitted merge, what the design must change) are the second sub-task and are
**not** in this version.

Everything was tried on throwaway repositories, created by the script next to
this file, `2026-12-29-livraison-fusion-plutot-que-rejeu.sh` (it builds everything
from nothing in a `mktemp -d` folder, prints each command with its output and
removes the folder; the commit dates are fixed, so every run gives the same
commit ids). It ran from nothing three times, end to end, in **17 to 23
seconds** (`time bash …sh`, executor below). The outputs quoted here come from
one of those runs; ids are the ones of the run. The script switches the user's
and the system's git configuration off (`GIT_CONFIG_GLOBAL=/dev/null`,
`GIT_CONFIG_SYSTEM=/dev/null`) and never touches the project's clone. No signing
key was needed for these three points.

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
- Nothing in these three points contradicts 6.1 (never rewrite a commit) or the
  cascade of 6.2/6.3: merges keep every id, and a second update stays simple.

## Quick reading

| Question | What is true | Status |
|---|---|---|
| 1. The cascade `main → 1 → 2 → 3` by merges | Without conflict: three merge commits, no original id changes, `git diff main...<branch>` is the same before and after for the three branches. Conflict in 1: it is resolved in 1's merge commit, and 2 and 3 then merge without conflict. Conflict in 3 only: the first two merges are clean and the conflict appears on the last one. Two updates in a row: six merge commits (two per branch), the second stays simple, also after a first update that had a conflict. A cascade run again with nothing new creates nothing | Answered (section 1) |
| 2. The stack into `main` by merge, squash, rebase | After any of the three: branch 2 is neither in conflict with `main` (same trial-merge tree in the three cases) nor "up to date". After a classic merge, `git diff main...<2>` shows only 2's work; after a squash or a rebase it shows 1's work too (changes already merged), until `main` is merged into 2 (no conflict in the three cases), after which only 2's work shows. The "already merged" proof says merged in the three cases, and says **not merged after a squash or a rebase when `main` later changes a line branch 1 changed** | Answered (section 2) |
| 3. The view of a merge's resolution | On four merges, `git show --remerge-diff` and "tree of the commit against `git merge-tree --write-tree` of its parents" give the same files and the same diff (empty without conflict; the resolved lines; the extra change; both). With a conflict the two differ only in the marker labels and one header line. `merge-tree` is the one for a program (exit code 0/1, stable lines, `-z`); `--remerge-diff` returns exit 0 with an error and no output when objects cannot be written. The conflicted files of a merge are listed after the fact by `git merge-tree --write-tree --name-only --no-messages -z <p1> <p2>` | Answered (section 3) |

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
- Points 4 to 7 (the second sub-task).
