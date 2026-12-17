# Replacing a branch without an agent: the security finding (T-42.1)

Written before the program, as the ticket asks. **Verdict: no boundary opens.
The ticket goes on.**

## Who runs git, where, on what

- **Who**: the host's forge user, in `forge-host`, the program that already
  runs `git merge-tree`, `rev-parse` and `fetch` on the same repository
  (`trialMerge`, `mirrorTip`, `copyToTeamMirror` in
  `host/src/container-api/missions.ts`). The control container never runs git
  on a repository; it will ask the host (T-42.2, a verb only the orchestrator
  gets: a new power, said there).
- **On what**: the **team mirror** of the repository (`repo-<name>.agents.git`):
  a bare repository forge owns, with no working tree, mounted read-only in the
  executors. An agent never writes to it; it only reaches it through
  `copyToTeamMirror`, a fetch with `fetch.fsckObjects=true` and hooks off. The
  program `host/src/services/git/replay.ts` never touches a clone
  (`~/workspaces/<c>`, `/workspace/<repo>`): principle 7 holds.
- **How**: only plumbing, on objects: `merge-tree --write-tree` (a three-way
  merge in memory, nothing checked out), `commit-tree`, `update-ref`. No
  checkout, no index, no `rebase`, no `cherry-pick`, so no file name, symlink
  or `.gitmodules` of the branch is ever turned into a path on the host.

## Protections

| Entry | What a hostile repository tries | What stands in the way |
|---|---|---|
| Hooks | a hook run by `commit-tree`/`update-ref` | `core.hooksPath=/dev/null` on every call; the mirror's own config is forge's, and the agent cannot write it |
| Filters, LFS, merge drivers | `.gitattributes` `filter=`/`merge=` naming a program | nothing is checked out; `merge-tree` runs no filter; host and system config cut (`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`) so no driver is defined anywhere; LFS pointers stay plain blobs |
| Repository config | `core.*`, `remote.*` in a pushed repo | the program reads no config from the agent: the mirror's config is forge's; the base is read by name from forge's mirrors |
| Environment | `GIT_DIR`, `GIT_EXEC_PATH`, `GIT_CONFIG_*`… inherited | removed from each child (`unsetEnv`) |
| Commit text | a header or a name turned into an option, a path, a command | identity goes in environment variables, the message on stdin, ids are checked as hex before use; a name is never an argument |
| Odd commits | merge commits, another encoding, a header that is not plain | not replayed: handed to an agent, branch untouched |
| Size and time | a huge branch, a slow merge | 100 commits, 20 s per git call, 5 min in all; beyond, an agent |
| Signature, credential | a key or signature added | none: commits are unsigned, no credential, no network (the only fetch is local, from forge's own origin mirror) |

## What a hostile agent gains

Nothing it did not have. It already chooses the objects `merge-tree` reads
(`trialMerge` does it each tick). New: the program writes **new objects and one
ref** in the team mirror, a place the agent could already fill through `done`.
It cannot choose the base (read by forge from its mirrors), nor the author of
the new commits beyond what the agent already wrote in its own commits, and
cannot make the host write a file outside the mirror. The residual risk is a
bug in git's own object parsing, the same as today's `trialMerge`.

## The other findings the brief asks for

- **Why each branch is a mission today**: no hidden reason. `sendBack` puts the
  lowest stale branch back to `ready` (reason `rebase`) because a rebase could
  conflict and only an agent can resolve it; the lack of a program that tries
  first is the whole reason. One reason to keep: a replay moves the branch under
  an executor that holds it (see below), which a mission avoids.
- **A replay with no conflict that still changes the result**:
  - a commit that becomes empty (what it changes is already in the base):
    `git rebase` drops it, which changes the sub-task; the program hands the
    branch to an agent (`empty-commit`);
  - a file renamed lower: `merge-tree` follows the rename as `git rebase` does;
    the replay is the same as the one an agent would have run, and the QA that
    always follows proves the result;
  - merge commits, a message that is not plain UTF-8, more than 100 commits, no
    record of the base the branch stands on, or a branch that no longer holds it:
    handed to an agent.
- **An executor working above a branch replaced under it**: the program
  moves `refs/heads/<branch>` with `update-ref <new> <old>`: if `done` copied a
  new tip meanwhile, nothing moves (`branch-moved`). An executor holding a mission
  on a branch higher in the stack has its clone based on the old tip; its `done`
  then fails the "stands on its base" check and it must rebase, as today after a
  base change. T-42.2 only replays a branch whose executors are free (the
  orchestrator knows them), and replays from the bottom up.
- **Time saved, measured**: to do on a real host (the brief's three branches
  of 8, 9 and 11 minutes); the replay of a branch of this size takes under a
  second on the test repositories. T-42.3 measures the ticket end to end.

## What stays on the human

The proof on a real host: `forge team up`, a ticket of three branches without a
conflict, a merge on the base, then read `forge ticket` (T-42.3).
