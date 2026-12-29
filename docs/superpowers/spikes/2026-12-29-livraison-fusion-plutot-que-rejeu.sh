#!/usr/bin/env bash
# Findings T-219 (points 1 to 6; point 7 is written in the document): "merge rather than replay", tried on throwaway repositories.
# Replayable: it builds everything from nothing in a `mktemp -d` folder, prints each command
# with its output, and removes the folder at the end (KEEP=1 keeps it).
# It never touches the project's clone, its branches or its git configuration: the git
# configuration of the user and of the system are switched off for the whole run.
# Signing keys (gpg and SSH) are created for the run inside the same folder, never in the project, and removed with it.
# Usage: bash <this file> > findings-run.txt          (ONLY_NEW=1 skips sections 0 to 3, to work on 4 to 6)
set -euo pipefail

# --- isolation ---------------------------------------------------------------------------
W="$(mktemp -d "${TMPDIR:-/tmp}/livraison-spike.XXXXXX")"
trap 'GNUPGHOME="$W/keys/gnupg" gpgconf --kill gpg-agent 2>/dev/null || true; [ "${KEEP:-0}" = 1 ] || rm -rf "$W"' EXIT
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

if [ "${ONLY_NEW:-0}" != 1 ]; then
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

fi   # ONLY_NEW

#############################################################################################
title "4. RECREATING A SIGNED MERGE COMMIT (gpg and SSH keys made for this run)"
#############################################################################################
KEYS="$W/keys"; mkdir -p -m 700 "$KEYS"
HAVE_GPG=0
if command -v gpg >/dev/null 2>&1; then
  export GNUPGHOME="$KEYS/gnupg"; mkdir -m 700 "$GNUPGHOME"
  if gpg --batch --quiet --pinentry-mode loopback --passphrase '' \
       --quick-gen-key "spike <spike@example.invalid>" ed25519 sign never 2>"$KEYS/gpg.err"; then
    GPGKEY="$(gpg --list-secret-keys --with-colons 2>/dev/null | awk -F: '/^fpr/{print $10; exit}')"
    echo "$GPGKEY:6:" | gpg --batch --quiet --import-ownertrust >/dev/null 2>&1   # so that %G? says G, not U
    gpg --batch --quiet --check-trustdb >/dev/null 2>&1
    HAVE_GPG=1
  else
    echo "    gpg could not make a key here: $(head -2 "$KEYS/gpg.err")"
  fi
else
  echo "    gpg is not installed: the trial is done with the SSH key alone"
fi
ssh-keygen -q -t ed25519 -N '' -C spike -f "$KEYS/ssh"
echo "spike@example.invalid $(cat "$KEYS/ssh.pub")" >"$KEYS/allowed"
say "the keys (public parts only are printed)"
run "gpg --version | head -1; ssh -V 2>&1"
[ "$HAVE_GPG" = 0 ] || run "gpg --list-keys --with-colons 2>/dev/null | awk -F: '/^fpr/{print \"gpg fingerprint \" \$10}'"
run "ssh-keygen -l -f $KEYS/ssh.pub | cut -d' ' -f1-2"

# use_sig <gpg|ssh>: the signing configuration of the repository we are in (local config only).
use_sig() {
  git config user.name spike; git config user.email spike@example.invalid
  case "$1" in
    gpg) git config gpg.format openpgp; git config user.signingkey "$GPGKEY" ;;
    ssh) git config gpg.format ssh; git config user.signingkey "$KEYS/ssh"
         git config gpg.ssh.allowedSignersFile "$KEYS/allowed" ;;
  esac
}
declare -A MAP=()
mapped() { echo "${MAP[$1]:-$1}"; }
# resign_commit <commit>: the commit again, signed: same tree, same author, date and message,
# its parents replaced by what they became (MAP) when they were recreated before it.
resign_commit() {
  local c="$1" p new pargs=()
  for p in $(git rev-list --parents -n1 "$c" | cut -d' ' -f2-); do pargs+=(-p "$(mapped "$p")"); done
  new="$(GIT_AUTHOR_NAME="$(git log -1 --format=%an "$c")" GIT_AUTHOR_EMAIL="$(git log -1 --format=%ae "$c")" \
         GIT_AUTHOR_DATE="$(git log -1 --format=%aI "$c")" \
         git commit-tree -S "${pargs[@]}" -m "$(git log -1 --format=%B "$c")" "$c^{tree}")"
  MAP[$c]="$new"
}
# resign_all <rev-list args>: every commit of the range, parents first (that is what makes the
# parents of a merge be the signed ones), through the same function for a merge or not.
resign_all() {
  MAP=(); local c
  for c in $(git rev-list --topo-order --reverse "$@"); do resign_commit "$c"; done
  printf '    %s commit(s) recreated and signed (git commit-tree -S), parents first\n' "${#MAP[@]}"
}
check_resigned() {
  local c same=0
  for c in "${!MAP[@]}"; do
    [ "$(git rev-parse "$c^{tree}")" = "$(git rev-parse "${MAP[$c]}^{tree}")" ] && same=$((same + 1))
  done
  printf '    same tree as the original: %s of %s\n' "$same" "${#MAP[@]}"
  printf '    signature status of the new commits (git log %%G?): '
  for c in "${MAP[@]}"; do git log -1 --format=%G? "$c"; done | sort | uniq -c | tr '\n' ' '; echo
}
# delivered <dir> <mode>: a stack of three signed and "on GitHub" (the origin/* refs), and the
# team's branches moved onto the signed tips (what the host does after a delivery, 6.5 step 4).
delivered() {
  cd "$W" && stack "$1" && cd "$1" && use_sig "$2"
  resign_all b3 ^main >/dev/null
  git update-ref refs/remotes/origin/main main
  local b
  for b in b1 b2 b3; do
    git update-ref "refs/remotes/origin/$b" "$(mapped "$(git rev-parse "$b")")"
    git branch -q -f "$b" "origin/$b"
  done
}
# update_main <n>: main advances on GitHub (n-th change of m.txt) and the team cascades by merges.
update_main() {
  advance m.txt "$1" "m line $1 by main" "main: change $1"
  git update-ref refs/remotes/origin/main main
  cascade
}

for MODE in gpg ssh; do
  if [ "$MODE" = gpg ] && [ "$HAVE_GPG" = 0 ]; then continue; fi

  say "4.$MODE.0 the first delivery of a stack of three, six commits: how many signatures"
  cd "$W" && stack "$W/d1$MODE" && cd "$W/d1$MODE" && use_sig "$MODE"
  git checkout -q -b first-delivery main
  run "git cherry-pick --allow-empty -S \$(git rev-list --reverse main..b3) >/dev/null && git log --format=%G? main..HEAD | sort | uniq -c | sed 's/^ *//'"
  git checkout -q main
  delivered "$W/d2$MODE" "$MODE"
  run "git log --format='%h %G? %s' main..origin/b3"
  echo "    (so a first delivery asks for six signatures: one per commit)"

  say "4.$MODE.1 relivery after main moved: the team cascades with plain merges (not signed)"
  update_main 3
  printf '    after: ' ; heads
  run "git log --format='%h %G? %p | %s' origin/b3..b3 --not origin/main"
  M1="$(git rev-parse b1)"; M2="$(git rev-parse b2)"; M3="$(git rev-parse b3)"

  say "4.$MODE.2 git cherry-pick -S -m 1 of a merge commit (onto the first parent's signed tip)"
  git checkout -q --detach origin/b1
  run "git cherry-pick -S -m 1 $M1; echo \"exit: \$?\""
  run "git cat-file -p HEAD | grep -c '^parent' | sed 's/^/parents of the result: /'; git log -1 --format='%G? signature, subject: %s'"
  run "[ \"\$(git rev-parse 'HEAD^{tree}')\" = \"\$(git rev-parse '$M1^{tree}')\" ] && echo 'same tree as the merge commit' || echo 'a different tree'"
  run "git merge-base --is-ancestor main HEAD && echo 'main is an ancestor of the result' || echo 'main is NOT an ancestor of the result: main'\\''s new commit is not in its history'"
  git checkout -q --detach origin/b1
  say "4.$MODE.2b the same without -m (what the command line of signStack does when a merge is in its list)"
  run "git cherry-pick --allow-empty -S $M1; echo \"exit: \$?\""
  git cherry-pick --abort 2>/dev/null || true
  git checkout -q --detach origin/b1
  run "git cherry-pick --allow-empty -S \$(git rev-list --reverse origin/b3..b3 --not origin/main) 2>&1 | head -3; echo \"exit: \${PIPESTATUS[0]}\""
  git cherry-pick --abort 2>/dev/null || true
  git checkout -q b3

  say "4.$MODE.3 git commit-tree -S -p <first parent, signed> -p <second parent> <tree of the merge>, for M1"
  N1="$(GIT_AUTHOR_DATE="$(git log -1 --format=%aI "$M1")" git commit-tree -S -p "$M1^1" -p "$M1^2" -m "$(git log -1 --format=%B "$M1")" "$M1^{tree}")"
  run "git log -1 --format='parents: %p%nsignature: %G? (%GS)%nsubject: %s' $N1"
  run "[ \"\$(git rev-parse '$N1^{tree}')\" = \"\$(git rev-parse '$M1^{tree}')\" ] && echo 'same tree as the unsigned merge' || echo 'different tree'"
  printf '    ids: unsigned merge %s, recreated %s (they differ: the signature is part of the commit)\n' "$(git rev-parse --short "$M1")" "$(git rev-parse --short "$N1")"
  run "[ \"\$(git rev-parse '$N1^1')\" = \"\$(git rev-parse '$M1^1')\" ] && [ \"\$(git rev-parse '$N1^2')\" = \"\$(git rev-parse '$M1^2')\" ] && echo 'same two parents, same order'"
  run "git cat-file -p $N1 | sed -n '/^gpgsig/,/^ *-----END/p;/^gpgsig/q' | head -2 | cut -c1-60"
  run "git show --remerge-diff --format= $N1 | wc -l | sed 's/^/lines of the resolution of the recreated merge: /'"

  say "4.$MODE.4 the whole cascade recreated, bottom up, M1 then M2 then M3, on parents already signed"
  resign_all b3 ^origin/b1 ^origin/b2 ^origin/b3 ^origin/main
  for pair in "M1 b1" "M2 b2" "M3 b3"; do set -- $pair
    old="${!1}"; new="$(mapped "$old")"
    printf '    %s: %s -> %s, parents %s\n' "$2" "$(git rev-parse --short "$old")" "$(git rev-parse --short "$new")" \
      "$(git log -1 --format='%p' "$new")"
  done
  check_resigned
  N1="$(mapped "$M1")"; N2="$(mapped "$M2")"; N3="$(mapped "$M3")"
  run "[ \"\$(git rev-parse '$N2^2')\" = '$N1' ] && echo 'M2 recreated: its second parent is the RECREATED M1' ; [ \"\$(git rev-parse '$N3^2')\" = '$N2' ] && echo 'M3 recreated: its second parent is the RECREATED M2'"
  run "[ \"\$(git rev-parse '$N2^1')\" = \"\$(git rev-parse origin/b2)\" ] && echo 'first parent of M2 is the signed tip GitHub already has'"
  run "git rev-list --count $N3 --not origin/b3 origin/main | sed 's/^/commits to push for b3: /'"
  run "git log --format=%G? $N3 --not origin/b3 origin/main | sort | uniq -c | sed 's/^ *//'"
  run "git push --dry-run . $N3:refs/heads/b3-new 2>&1 | tail -1; git merge-base --is-ancestor origin/b3 $N3 && echo 'a fast-forward of what GitHub has'"
  say "4.$MODE.4b the wrong way: M2 recreated but still pointing at the UNSIGNED M1 as second parent"
  W2="$(GIT_AUTHOR_DATE="$(git log -1 --format=%aI "$M2")" git commit-tree -S -p "$M2^1" -p "$M2^2" -m wrong "$M2^{tree}")"
  run "git log --format='%h %G? %s' $W2 --not origin/b2 origin/main"
  echo "    (an unsigned M1 would be pushed with it: parents must be recreated first)"

  say "4.$MODE.5 verifying the signature of a recreated merge with git"
  run "git verify-commit $N3 2>&1 | head -3"

  say "4.$MODE.6 how many signatures a relivery asks, three cases (stack of three, all delivered before)"
  git checkout -q main
  for case in "main moved once:0:1" "a fix on branch 1, then main moved:1:1" "main moved twice, no delivery between:0:2"; do
    IFS=: read -r label fix rounds <<<"$case"
    delivered "$W/r$MODE$fix$rounds" "$MODE"
    if [ "$fix" = 1 ]; then git checkout -q b1; setline f1.txt 6 "f1 line 6, a fix"; commit "b1: a fix"; fi
    for ((i = 1; i <= rounds; i++)); do update_main $((2 * i + 1)) >/dev/null; done
    resign_all b3 ^origin/b1 ^origin/b2 ^origin/b3 ^origin/main | sed "s/^    /    [$label] /"
    printf '    [%s] the merge commits among them: %s\n' "$label" "$(git rev-list --merges --count b3 ^origin/b3 ^origin/main)"
  done
done

#############################################################################################
title "5. ADOPTING A BRANCH THAT GITHUB REWROTE (the 'Rebase' button simulated in another clone)"
#############################################################################################
# gh5 <name> <variant>: GitHub's repository (a bare one), the team's clone, and a third clone that
# plays the GitHub button. variant: plain (team has nothing new), team (one more commit on b1),
# edit (the rebase changed one more line).
gh5() {
  local n="$1" v="$2"
  cd "$W" && stack "$W/$n-src" && git clone -q --bare "$W/$n-src" "$W/$n-gh.git"
  git clone -q "$W/$n-gh.git" "$W/$n-team" && git clone -q "$W/$n-gh.git" "$W/$n-ui"
  cd "$W/$n-team"
  for b in b1 b2 b3; do git branch -q "$b" "origin/$b"; done
  # GitHub's main moves: another pull request, changing f1.txt line 8 (a line b1 did not touch)
  cd "$W/$n-ui" && git checkout -q main && setline f1.txt 8 "f1 line 8 by main" && commit "main: another pull request" && git push -q origin main
  # the 'Rebase' button on b1: the commits replayed on the new main, pushed over the old branch
  git checkout -q b1 && git -c advice.skippedCherryPicks=false rebase -q origin/main
  if [ "$v" = edit ]; then setline f1.txt 9 "f1 line 9, changed during the rebase"; git commit -q -a --amend --no-edit; fi
  git push -q --force origin b1
  cd "$W/$n-team"
  if [ "$v" = team ]; then git checkout -q b1; setline f1.txt 6 "f1 line 6 by the team"; commit "b1: a commit only the team has"; git checkout -q main; fi
  OLDB1="$(git rev-parse b1)"
  git fetch -q origin
  git branch -q -f main origin/main 2>/dev/null || true
}

say "5.1 THE TEAM HAS NOTHING NEW ON b1; GitHub rebased b1 onto the new main"
gh5 p1 plain; cd "$W/p1-team"
run "echo 'old b1 (team):'; git log --format='  %h %s' -2 b1"
run "echo 'new b1 (GitHub):'; git log --format='  %h %s' origin/main..origin/b1"
run "git rev-list --left-right --count b1...origin/b1 | sed 's/^/team-only github-only: /'; git merge-base --is-ancestor b1 origin/b1 && echo 'GitHub descends from the team branch' || echo 'the two have diverged (not a fast-forward)'"
say "5.1.a the test of 'what is new' (6.4): the tree of the rewritten branch against the merge of the new main into the old branch"
run "T=\$(git merge-tree --write-tree --no-messages b1 origin/main | head -1); echo \"merge-tree tree: \$T\"; echo \"rewritten tree:  \$(git rev-parse 'origin/b1^{tree}')\"; [ \"\$T\" = \"\$(git rev-parse 'origin/b1^{tree}')\" ] && echo 'equal: nothing is new'"
say "5.1.b adopt as it is: the team's b1 becomes GitHub's b1; b2 still holds the old b1 commits"
git branch -q -f b1 origin/b1
run "git log --format='%h %s' b1..b2 | head -8"
run "git rev-list --left-right --count b1...b2"
say "5.1.c merge the new b1 into b2"
git checkout -q b2
run "git merge --no-edit b1 2>&1 | tail -3; echo \"exit: \${PIPESTATUS[0]}\"; git status --short | head -3"
run "git log --graph --format='%h %s' origin/main..b2"
run "git log --format=%s origin/main..b2 | sort | uniq -c | sort -rn | head -4 | sed 's/^ *//'"
run "git merge-base --is-ancestor b1 b2 && echo 'b2 descends from the new b1'; git merge-base --is-ancestor origin/main b2 && echo 'b2 descends from the new main'"
say "5.1.d what b2 shows against main and against its base b1"
run "git diff --stat origin/main...b2"
run "git diff --stat b1...b2"
run "T=\$(git merge-tree --write-tree --no-messages HEAD^1 HEAD^2 | head -1); [ \"\$T\" = \"\$(git rev-parse 'HEAD^{tree}')\" ] && echo 'the merge of b1 into b2: resolution empty (tree equal to merge-tree)'"
say "5.1.e and the cascade goes on: b3 gets b2"
git checkout -q b3
run "git merge --no-edit b2 2>&1 | tail -2; echo \"exit: \${PIPESTATUS[0]}\"; git diff --stat b2...b3 | tail -1"

say "5.2 THE TEAM HAS ONE COMMIT MORE ON b1 (not on GitHub); GitHub rebased b1 meanwhile"
gh5 p2 team; cd "$W/p2-team"
run "git rev-list --left-right --count b1...origin/b1 | sed 's/^/team-only github-only: /'"
say "5.2.a the test of 'what is new' on the team's branch (which holds its own extra commit)"
run "T=\$(git merge-tree --write-tree --no-messages b1 origin/main | head -1); [ \"\$T\" = \"\$(git rev-parse 'origin/b1^{tree}')\" ] && echo 'equal' || echo 'different:'; git diff --stat \$T origin/b1"
run "git diff \$(git merge-tree --write-tree --no-messages b1 origin/main | head -1) origin/b1 | grep '^[-+][^-+]'"
say "5.2.b the same against the last tip the team knew GitHub to have (the remote-tracking ref before the fetch)"
run "git rev-parse --short origin/b1@{1}; T=\$(git merge-tree --write-tree --no-messages origin/b1@{1} origin/main | head -1); [ \"\$T\" = \"\$(git rev-parse 'origin/b1^{tree}')\" ] && echo 'equal: nothing new from GitHub'"
say "5.2.c merge GitHub's rewritten b1 into the team's b1"
git checkout -q b1
run "git merge --no-edit origin/b1 2>&1 | tail -3; echo \"exit: \${PIPESTATUS[0]}\"; git status --short | head -3"
run "git merge-base --is-ancestor origin/b1 b1 && echo 'the result descends from the rewritten branch (a fast-forward for GitHub)'"
run "git log --graph --format='%h %s' origin/main..b1"
run "git diff --stat origin/b1 b1"
say "5.2.d the cascade goes on: b2 gets b1, b3 gets b2"
git checkout -q b2
run "git merge --no-edit b1 2>&1 | tail -2; echo \"exit: \${PIPESTATUS[0]}\""
git checkout -q b3
run "git merge --no-edit b2 2>&1 | tail -2; echo \"exit: \${PIPESTATUS[0]}\""
run "git diff --stat origin/main...b3 | tail -1"

say "5.3 THE REBASE CHANGED ONE LINE MORE (line 9 of f1.txt, changed while rebasing)"
gh5 p3 edit; cd "$W/p3-team"
run "T=\$(git merge-tree --write-tree --no-messages b1 origin/main | head -1); [ \"\$T\" = \"\$(git rev-parse 'origin/b1^{tree}')\" ] && echo 'equal' || echo 'different: that difference is what is new'; git diff \$T origin/b1 | grep '^[-+][^-+]'"
git branch -q -f b1 origin/b1; git checkout -q b2
run "git merge --no-edit b1 2>&1 | tail -2; echo \"exit: \${PIPESTATUS[0]}\"; git diff --stat b1...b2 | tail -1"
say "5.3.b the same line also changed by the team in b2 (the extra line collides with team work)"
cd "$W" && gh5 p4 edit && cd "$W/p4-team"
git checkout -q b2; setline f1.txt 9 "f1 line 9, changed by the team in b2"; commit "b2: touches f1 line 9"
git branch -q -f b1 origin/b1
run "git merge --no-edit b1 2>&1 | tail -3; echo \"exit: \${PIPESTATUS[0]}\"; git diff --name-only --diff-filter=U"
git merge --abort 2>/dev/null || true

#############################################################################################
title "6. AN ADMITTED MERGE: THE SECOND PARENT BELONGS TO THE DECLARED BASE"
#############################################################################################
# A stack delivered (the origin/* refs), then new team work: candidates for a merge into b2,
# whose declared base is b1 (6.5). `admit` prints each command it runs with its result.
admit() { # admit <merge> <base ref>... : accepted when the merge has two parents and the second one is in a base
  local m="$1"; shift
  local n p2 rc ref
  n=$(( $(git rev-list --parents -n1 "$m" | wc -w) - 1 ))
  printf '    git rev-list --parents -n1 %s | wc -w  -> %s parent(s)\n' "$(git rev-parse --short "$m")" "$n"
  if [ "$n" -lt 2 ]; then echo "    => NOT A MERGE ($n parent): the rule does not apply to it"; return 0; fi
  if [ "$n" != 2 ]; then echo "    => REFUSED: $n parents, a merge has exactly two"; return 0; fi
  p2="$(git rev-parse "$m^2")"
  for ref in "$@"; do
    rc=0; git merge-base --is-ancestor "$p2" "$ref" 2>/dev/null || rc=$?
    printf '    git merge-base --is-ancestor %s %s -> exit %s\n' "$(git rev-parse --short "$p2")" "$ref" "$rc"
    if [ "$rc" = 0 ]; then echo "    => ADMITTED: second parent is in $ref"; return 0; fi
  done
  echo "    => REFUSED: second parent is in none of: $*"
}
cd "$W" && delivered "$W/a6" ssh >/dev/null && cd "$W/a6"
git checkout -q main
git branch -q other main; git checkout -q other; echo "other" >o.txt; commit "other: its own work"; git checkout -q main
# team work after the delivery: main moves, b1 takes main (M1)
advance m.txt 3 "m line 3 by main" "main: change m.txt"; git update-ref refs/remotes/origin/main main
git checkout -q b1; git merge -q --no-edit main                  # M1: base of b1 is main
advance m.txt 5 "m line 5 by main" "main: a later change"; git update-ref refs/remotes/origin/main main
printf 'origin/b1 (GitHub) = %s, b1 (team) = %s, the declared base of b2 is b1\n' "$(git rev-parse --short origin/b1)" "$(git rev-parse --short b1)" | sed 's/^/    /'
cand() { # cand <name> <git merge args...>: a merge into a copy of b2
  local n="$1"; shift
  git checkout -q -b "$n" b2 && git merge -q --no-ff --no-edit "$@" >/dev/null 2>&1; git checkout -q main
}
say "6.1 the case the design wants: M2 = b1 (team) merged into b2, with the base as the team has it, and as GitHub has it"
cand c_m2 b1
admit c_m2 b1
admit c_m2 origin/b1
say "6.2 not the tip of the base but a commit inside its history (the main commit b1 took, b1^2): admitted"
cand c_old b1^2
admit c_old b1
say "6.3 another branch ('other') merged into b2: refused"
cand c_other other
admit c_other b1 origin/b2
say "6.4 main's NEWEST commit merged into b2 (b1 has not taken it): refused, though it is on the very main b1 follows"
cand c_main main
admit c_main b1 origin/b2
say "6.5 an octopus merge (b1 and other, three parents): refused whatever the parents are"
git checkout -q -b c_oct b2; git merge -q --no-edit b1 other >/dev/null 2>&1 || true; git checkout -q main
admit c_oct b1 origin/b2
say "6.6 a second parent that is in no branch at all (a commit made on the side, no ref): refused"
D="$(git commit-tree "$(git rev-parse 'b2^{tree}')" -p b2 -m "dangling")"
X="$(git commit-tree "$(git rev-parse 'b2^{tree}')" -p b2 -p "$D" -m "Merge of nothing")"
admit "$X" b1 origin/b2
say "6.7 GitHub's own copy of the same branch: origin/b2 is ahead of the team's b2 by one commit, the team merges it (second clause of 6.5)"
git checkout -q -b gh_b2 b2; setline f2.txt 6 "f2 line 6 pushed by a colleague"; commit "colleague: on b2"; git update-ref refs/remotes/origin/b2 gh_b2; git checkout -q main
cand c_gh origin/b2
admit c_gh b1
admit c_gh b1 origin/b2
say "6.8 a second parent that git does not know (a typo, a commit not fetched): the exit code is not 1"
run "git merge-base --is-ancestor 0123456789abcdef0123456789abcdef01234567 b1; echo \"exit: \$?\""
say "6.9 an ordinary commit (one parent): the rule is about merge commits, it never looks at it"
admit b2 b1

say "6.10 cost on a repository of the size of the project (bare clone, no commit-graph, then with one)"
PROJ="$(git -C "$HERE" rev-parse --show-toplevel 2>/dev/null || true)"
if [ -n "$PROJ" ]; then
  [ -d "$W/proj.git" ] || git clone -q --no-hardlinks --bare "$PROJ" "$W/proj.git" 2>/dev/null
  cd "$W/proj.git"
  run "git rev-list --count HEAD; git rev-list --merges --count HEAD"
  OLDM="$(git rev-list --merges --reverse HEAD | sed -n 1p)"; NEWM="$(git rev-list --merges HEAD | sed -n 1p)"
  run "time (git merge-base --is-ancestor $NEWM^2 HEAD; echo \"exit: \$?\")   # the newest merge's second parent"
  run "time (git merge-base --is-ancestor $OLDM^2 HEAD; echo \"exit: \$?\")   # the oldest merge's second parent"
  run "time (git rev-list --merges HEAD | head -200 | while read -r m; do git merge-base --is-ancestor \"\$m^2\" HEAD || true; done; echo done)   # the 200 newest merges, one process each"
  run "time (git rev-list --merges --parents HEAD | head -200 | wc -l)   # the 200 newest merges and their parents, one command"
  run "git commit-graph write --reachable 2>&1 | tail -1; ls objects/info/commit-graph* | head -2"
  run "time (git merge-base --is-ancestor $OLDM^2 HEAD; echo \"exit: \$?\")   # the oldest, with a commit-graph"
  run "time (git rev-list --merges HEAD | head -200 | while read -r m; do git merge-base --is-ancestor \"\$m^2\" HEAD || true; done; echo done)   # 200 merges, with a commit-graph"
else
  echo "    (not inside a clone of the project: skipped)"
fi

title "END (script duration: $((SECONDS - START)) s)"
