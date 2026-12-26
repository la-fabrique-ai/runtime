# T-65.1 — why the host refuses `replace` once the bottom branch is merged

Finding only, no product code. The case of the brief is confirmed.

## The trial

Stack of two branches, `agent/T-9.1` (bottom) and `agent/T-9.2`. The host's record for `agent/T-9.2` notes
`base: agent/T-9.1`. Once the bottom pull request is merged, the orchestrator asks `replace` of `agent/T-9.2` on
`origin/main`. The same call, made on `refuseReplace` with that record:

    refuseReplace({ repository: "r", branch: "agent/T-9.2", base: "origin/main" }, [], { base: "agent/T-9.1" })
    -> REFUSED: replace agent/T-9.2: its base is agent/T-9.1, not origin/main

The refusal is on the base text alone; nothing looks at what `main` contains. (Not run through a real mirror: the
refusal comes before `replayBranch` touches anything, which is the point.)

## Where

- `host/src/container-api/missions.ts:1867-1883` (`refuseReplace`), the check `record.base !== req.base`
  (line 1879), called from the `replace` verb at `missions.ts:955`.
- The request's base comes from `missionBase` (`containers/control/src/orchestrator/rule.ts:72-89`): `stackOf(…, merged)`
  drops a merged bottom branch, so the base becomes `origin/<b>` (`rule.ts:88`) while the record, written at `assign`
  (`recordBranch`, `services/git/branch-records.ts:68`), still says `agent/T-N.1`. Nothing rewrites it on a merge.
- The orchestrator then takes the refusal as a `HostError` and sends the branch to an agent
  (`containers/control/src/orchestrator/tick.ts:1908`): the gain of T-42 is lost.

## The replay itself does not need the noted base

`replayBranch` (`host/src/services/git/replay.ts:134-151`) replays from `record.builtOn` (the tip of the bottom branch the
branch was built on), not from `record.base`. Onto `origin/main` after a merge commit or a squash, the branch's own
commits are the same, so the replay is sound; only the guard refuses.

## Legitimate base versus false base

A base is legitimate when all hold:

1. the record's base is a stack branch (`agent/<x>`) and the request's base is `origin/<b>` (the stack's own
   base, never another stack branch or another repository's ref);
2. that bottom branch `agent/<x>` is in the team mirror and its changes are in `origin/<b>`:
   - merge commit, fast-forward or rebase merge: `record.builtOn` (or the tip of `agent/<x>`) is an ancestor of the
     tip of `origin/<b>` (`git merge-base --is-ancestor`, the check `mirrorContains` already makes);
   - squash: no ancestry, but `git merge-tree --write-tree origin/<b> agent/<x>` gives the tree of `origin/<b>`
     (merging the bottom branch into `main` changes nothing). A conflict, or a different tree, is a refusal.

Anything else stays refused (a base that is not the noted one and is not proved merged: `agent/T-0.9` for a branch
noted on `origin/main`, an `origin/<b>` the bottom branch is not in, a bottom branch not in the mirror).

Another option, not taken here: the orchestrator already holds the merge commits `forge sync` read (`COMMIT_LINE`,
`shared/src/ticket/merged.ts:24`); the request could carry them as an optional field and the host check them with
`mirrorContains`. That changes the protocol (`docs/reading.md`, a named capability) and is left to the sub-task that
fixes it; the proof from the mirror above needs no new field.
