#!/usr/bin/env bash
# Findings T-219 (points 1 to 3): "merge rather than replay", tried on throwaway repositories.
# Replayable: it builds everything from nothing in a `mktemp -d` folder, prints each command
# with its output, and removes the folder at the end (KEEP=1 keeps it).
# It never touches the project's clone, its branches or its git configuration: the git
# configuration of the user and of the system are switched off for the whole run.
# Usage: bash <this file> > findings-run.txt
set -euo pipefail

# --- isolation ---------------------------------------------------------------------------
W="$(mktemp -d "${TMPDIR:-/tmp}/livraison-spike.XXXXXX")"
trap '[ "${KEEP:-0}" = 1 ] || rm -rf "$W"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0=main \
  GIT_CONFIG_KEY_1=advice.detachedHead GIT_CONFIG_VALUE_1=false
export GIT_AUTHOR_NAME=spike GIT_AUTHOR_EMAIL=spike@example.invalid
export GIT_COMMITTER_NAME=spike GIT_COMMITTER_EMAIL=spike@example.invalid
# A fixed date: the same inputs give the same commit ids, from one run to the next.
export GIT_AUTHOR_DATE="2026-12-29T10:00:00Z" GIT_COMMITTER_DATE="2026-12-29T10:00:00Z"
export GIT_MERGE_AUTOEDIT=no
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
START=$SECONDS

# --- printing helpers --------------------------------------------------------------------
title() { printf '\n\n######## %s\n' "$*"; }
say() { printf '\n-- %s\n' "$*"; }
# run '<shell text>': prints "$ text", the output (indented) and the exit code when not 0.
run() {
  printf '$ %s\n' "$1"
  local out rc=0
  out="$(bash -c "$1" 2>&1)" || rc=$?
  [ -z "$out" ] || printf '%s\n' "$out" | sed 's/^/    /'
  [ "$rc" = 0 ] || printf '    (exit %s)\n' "$rc"
  return 0
}

# --- building blocks ---------------------------------------------------------------------
# A file of ten lines: "<name> line 1" ... "<name> line 10".
mkfile() { for i in 1 2 3 4 5 6 7 8 9 10; do echo "$1 line $i"; done >"$2"; }
# setline <file> <n> <text>: replaces line n.
setline() { sed -i "$2s/.*/$3/" "$1"; }
# commit <message>: stage all and commit.
commit() { git add -A && git commit -q -m "$1"; }

# stack <dir>: main (one commit) and three branches b1 -> b2 -> b3, two commits each.
# b1 edits f1 (lines 2 and 4), b2 edits f2, b3 edits f3. Nothing here is a conflict.
stack() {
  git init -q "$1" && cd "$1"
  for f in f1 f2 f3 m; do mkfile "$f" "$f.txt"; done
  commit "main: initial"
  git checkout -q -b b1
  setline f1.txt 2 "f1 line 2 by b1"; commit "b1: first"
  setline f1.txt 4 "f1 line 4 by b1"; commit "b1: second"
  git checkout -q -b b2
  setline f2.txt 2 "f2 line 2 by b2"; commit "b2: first"
  setline f2.txt 4 "f2 line 4 by b2"; commit "b2: second"
  git checkout -q -b b3
  setline f3.txt 2 "f3 line 2 by b3"; commit "b3: first"
  setline f3.txt 4 "f3 line 4 by b3"; commit "b3: second"
  git checkout -q main
}
# advance <file> <line> <text> <message>: one more commit on main.
advance() { git checkout -q main; setline "$1" "$2" "$3"; commit "$4"; }
# graph: the history of the four branches, short.
graph() { git log --graph --oneline --decorate=short main b1 b2 b3 | sed 's/^/    /'; }
# own_diffs: git diff --stat main...bN for the three branches.
own_diffs() {
  for b in b1 b2 b3; do
    printf '    git diff --stat main...%s\n' "$b"
    git diff --stat "main...$b" | sed 's/^/      /'
  done
}
# kept <idsfile>: are all the original commits still in each branch, by id?
kept() {
  for b in b1 b2 b3; do
    local n=0 miss=0
    while read -r id; do
      n=$((n + 1))
      git merge-base --is-ancestor "$id" "$b" 2>/dev/null || { miss=$((miss + 1)) ; true; }
    done <"$1"
    printf '    %s holds %s of the %s original commits (by id)\n' "$b" "$((n - miss))" "$n"
  done
}
# cascade: main -> b1, b1 -> b2, b2 -> b3 by plain merges; stops at the first conflict.
# Prints the result of each merge ("clean" or the conflicted files) and returns 0 always;
# CASCADE_STOP names the branch that was left in conflict, empty when none.
CASCADE_STOP=""
step() { # step <into> <from>
  git checkout -q "$1"
  if out="$(git merge --no-edit "$2" 2>&1)"; then
    printf '    git checkout %s && git merge %s : clean (%s)\n' "$1" "$2" "$(git log -1 --format=%h)"
    return 0
  fi
  printf '    git checkout %s && git merge %s : CONFLICT in %s\n' "$1" "$2" \
    "$(git diff --name-only --diff-filter=U | tr '\n' ' ')"
  return 1
}
cascade() {
  CASCADE_STOP=""
  step b1 main || { CASCADE_STOP=b1; return 0; }
  step b2 b1 || { CASCADE_STOP=b2; return 0; }
  step b3 b2 || { CASCADE_STOP=b3; return 0; }
}
heads() { for b in main b1 b2 b3; do printf '%s=%s ' "$b" "$(git rev-parse --short "$b")"; done; echo; }

#############################################################################################
title "0. VERSIONS"
#############################################################################################
say "git of this executor"
run "git --version"
run "git version --build-options | head -3"
run "grep -E 'PRETTY_NAME' /etc/os-release"
run "apt-cache policy git | sed -n 1,3p"
say "what the agent-base image installs (read from the project, read-only)"
if [ -f "$HERE/../../../host/ansible/roles/forge_image/tasks/base.yml" ]; then
  R="$HERE/../../../host"
  run "grep -n -B1 -A3 'Install the base packages' $R/ansible/roles/forge_image/tasks/base.yml | head -8"
  run "grep -rn 'SOURCE_IMAGE = ' $R/src/commands/runtime/image-build.ts"
  run "grep -n 'git' $R/ansible/roles/base/defaults/main.yml | head -3"
  run "grep -rn 'ubuntu-' $R/ansible/lima/forge.yaml | head -3"
else
  echo "    (the project's files are not next to this script: this part is skipped)"
fi
say "which git commands the rest of this script needs"
run "git merge-tree -h 2>&1 | head -2"

#############################################################################################
title "1. THE CASCADE main -> b1 -> b2 -> b3 BY MERGES"
#############################################################################################

say "1.0 the stack before any update (no conflict case, main has not moved yet)"
cd "$W" && stack "$W/c1" && cd "$W/c1"
git rev-list main..b3 >"$W/c1.orig"          # the six commits of the stack
graph
own_diffs

say "1.1 NO CONFLICT: main advances (m.txt), then the cascade"
advance m.txt 3 "m line 3 by main" "main: change m.txt"
printf '    before: ' ; heads
git rev-list main..b3 >"$W/c1.orig"
cascade
printf '    after:  ' ; heads
graph
own_diffs
kept "$W/c1.orig"
run "git rev-list --merges --count main..b3"
run "git rev-list --merges --format=%s main..b3 | grep -v '^commit'"
run "git diff --stat b1 b2 | tail -1; git diff --stat main b3 | tail -3"

say "1.1b the same, seen from main: git diff main...b2 BEFORE the cascade (a fresh stack, main moved, nothing merged)"
cd "$W" && stack "$W/c1b" && cd "$W/c1b"
advance m.txt 3 "m line 3 by main" "main: change m.txt"
own_diffs
run "git rev-list --left-right --count main...b2"

say "1.2 CONFLICT IN b1 ONLY: main changes f1 line 2, which b1 changed too"
cd "$W" && stack "$W/c2" && cd "$W/c2"
git rev-list main..b3 >"$W/c2.orig"
advance f1.txt 2 "f1 line 2 by main" "main: change f1 line 2"
cascade
printf '    the cascade stopped on: %s\n' "${CASCADE_STOP:-nothing}"
run "git status --short"
run "git diff"
say "    resolved by hand in b1, in the merge commit itself"
mkfile f1 f1.txt; setline f1.txt 2 "f1 line 2 resolved"; setline f1.txt 4 "f1 line 4 by b1"   # a whole file, no marker left
git add f1.txt && git commit -q --no-edit
printf '    b1 resolved: %s\n' "$(git log -1 --format='%h %s')"
step b2 b1 || true
step b3 b2 || true
printf '    after:  ' ; heads
own_diffs
kept "$W/c2.orig"
run "git rev-list --merges --count main..b3"
run "git show --remerge-diff --format=%s b1 | head -20"
run "git show --remerge-diff --format=%s b2 | head -20"

say "1.3 CONFLICT IN b3 ONLY: main changes f3 line 2, which only b3 changed (b1 and b2 do not touch f3)"
cd "$W" && stack "$W/c3" && cd "$W/c3"
git rev-list main..b3 >"$W/c3.orig"
advance f3.txt 2 "f3 line 2 by main" "main: change f3 line 2"
cascade
printf '    the cascade stopped on: %s\n' "${CASCADE_STOP:-nothing}"
run "git status --short"
run "git diff"
say "    resolved by hand in b3"
mkfile f3 f3.txt; setline f3.txt 2 "f3 line 2 resolved"; setline f3.txt 4 "f3 line 4 by b3"
git add f3.txt && git commit -q --no-edit
printf '    after:  ' ; heads
own_diffs
kept "$W/c3.orig"
run "git rev-list --merges --count main..b3"

say "1.4 TWO UPDATES IN A ROW (no conflict): main moves, cascade; main moves again, cascade"
cd "$W" && stack "$W/c4" && cd "$W/c4"
git rev-list main..b3 >"$W/c4.orig"
advance m.txt 3 "m line 3 by main" "main: first change"
cascade
printf '    after the first update:  ' ; heads
run "git rev-list --merges --count main..b3"
advance m.txt 5 "m line 5 by main" "main: second change"
cascade
printf '    after the second update: ' ; heads
run "git rev-list --merges --count main..b3"
run "git rev-list --merges --count main..b1; git rev-list --merges --count b1..b2; git rev-list --merges --count b2..b3"
graph
own_diffs
kept "$W/c4.orig"
say "    the second update when main did NOT move in between (the cascade run twice)"
cascade
printf '    after a third cascade, main unchanged: ' ; heads

say "1.5 TWO UPDATES IN A ROW where the first one had a conflict in b1 (does the second stay simple?)"
cd "$W" && stack "$W/c5" && cd "$W/c5"
advance f1.txt 2 "f1 line 2 by main" "main: change f1 line 2"
cascade
mkfile f1 f1.txt; setline f1.txt 2 "f1 line 2 resolved"; setline f1.txt 4 "f1 line 4 by b1"; git add f1.txt; git commit -q --no-edit
step b2 b1 || true; step b3 b2 || true
advance m.txt 3 "m line 3 by main" "main: unrelated change"
cascade
printf '    after the second update: ' ; heads
run "git rev-list --merges --count main..b3"

#############################################################################################
title "2. MERGING b1 INTO main THREE WAYS, THEN WHAT HAPPENS TO b2"
#############################################################################################
# One updated stack (as 1.1), copied three times: one main per try.
cd "$W" && stack "$W/s0" && cd "$W/s0"
advance m.txt 3 "m line 3 by main" "main: change m.txt"
cascade >/dev/null
run "git log --graph --oneline main b1 b2 b3 | head -20"

land() { # land <name> <how> : copy of s0, b1 landed on main the given way
  cp -a "$W/s0" "$W/$1" && cd "$W/$1"
  git checkout -q main
  case "$2" in
    merge)  git merge -q --no-ff -m "Merge b1" b1 ;;
    squash) git merge -q --squash b1 && git commit -q -m "b1 (squashed)" ;;
    rebase) git checkout -q -b tmp b1 && git rebase -q main && git checkout -q main \
            && git merge -q --ff-only tmp && git branch -q -D tmp ;;
  esac
}
for how in merge squash rebase; do
  say "2.$how: main after landing b1 by '$how'"
  land "s_$how" "$how"
  git log --graph --oneline --decorate=short main | head -8 | sed 's/^/    /'
  run "git merge-base --is-ancestor b1 main && echo 'b1 is an ancestor of main' || echo 'b1 is NOT an ancestor of main'"
  run "git merge-base --is-ancestor main b2 && echo 'b2 contains main' || echo 'b2 does NOT contain main'"
  run "git rev-list --left-right --count main...b2"
  say "2.$how: is b2 in conflict with main? (trial merge, nothing written to a branch)"
  run "git merge-tree --write-tree --name-only main b2 | head -5; echo \"merge-tree exit: \${PIPESTATUS[0]}\""
  say "2.$how: git diff main...b2 (what a pull request of b2 against main would show)"
  run "git diff --stat main...b2"
  run "git log --oneline main..b2"
  say "2.$how: merge main into b2, then the diff again"
  git checkout -q b2
  if out="$(git merge --no-edit main 2>&1)"; then
    echo "    merge main into b2: clean ($(git log -1 --format=%h))"
  else
    echo "    merge main into b2: CONFLICT in $(git diff --name-only --diff-filter=U | tr '\n' ' ')"
    git merge --abort
  fi
  run "git diff --stat main...b2"
  run "git log --oneline main..b2"
  say "2.$how: the test 'merging b1 into main does not change main's tree'"
  git checkout -q main
  run "T=\$(git merge-tree --write-tree main b1 | head -1); [ \"\$T\" = \"\$(git rev-parse 'main^{tree}')\" ] && echo 'tree unchanged -> merged' || echo 'tree changed -> NOT merged'"
  run "git merge-tree --write-tree main b1 >/dev/null; echo \"exit: \$?\""

  say "2.$how: main then receives ANOTHER commit; the same test again"
  # (a) another place of a file b1 touched (f1 line 8)
  git checkout -q -b after_a main; setline f1.txt 8 "f1 line 8 by main later"; commit "main later: f1 line 8"
  # (b) a line b1 itself changed (f1 line 4)
  git checkout -q -b after_b main; setline f1.txt 4 "f1 line 4 by main later"; commit "main later: f1 line 4"
  # (c) a file b1 did not touch
  git checkout -q -b after_c main; setline m.txt 8 "m line 8 by main later"; commit "main later: m.txt"
  git checkout -q main
  for v in a b c; do
    case "$v" in a) d="another line of f1";; b) d="a line that b1 itself changed (f1 line 4)";; c) d="a file b1 did not touch";; esac
    printf '    main later changes %s\n' "$d"
    run "T=\$(git merge-tree --write-tree after_$v b1 | head -1); rc=\$(git merge-tree --write-tree after_$v b1 >/dev/null; echo \$?); echo \"merge-tree exit: \$rc\"; if [ \"\$rc\" = 0 ] && [ \"\$T\" = \"\$(git rev-parse 'after_$v^{tree}')\" ]; then echo 'tree unchanged -> merged'; else echo 'NOT merged'; fi; git merge-base --is-ancestor b1 after_$v && echo 'b1 is an ancestor' || echo 'b1 is not an ancestor'"
  done
  say "2.$how: and b2 against that later main (after_b): update b2 by merging it"
  git checkout -q b2
  run "git merge --no-edit after_b 2>&1 | tail -3; git diff --name-only --diff-filter=U; git merge --abort 2>/dev/null; true"
done

#############################################################################################
title "3. THE VIEW OF A MERGE'S RESOLUTION: --remerge-diff AGAINST merge-tree --write-tree"
#############################################################################################
# Four merges of `y` into `x`, each in its own repository, from the same base.
# resolution <repo> <merge>: both ways, side by side.
view() { # view <merge-commit>
  local M="$1" P1 P2
  P1="$(git rev-parse "$M^1")"; P2="$(git rev-parse "$M^2")"
  say "A. git show --remerge-diff --format= $M   (the files, then the diff)"
  run "git show --remerge-diff --format= --name-only $M; echo \"exit: \$?\""
  run "git show --remerge-diff --format= $M | sed 's/^index .*/index <ids>/'; echo \"exit: \${PIPESTATUS[0]}\""
  say "B. git merge-tree --write-tree --no-messages <p1> <p2>, then the tree of the commit against it"
  run "git merge-tree --write-tree --no-messages $P1 $P2; echo \"merge-tree exit: \$?\""
  run "T=\$(git merge-tree --write-tree --no-messages $P1 $P2 | head -1); git diff --name-only \$T $M^{tree}; echo \"diff exit: \$?\""
  run "T=\$(git merge-tree --write-tree --no-messages $P1 $P2 | head -1); git diff \$T $M^{tree} | sed 's/^index .*/index <ids>/'"
  say "C. are A and B the same text? (names, then the diff body without the 'index' lines)"
  run "T=\$(git merge-tree --write-tree --no-messages $P1 $P2 | head -1); diff <(git show --remerge-diff --format= --name-only $M) <(git diff --name-only \$T $M^{tree}) && echo 'same list of files'"
  run "T=\$(git merge-tree --write-tree --no-messages $P1 $P2 | head -1); diff <(git show --remerge-diff --format= $M | grep -v '^index ') <(git diff \$T $M^{tree} | grep -v '^index ') && echo 'same diff' || true"
  say "D. for contrast, the diff against the first parent (never shown, per the design) and the default combined view"
  run "git diff --stat $M^1 $M"
  run "git show --format= --cc $M | head -12"
}
base3() {
  git init -q "$1" && cd "$1"
  for f in f1 f2 f3 e; do mkfile "$f" "$f.txt"; done
  commit "base"
  git checkout -q -b x; git checkout -q main
}
tryloose() { :; }

say "3.1 NO CONFLICT: x changes f1, y changes f2; plain merge (expected resolution: empty)"
cd "$W" && base3 "$W/v1" && cd "$W/v1"
git checkout -q x; setline f1.txt 2 "f1 line 2 by x"; commit "x: f1"
git checkout -q -b y main; setline f2.txt 2 "f2 line 2 by y"; commit "y: f2"
git checkout -q x; git merge -q --no-edit y
view HEAD

say "3.2 CONFLICT RESOLVED: x and y both change f1 line 5; resolved by hand (expected: the resolved lines)"
cd "$W" && base3 "$W/v2" && cd "$W/v2"
git checkout -q x; setline f1.txt 5 "f1 line 5 by x"; commit "x: f1"
git checkout -q -b y main; setline f1.txt 5 "f1 line 5 by y"; commit "y: f1"
git checkout -q x; git merge --no-edit y >/dev/null 2>&1 || true
run "git diff --name-only --diff-filter=U"
mkfile f1 f1.txt; setline f1.txt 5 "f1 line 5 resolved"; git add f1.txt; git commit -q --no-edit
view HEAD

say "3.3 NO CONFLICT, ONE MORE FILE CHANGED BY HAND (e.txt line 3 and a new file) in the merge commit"
cd "$W" && base3 "$W/v3" && cd "$W/v3"
git checkout -q x; setline f1.txt 2 "f1 line 2 by x"; commit "x: f1"
git checkout -q -b y main; setline f2.txt 2 "f2 line 2 by y"; commit "y: f2"
git checkout -q x; git merge -q --no-commit --no-ff y
setline e.txt 3 "e line 3 changed in the merge"; echo "new" >new.txt
git add -A; git commit -q --no-edit
view HEAD

say "3.4 CONFLICT, AND A FILE OUTSIDE THE CONFLICT CHANGED TOO (f3 line 7)"
cd "$W" && base3 "$W/v4" && cd "$W/v4"
git checkout -q x; setline f1.txt 5 "f1 line 5 by x"; commit "x: f1"
git checkout -q -b y main; setline f1.txt 5 "f1 line 5 by y"; commit "y: f1"
git checkout -q x; git merge --no-edit y >/dev/null 2>&1 || true
mkfile f1 f1.txt; setline f1.txt 5 "f1 line 5 resolved"; setline f3.txt 7 "f3 line 7 changed in the merge"
git add -A; git commit -q --no-edit
# a copy of the finished merge, taken before anything runs merge-tree on it (for 3.5)
cp -a "$W/v4" "$W/v4ro"
view HEAD

say "3.5 LISTING THE CONFLICTED FILES OF A MERGE, AFTER THE FACT (the 3.4 merge)"
cd "$W/v4"
P1="$(git rev-parse HEAD^1)"; P2="$(git rev-parse HEAD^2)"
run "git merge-tree --write-tree --name-only $P1 $P2; echo \"exit: \$?\""
run "git merge-tree --write-tree --name-only --no-messages $P1 $P2; echo \"exit: \$?\""
run "git merge-tree --write-tree --name-only --no-messages -z $P1 $P2 | tr '\\0' '|'; echo"
run "git merge-tree --write-tree --name-only $P1 $P2 | sed -n '2,\$p' | sed '/^\$/q'"
say "    on a clean merge (3.1) the same command"
cd "$W/v1"
run "git merge-tree --write-tree --name-only HEAD^1 HEAD^2; echo \"exit: \$?\""
say "    does merge-tree write objects? (loose objects before and after, in 3.4)"
cd "$W/v4"
run "git count-objects | cut -d, -f1"
run "git merge-tree --write-tree HEAD^1 HEAD^2 >/dev/null; true"
run "git count-objects | cut -d, -f1"
say "    a merge-tree on read-only objects: does it fail? (a read-only copy of the repository)"
chmod -R a-w "$W/v4ro/.git/objects"
run "cd $W/v4ro && git merge-tree --write-tree HEAD^1 HEAD^2 | head -1; echo \"exit: \${PIPESTATUS[0]}\"; id -u"
run "cd $W/v4ro && git show --remerge-diff --format= --name-only HEAD; echo \"exit: \$?\""
chmod -R u+w "$W/v4ro/.git/objects"
say "    --remerge-diff on a non-merge commit, and on an octopus merge (three parents)"
cd "$W/v1"
run "git show --remerge-diff --format=%s HEAD^2 | head -8"
git checkout -q -b o1 main; setline f3.txt 2 "f3 by o1"; commit "o1"
git checkout -q -b o2 main; setline e.txt 2 "e by o2"; commit "o2"
git checkout -q -b o3 main; setline f2.txt 2 "f2 by o3"; commit "o3"
git checkout -q -b oct main; git merge -q --no-edit o1 o2 o3 >/dev/null 2>&1 || true
run "git rev-list --parents -1 oct | wc -w   # 4 words: the commit and three parents"
run "git show --remerge-diff --format=%s oct | head -5; echo \"exit: \${PIPESTATUS[0]}\""
run "git merge-tree --write-tree oct^1 oct^2 | head -1; echo \"two parents only, exit: \${PIPESTATUS[0]}\""

say "    the cost of both on a repository of the size of the project (read-only clone of the project)"
PROJ="$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null || true)"
if [ -n "$PROJ" ] && git -C "$PROJ" rev-list --merges -1 HEAD >/dev/null 2>&1; then
  git clone -q --no-hardlinks --bare "$PROJ" "$W/proj.git" 2>/dev/null
  cd "$W/proj.git"
  M="$(git rev-list --merges -1 main 2>/dev/null || git rev-list --merges -1 HEAD)"
  run "git rev-list --count --all; git ls-tree -r --name-only HEAD | wc -l; git rev-list --merges --count HEAD"
  run "git diff --shortstat \$(git rev-list --merges -1 HEAD)^1 \$(git rev-list --merges -1 HEAD)"
  run "time (git show --remerge-diff --format= --name-only $M | wc -l)"
  run "time (git merge-tree --write-tree --name-only --no-messages $M^1 $M^2 | wc -l)"
else
  echo "    (not run inside a clone of the project: skipped)"
fi

title "END (script duration: $((SECONDS - START)) s)"
